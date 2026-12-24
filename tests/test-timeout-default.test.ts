/**
 * pi-config#3: bun's 5 s default killed a registry python row at 5014 ms on a
 * loaded box (a kill point, not its requirement). The suite's deadline has one
 * home, the shared preload. A child run with the lever set to 200 ms and a 400 ms
 * row loses its deadline if the preload's `setDefaultTimeout` is dropped. A
 * nested run with the lever unset sleeps 5.4 s: past bun's default, under the
 * preload's 15 s, so the unset path is covered too. A bad lever must fail in
 * the preload, before any row runs. `bin/test --timeout` must become the lever:
 * bun's flag is invisible to a preload.
 */
import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_TEST_TIMEOUT_MS, timeoutFromEnv } from "./preload-subagent-roots.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const BIN_TEST = join(REPO, "bin", "test");
const CHILD_DEFAULT_MS = 200;
const BIN_TEST_SPAWN_TIMEOUT_MS = 45_000;
const ROW_SLEEP_MS = 400;
const UNSET_PATH_SLEEP_MS = 5_400;
const CASE = "sleeps past the runner default";

/** One row in a child test file. */
function childRow(name: string, sleepMs: number, rowTimeoutMs?: number): string {
	const options = rowTimeoutMs === undefined ? "" : `{ timeout: ${rowTimeoutMs} }, `;
	return (
		`it(${JSON.stringify(name)}, ${options}async () => {\n` +
		`\tawait new Promise((resolve) => setTimeout(resolve, ${sleepMs}));\n` +
		`\texpect(1).toBe(1);\n` +
		`});\n`
	);
}

/** A child test file with one or more rows. */
function childSource(...rows: string[]): string {
	return `import { expect, it } from "bun:test";\n${rows.join("")}`;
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

/** Several child test files sharing one fixture dir, for a multi-file bun test run. */
function withChildFiles(sources: string[], run: (files: string[]) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "test-timeout-pin-"));
	try {
		const files = sources.map((source, index) => {
			const file = join(dir, `child-${index}.test.ts`);
			writeFileSync(file, source);
			return file;
		});
		run(files);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** An undefined lever deletes the key in `childEnv`, so the child sees no lever at all. */
function runChild(file: string, timeoutMs: string | undefined, args: string[] = [], spawnTimeoutMs = 15_000) {
	return spawnSync(process.execPath, ["test", file, ...args], {
		cwd: REPO,
		encoding: "utf8",
		timeout: spawnTimeoutMs,
		env: childEnv({ PI_TEST_TIMEOUT_MS: timeoutMs, FORCE_COLOR: "0" }),
	});
}

/** The lever is unset in the parent, so a child deadline can only come from bin/test's argv. */
function runBinTest(file: string, timeoutArgs: string[], postFileArgs: string[] = []) {
	return spawnSync(BIN_TEST, [...timeoutArgs, file, ...postFileArgs], {
		cwd: REPO,
		encoding: "utf8",
		timeout: BIN_TEST_SPAWN_TIMEOUT_MS,
		env: childEnv({ PI_TEST_TIMEOUT_MS: undefined, FORCE_COLOR: "0" }),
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
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runChild(file, "abc");
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status).not.toBe(0);
			expect(out).toContain(`error: PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got "abc"`);
			// The fixture row passes under any non-throwing lever, so no "1 pass" means no row ran.
			expect(out).not.toContain("1 pass");
		});
	});

	it("an empty env lever fails the child run in the preload", () => {
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runChild(file, "");
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status).not.toBe(0);
			expect(out).toContain(`error: PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got ""`);
			expect(out).not.toContain("1 pass");
		});
	});

	it("the preload's default is live and settable from the child env", () => {
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runChild(file, String(CHILD_DEFAULT_MS));
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the child run did not fail: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		});
	});

	// 5.4 s is the point of this row: it is past bun's 5 s default, so a preload
	// that only sets the default when the lever is set fails it. The parent row's
	// own deadline does not reach the child; both are widened for a loaded box.
	it("a nested run with no lever gets the preload's 15 s default", { timeout: 30_000 }, () => {
		withChildFile(childSource(childRow(CASE, UNSET_PATH_SLEEP_MS)), (file) => {
			const r = runChild(file, undefined, [], 25_000);
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the child run did not pass: ${out}`).toBe(0);
			expect(out).toContain("1 pass");
			expect(out).not.toContain("timed out");
		});
	});

	it("a row's own timeout beats the child default", () => {
		const source = childSource(
			childRow("sets its own deadline", ROW_SLEEP_MS, 2_000),
			childRow("uses the child default", ROW_SLEEP_MS),
		);
		withChildFile(source, (file) => {
			const r = runChild(file, String(CHILD_DEFAULT_MS));
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the child run did not fail a row: ${out}`).not.toBe(0);
			expect(out).toContain("1 pass");
			expect(out).toContain("1 fail");
			expect(out).toContain("uses the child default");
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		});
	});

	it("bin/test's --timeout=N sets a nested run's deadline", { timeout: BIN_TEST_SPAWN_TIMEOUT_MS + 15_000 }, () => {
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runBinTest(file, [`--timeout=${CHILD_DEFAULT_MS}`]);
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the bin/test run did not fail a row: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
			expect(out).not.toContain("1 pass");
		});
	});

	it("bin/test's `--timeout N` sets a nested run's deadline, wherever the flag sits", { timeout: BIN_TEST_SPAWN_TIMEOUT_MS + 15_000 }, () => {
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runBinTest(file, [], ["--timeout", String(CHILD_DEFAULT_MS)]);
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the bin/test run did not fail a row: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
			expect(out).not.toContain("1 pass");
		});
	});

	it("bin/test refuses --timeout without a value", () => {
		const r = spawnSync(BIN_TEST, ["--timeout"], {
			cwd: REPO,
			encoding: "utf8",
			timeout: 5_000,
			env: childEnv({ PI_TEST_TIMEOUT_MS: undefined, FORCE_COLOR: "0" }),
		});
		expect(r.status).toBe(2);
		expect(String(r.stderr)).toContain("bin/test: --timeout needs a value");
	});

	// Multi-file `--parallel` gives each file a `--test-worker --isolate --timeout=5000 …`
	// argv on /proc/self/cmdline (tests/heavy-entry.ts); one file gets a per-file
	// child with a bare command line instead. This guards that path.
	it("the child default also applies in a one-file `--parallel` child (bun-upgrade guard)", () => {
		withChildFile(childSource(childRow(CASE, ROW_SLEEP_MS)), (file) => {
			const r = runChild(file, String(CHILD_DEFAULT_MS), ["--parallel=3"]);
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.error).toBeUndefined();
			expect(r.signal).toBeNull();
			expect(r.status, `the parallel child run did not fail: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		});
	});

	it("a bare multi-file bun test keeps the preload default for every file", { timeout: 45_000 }, () => {
		withChildFiles(
			[childSource(childRow("first file", UNSET_PATH_SLEEP_MS)), childSource(childRow("second file", UNSET_PATH_SLEEP_MS))],
			(files) => {
				const r = spawnSync(process.execPath, ["test", ...files], {
					cwd: REPO,
					encoding: "utf8",
					timeout: 30_000,
					env: childEnv({ PI_TEST_TIMEOUT_MS: undefined, FORCE_COLOR: "0" }),
				});
				const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
				expect(r.error).toBeUndefined();
				expect(r.signal).toBeNull();
				expect(r.status, `the bare multi-file run did not pass: ${out}`).toBe(0);
				expect(out).toContain("2 pass");
				expect(out).not.toContain("timed out");
			}
		);
	});
});
