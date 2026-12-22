/**
 * The preload's re-entry through pi-config's `bin/heavy --` (tests/heavy-entry.ts).
 * The unit rows inject env, cgroup text, cmdline and spawn; the real rows run a
 * child `bun test` through the fixture's own preload.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ENV_HELD, heavyBinPath, heavyEntry, parseCmdline, type HeavyEntryIO } from "./heavy-entry.ts";

const PI = "/w/pi-config/tests";
const REPO_HEAVY = "/w/pi-config/bin/heavy";
const AC = "/w/agent-chat/node_modules/pi-config/tests";
const AC_BIN = "/w/agent-chat/node_modules/pi-config/bin/heavy";
const CGROUP = "0::/user.slice/user-1002.slice/session-23.scope\n";
const CMDLINE = "bun\0test\0tests/registry.test.ts\0";

function fakeIO(over: {
	cgroup?: string | null;
	cmdline?: string | null;
	held?: string;
	exitCode?: number | null;
	signalCode?: string | null;
	exists?: string[];
}): HeavyEntryIO & { calls: string[][] } {
	const calls: string[][] = [];
	const proc: Record<string, string | null> = {
		"/proc/self/cgroup": over.cgroup === undefined ? CGROUP : over.cgroup,
		"/proc/self/cmdline": over.cmdline === undefined ? CMDLINE : over.cmdline,
	};
	const have = new Set(over.exists ?? [REPO_HEAVY]);
	return {
		calls,
		readProc: (path) => proc[path] ?? null,
		env: (name) => (name === ENV_HELD ? over.held : undefined),
		exists: (path) => have.has(path),
		spawn: (argv) => {
			calls.push(argv);
			return { exitCode: over.exitCode === undefined ? 0 : over.exitCode, signalCode: over.signalCode ?? null };
		},
	};
}

describe("heavyEntry", () => {
	it("on Linux with no slot held: spawns pi-config's bin/heavy -- with the exact argv and returns the child's status", () => {
		const io = fakeIO({ exitCode: 7 });
		expect(heavyEntry(PI, io)).toBe(7);
		expect(io.calls).toEqual([[REPO_HEAVY, "--", "bun", "test", "tests/registry.test.ts"]]);
	});

	it("a child exit of 0 is returned, not treated as continue", () => {
		expect(heavyEntry(PI, fakeIO({ exitCode: 0 }))).toBe(0);
	});

	it("HEAVY_SLOT_HELD set (under bin/heavy or tfd's run_tests): continues without spawning", () => {
		const io = fakeIO({ held: "0" });
		expect(heavyEntry(PI, io)).toBeUndefined();
		expect(io.calls).toEqual([]);
	});

	it("a --parallel worker with no HEAVY_SLOT_HELD refuses, naming bin/test, and never re-enters", () => {
		const io = fakeIO({ cmdline: "bun\0test\0--test-worker\0--isolate\0" });
		expect(() => heavyEntry(PI, io)).toThrow("start the run with bin/test");
		expect(io.calls).toEqual([]);
	});

	it("a --parallel worker under a held slot continues without spawning", () => {
		const io = fakeIO({ held: "0", cmdline: "bun\0test\0--test-worker\0--isolate\0" });
		expect(heavyEntry(PI, io)).toBeUndefined();
		expect(io.calls).toEqual([]);
	});

	it("no /proc/self/cgroup (macOS): continues without spawning", () => {
		const io = fakeIO({ cgroup: null });
		expect(heavyEntry(PI, io)).toBeUndefined();
		expect(io.calls).toEqual([]);
	});

	it("a signal death maps to 128 + signal number", () => {
		expect(heavyEntry(PI, fakeIO({ exitCode: null, signalCode: "SIGTERM" }))).toBe(143);
		expect(heavyEntry(PI, fakeIO({ exitCode: null, signalCode: "SIGKILL" }))).toBe(137);
	});

	it("missing bin/heavy is an error naming the path tried", () => {
		expect(() => heavyEntry(PI, fakeIO({ exists: [] }))).toThrow(`tried ${REPO_HEAVY}`);
	});
});

describe("heavyBinPath", () => {
	it("pi-config as the repo: <root>/bin/heavy", () => {
		expect(heavyBinPath(PI, (p) => p === REPO_HEAVY)).toBe(REPO_HEAVY);
	});

	it("pi-config under agent-chat's node_modules: <node_modules/pi-config>/bin/heavy", () => {
		expect(heavyBinPath(AC, (p) => p === AC_BIN)).toBe(AC_BIN);
	});
});

describe("parseCmdline", () => {
	it("drops the trailing NUL and keeps an empty argument in the middle", () => {
		expect(parseCmdline("a\0\0b\0")).toEqual(["a", "", "b"]);
	});
});

const tmp = mkdtempSync(join(tmpdir(), "heavy-entry-probe-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function gitIn(cwd: string, ...args: string[]): void {
	const r = Bun.spawnSync(["git", "-C", cwd, ...args], {
		env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
	});
	if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
}

/** A pi-config main checkout and a linked worktree that edits its own bin/heavy. */
function worktreeFixture(): { main: string; wt: string; log: string } {
	const root = mkdtempSync(join(tmp, "worktree-"));
	const main = join(root, "pi-config");
	const wt = join(root, "pi-config-wt");
	mkdirSync(join(main, "tests"), { recursive: true });
	cpSync(join(import.meta.dir, "..", "bin"), join(main, "bin"), { recursive: true });
	cpSync(join(import.meta.dir, "..", "scripts"), join(main, "scripts"), { recursive: true });
	cpSync(join(import.meta.dir, "heavy-entry.ts"), join(main, "tests", "heavy-entry.ts"));
	writeFileSync(join(main, "bin", "heavy"), "#!/bin/sh\nprintf 'MAIN %s\\n' \"$*\" >> \"$HEAVY_LOG\"\nexit 0\n");
	chmodSync(join(main, "bin", "heavy"), 0o755);
	writeFileSync(join(main, "tests", ".keep"), "");
	gitIn(main, "init", "-q");
	gitIn(main, "add", ".");
	gitIn(main, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
	gitIn(main, "worktree", "add", "-q", "--detach", wt, "HEAD");
	writeFileSync(join(wt, "bin", "heavy"), "#!/bin/sh\nprintf 'WORKTREE %s\\n' \"$*\" >> \"$HEAVY_LOG\"\nexit 0\n");
	chmodSync(join(wt, "bin", "heavy"), 0o755);
	return { main, wt, log: join(root, "heavy.log") };
}

describe("linked worktree suite entry", () => {
	it("heavyBinPath resolves the main checkout's bin/heavy, not the worktree's", () => {
		const { main, wt } = worktreeFixture();
		expect(heavyBinPath(join(wt, "tests"))).toBe(join(main, "bin", "heavy"));
	});

	it("bin/test in a linked worktree runs the main checkout's bin/heavy", () => {
		const { main, wt, log } = worktreeFixture();
		const env: Record<string, string | undefined> = { ...process.env, HEAVY_LOG: log };
		delete env[ENV_HELD];
		const r = Bun.spawnSync([join(wt, "bin", "test"), "tests/anything.test.ts"], { cwd: wt, env, stdio: ["ignore", "pipe", "pipe"] });
		expect(r.exitCode).toBe(0);
		expect(readFileSync(log, "utf8")).toContain(`MAIN -- bun test --parallel=3 tests/anything.test.ts`);
		expect(readFileSync(log, "utf8")).not.toContain("WORKTREE");
	});
});

// Real rows: a fixture dir whose preload calls heavyEntry, and whose test prints
// its slot and cgroup. The child env drops HEAVY_SLOT_HELD so the fixture re-enters, and sets HOME
// to a temp dir so its core tokens and usage line stay out of the machine-wide ~/.cache/heavy-slots.
const sliceLanded = readFileSync(join(import.meta.dir, "..", "bin", "heavy_slot.py"), "utf8").includes("slice_argv");

function runProbe(): string {
	const dir = mkdtempSync(join(tmp, "fixture-"));
	writeFileSync(
		join(dir, "preload.ts"),
		`import { heavyEntry } from ${JSON.stringify(join(import.meta.dir, "heavy-entry.ts"))};\n` +
			`const s = heavyEntry(${JSON.stringify(import.meta.dir)});\n` +
			`if (s !== undefined) process.exit(s);\n`,
	);
	writeFileSync(join(dir, "bunfig.toml"), `[test]\npreload = ["./preload.ts"]\n`);
	writeFileSync(
		join(dir, "probe.test.ts"),
		`import { test } from "bun:test";\n` +
			`import { readFileSync } from "node:fs";\n` +
			`test("probe", () => {\n` +
			`  console.log("SLOT " + (process.env.HEAVY_SLOT_HELD ?? "unset"));\n` +
			`  console.log("CGROUP " + readFileSync("/proc/self/cgroup", "utf8").trim());\n` +
			`});\n`,
	);
	const home = mkdtempSync(join(tmp, "home-"));
	// One core token file, as bin/setup makes for HEAVY_CORES=1: a take never creates one (#65).
	mkdirSync(join(home, ".cache", "heavy-slots"), { recursive: true });
	writeFileSync(join(home, ".cache", "heavy-slots", "core-0.lock"), "");
	const env: Record<string, string | undefined> = {
		...process.env,
		XDG_RUNTIME_DIR: `/run/user/${process.getuid?.()}`,
		HOME: home,
		HEAVY_CORES: "1",
	};
	delete env[ENV_HELD];
	const r = Bun.spawnSync([process.execPath, "test", "probe.test.ts"], {
		cwd: dir,
		stdio: ["ignore", "pipe", "pipe"],
		env,
	});
	return r.stdout.toString() + r.stderr.toString();
}

describe("re-entry, real child process", () => {
	it("a child bun test started without a held slot runs with HEAVY_SLOT_HELD set (it went through bin/heavy)", () => {
		const out = runProbe();
		expect(out).toMatch(/SLOT \d+/);
	}, 120_000);

	it.skipIf(!sliceLanded)("the same child reports a cgroup under heavy.slice", () => {
		const out = runProbe();
		expect(out).toContain("/heavy.slice/");
	}, 120_000);
});
