/**
 * pi-config#3: bun's 5 s default killed a registry python row at 5014 ms on a
 * loaded box (a kill point, not its requirement). The suite's deadline has one
 * home, the shared preload. A child run gets a 200 ms default and a 400 ms row,
 * so dropping the preload's `setDefaultTimeout` lets the row pass under bun's
 * 5 s default. A bad env lever must fail in the preload, before any row runs.
 */
import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_TEST_TIMEOUT_MS, timeoutFromEnv } from "./preload-subagent-roots.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const CHILD_DEFAULT_MS = 200;
const ROW_SLEEP_MS = 400;
const CASE = "sleeps past the runner default";

/** A child test file whose row sleeps past the child's default timeout. */
function childSource(name: string, sleepMs: number, rowTimeoutMs?: number): string {
	const options = rowTimeoutMs === undefined ? "" : `{ timeout: ${rowTimeoutMs} }, `;
	return (
		`import { expect, it } from "bun:test";\n` +
		`it(${JSON.stringify(name)}, ${options}async () => {\n` +
		`\tawait new Promise((resolve) => setTimeout(resolve, ${sleepMs}));\n` +
		`\texpect(1).toBe(1);\n` +
		`});\n`
	);
}

/** Each child gets its own fixture, so a row's file never collides with another's. */
function withChildFile(source: string, run: (file: string) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "test-timeout-pin-"));
	try {
		const file = join(dir, "child.test.ts");
		writeFileSync(file, source);
		run(file);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function runChild(file: string, timeoutMs: string | undefined, args: string[] = []) {
	return spawnSync(process.execPath, ["test", file, ...args], {
		cwd: REPO,
		encoding: "utf8",
		timeout: 15_000,
		env: childEnv({ PI_TEST_TIMEOUT_MS: timeoutMs, FORCE_COLOR: "0" }),
	});
}

describe("suite-wide test default", () => {
	it("the preload's default is 15 s and the env lever resolves every shape", () => {
		expect(DEFAULT_TEST_TIMEOUT_MS).toBe(15_000);
		expect(timeoutFromEnv(undefined)).toBe(DEFAULT_TEST_TIMEOUT_MS);
		expect(timeoutFromEnv("200")).toBe(200);
		expect(() => timeoutFromEnv("abc")).toThrow(`PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got "abc"`);
		expect(() => timeoutFromEnv("")).toThrow(`PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got ""`);
		expect(() => timeoutFromEnv("0")).toThrow("PI_TEST_TIMEOUT_MS");
		expect(() => timeoutFromEnv("Infinity")).toThrow("PI_TEST_TIMEOUT_MS");
	});

	it("an unparsable env lever fails the child run in the preload", () => {
		withChildFile(childSource(CASE, ROW_SLEEP_MS), (file) => {
			const r = runChild(file, "abc");
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status).not.toBe(0);
			expect(out).toContain(`error: PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got "abc"`);
		});
	});

	it("an empty env lever fails the child run in the preload", () => {
		withChildFile(childSource(CASE, ROW_SLEEP_MS), (file) => {
			const r = runChild(file, "");
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status).not.toBe(0);
			expect(out).toContain(`error: PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got ""`);
		});
	});

	it("the preload's default is live and settable from the child env", () => {
		withChildFile(childSource(CASE, ROW_SLEEP_MS), (file) => {
			const r = runChild(file, String(CHILD_DEFAULT_MS));
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the child run did not fail: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		});
	});

	it("a row's own timeout beats the child default", () => {
		withChildFile(childSource("sets its own deadline", ROW_SLEEP_MS, 2_000), (file) => {
			const r = runChild(file, "100");
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the child row did not pass: ${out}`).toBe(0);
			expect(out).toContain("1 pass");
		});
	});

	it("the child default also applies under the gate's --parallel mode", () => {
		withChildFile(childSource(CASE, ROW_SLEEP_MS), (file) => {
			const r = runChild(file, String(CHILD_DEFAULT_MS), ["--parallel=3"]);
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the parallel child run did not fail: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		});
	});
});
