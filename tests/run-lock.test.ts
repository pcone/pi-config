/**
 * The run lock (`extensions/lib/run-lock.ts`), moved from agent-chat's headless-run.
 * Liveness reads `/proc`, so the rows run on Linux only; on macOS the lock excludes nothing
 * (module header).
 *
 * Run: bun test tests/run-lock.test.ts
 */
import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireLock, lockLine, processStart } from "../extensions/lib/run-lock.ts";

const dirs: string[] = [];
function lockPath(): string {
	const dir = mkdtempSync(join(tmpdir(), "run-lock-"));
	dirs.push(dir);
	return join(dir, "sub", "lock");
}
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const DEAD = "999999 12345\n";

describe.skipIf(!existsSync("/proc/self/stat"))("run lock", () => {
	it("takes a free lock, holds our pid and start time, and releases it", () => {
		const file = lockPath();
		const release = acquireLock(file);
		expect(release).toBeDefined();
		expect(readFileSync(file, "utf8")).toBe(lockLine(process.pid));
		expect(processStart(process.pid)).toBeDefined();
		release!();
		expect(existsSync(file)).toBe(false);
		expect(readdirSync(join(file, ".."))).toEqual([]);
	});

	it("refuses while a live process holds it and leaves the file alone", () => {
		const file = lockPath();
		const release = acquireLock(file)!;
		expect(acquireLock(file)).toBeUndefined();
		expect(readFileSync(file, "utf8")).toBe(lockLine(process.pid));
		release();
	});

	it("replaces a dead holder's lock", () => {
		const file = lockPath();
		acquireLock(file)!();
		writeFileSync(file, DEAD);
		const release = acquireLock(file);
		expect(release).toBeDefined();
		expect(readFileSync(file, "utf8")).toBe(lockLine(process.pid));
		release!();
		expect(existsSync(file)).toBe(false);
		expect(existsSync(`${file}.replace`)).toBe(false);
	});

	it("does not count a reused pid as a holder", () => {
		const file = lockPath();
		acquireLock(file)!();
		// Our pid is alive, but this start time is not the one it started with.
		writeFileSync(file, `${process.pid} 1\n`);
		expect(acquireLock(file)).toBeDefined();
	});

	it("recovers from a dead claim, and yields to a live one", () => {
		const file = lockPath();
		acquireLock(file)!();
		writeFileSync(file, DEAD);
		writeFileSync(`${file}.replace`, DEAD);
		expect(acquireLock(file)).toBeDefined();
		expect(existsSync(`${file}.replace`)).toBe(false);

		const file2 = lockPath();
		acquireLock(file2)!();
		writeFileSync(file2, DEAD);
		writeFileSync(`${file2}.replace`, lockLine(process.pid));
		expect(acquireLock(file2)).toBeUndefined();
		expect(readFileSync(file2, "utf8")).toBe(DEAD);
	});

	it("throws on a malformed lock rather than guessing", () => {
		const file = lockPath();
		acquireLock(file)!();
		writeFileSync(file, "garbage\n");
		expect(() => acquireLock(file)).toThrow("is malformed");
	});

	it("a release finds the lock replaced or gone and does not throw or delete another's", () => {
		const file = lockPath();
		const release = acquireLock(file)!;
		rmSync(file);
		expect(() => release()).not.toThrow();

		const release2 = acquireLock(file)!;
		writeFileSync(file, DEAD);
		release2();
		expect(readFileSync(file, "utf8")).toBe(DEAD);
	});
});
