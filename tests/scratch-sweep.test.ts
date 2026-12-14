/**
 * bin/scratch-sweep: removes entries past their target's max age (the TARGETS table).
 * Design: README.md § heavy.slice.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const SWEEP = join(import.meta.dir, "..", "bin", "scratch-sweep");
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

function ageHours(path: string, hours: number): void {
	const t = (Date.now() - hours * 3600_000) / 1000;
	utimesSync(path, t, t);
}

/** Every target under root, so a spawn never reads the real caches in $HOME. */
function targetOverrides(root: string, scratch: string) {
	return {
		HEAVY_SCRATCH: scratch,
		SWEEP_CARGO_TARGET: join(root, "cargo-target"),
		PI_REQUEST_LOG_DIR: join(root, "pi-requests"),
		SPEND_PACE_DIR: join(root, "spend-pace"),
		SWEEP_DEV_ROOT: join(root, "dev"),
	};
}

function sweepEnv(root: string, scratch: string) {
	return childEnv(targetOverrides(root, scratch));
}

describe("bin/scratch-sweep — age rule", () => {
	it("removes an entry 25 h old and keeps one 1 h old", () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "scratch");
		mkdirSync(join(scratch, "old-dir"), { recursive: true });
		writeFileSync(join(scratch, "old-dir", "f"), "x");
		writeFileSync(join(scratch, "old-file"), "x");
		mkdirSync(join(scratch, "new-dir"));
		writeFileSync(join(scratch, "new-file"), "x");
		ageHours(join(scratch, "old-dir"), 25);
		ageHours(join(scratch, "old-file"), 25);
		ageHours(join(scratch, "new-dir"), 1);
		ageHours(join(scratch, "new-file"), 1);
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: sweepEnv(root, scratch) });
		expect(r.status).toBe(0);
		expect(existsSync(join(scratch, "old-dir"))).toBe(false);
		expect(existsSync(join(scratch, "old-file"))).toBe(false);
		expect(existsSync(join(scratch, "new-dir"))).toBe(true);
		expect(existsSync(join(scratch, "new-file"))).toBe(true);
	}, 20_000);

	it("says so and exits 0 when the scratch dir is missing", () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "absent");
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: sweepEnv(root, scratch) });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain(`${scratch} does not exist; nothing to sweep`);
	}, 20_000);
});

describe("bin/scratch-sweep — cache targets", () => {
	function fixture() {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "scratch");
		mkdirSync(scratch);
		return { root, scratch, cargo: join(root, "cargo-target"), pi: join(root, "pi-requests") };
	}
	function sweep(f: ReturnType<typeof fixture>) {
		return spawnSync(SWEEP, [], { encoding: "utf-8", env: sweepEnv(f.root, f.scratch) });
	}

	it("keeps a cargo checkout whose grandchild is fresh, though its own mtime is old", () => {
		const f = fixture();
		mkdirSync(join(f.cargo, "active", "debug"), { recursive: true });
		writeFileSync(join(f.cargo, "active", "debug", "fresh"), "x");
		ageHours(join(f.cargo, "active", "debug", "fresh"), 1);
		ageHours(join(f.cargo, "active", "debug"), 100);
		ageHours(join(f.cargo, "active"), 100);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.cargo, "active", "debug", "fresh"))).toBe(true);
	}, 20_000);

	it("removes a cargo checkout untouched for 4 days", () => {
		const f = fixture();
		mkdirSync(join(f.cargo, "old", "debug"), { recursive: true });
		writeFileSync(join(f.cargo, "old", "debug", "x"), "x");
		ageHours(join(f.cargo, "old", "debug", "x"), 100);
		ageHours(join(f.cargo, "old", "debug"), 100);
		ageHours(join(f.cargo, "old"), 100);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.cargo, "old"))).toBe(false);
	}, 20_000);

	it("does not count a great-grandchild toward a cargo checkout's age", () => {
		const f = fixture();
		mkdirSync(join(f.cargo, "deep", "a", "b"), { recursive: true });
		writeFileSync(join(f.cargo, "deep", "a", "b", "fresh"), "x");
		ageHours(join(f.cargo, "deep", "a", "b", "fresh"), 1);
		ageHours(join(f.cargo, "deep", "a", "b"), 100);
		ageHours(join(f.cargo, "deep", "a"), 100);
		ageHours(join(f.cargo, "deep"), 100);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.cargo, "deep"))).toBe(false);
	}, 20_000);

	it("keeps a top-level file in cargo-target, though it is old", () => {
		const f = fixture();
		mkdirSync(f.cargo, { recursive: true });
		writeFileSync(join(f.cargo, ".rustc_info.json"), "x");
		ageHours(join(f.cargo, ".rustc_info.json"), 100);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.cargo, ".rustc_info.json"))).toBe(true);
	}, 20_000);

	it("removes a pi-requests jsonl 15 days old", () => {
		const f = fixture();
		mkdirSync(f.pi, { recursive: true });
		writeFileSync(join(f.pi, "2026-11-21.jsonl"), "{}\n");
		ageHours(join(f.pi, "2026-11-21.jsonl"), 15 * 24);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.pi, "2026-11-21.jsonl"))).toBe(false);
	}, 20_000);

	it("keeps a pi-requests jsonl 13 days old", () => {
		const f = fixture();
		mkdirSync(f.pi, { recursive: true });
		writeFileSync(join(f.pi, "2026-11-23.jsonl"), "{}\n");
		ageHours(join(f.pi, "2026-11-23.jsonl"), 13 * 24);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.pi, "2026-11-23.jsonl"))).toBe(true);
	}, 20_000);

	it("keeps a non-jsonl file in pi-requests, though it is 30 days old", () => {
		const f = fixture();
		mkdirSync(f.pi, { recursive: true });
		writeFileSync(join(f.pi, "notes.txt"), "x");
		ageHours(join(f.pi, "notes.txt"), 30 * 24);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(f.pi, "notes.txt"))).toBe(true);
	}, 20_000);

	it("removes a spend ledger day 91 days old", () => {
		const f = fixture();
		const ledger = join(f.root, "spend-pace", "ledger");
		mkdirSync(ledger, { recursive: true });
		writeFileSync(join(ledger, "2026-09-09.jsonl"), "{}\n");
		ageHours(join(ledger, "2026-09-09.jsonl"), 91 * 24);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(ledger, "2026-09-09.jsonl"))).toBe(false);
	}, 20_000);

	it("keeps a spend ledger day 89 days old", () => {
		const f = fixture();
		const ledger = join(f.root, "spend-pace", "ledger");
		mkdirSync(ledger, { recursive: true });
		writeFileSync(join(ledger, "2026-09-11.jsonl"), "{}\n");
		ageHours(join(ledger, "2026-09-11.jsonl"), 89 * 24);
		expect(sweep(f).status).toBe(0);
		expect(existsSync(join(ledger, "2026-09-11.jsonl"))).toBe(true);
	}, 20_000);

	it("says so for a missing cache dir and still sweeps the others", () => {
		const f = fixture();
		mkdirSync(f.pi, { recursive: true });
		writeFileSync(join(f.pi, "old.jsonl"), "{}\n");
		ageHours(join(f.pi, "old.jsonl"), 15 * 24);
		const r = sweep(f);
		expect(r.status).toBe(0);
		expect(r.stdout).toContain(`${f.cargo} does not exist; nothing to sweep`);
		expect(existsSync(join(f.pi, "old.jsonl"))).toBe(false);
	}, 20_000);
});

describe("bin/scratch-sweep — the env override rule", () => {
	/**
	 * HOME is a temp root, so a default a blank or unset override resolves to lands
	 * under it: the row cannot reach the box's real caches.
	 */
	function blankEnv(overrides: Record<string, string | undefined>) {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "scratch");
		mkdirSync(scratch);
		return { root, env: childEnv({ HOME: root, ...targetOverrides(root, scratch), ...overrides }) };
	}

	it("exits non-zero naming PI_REQUEST_LOG_DIR when it is empty", () => {
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: blankEnv({ PI_REQUEST_LOG_DIR: "" }).env });
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("scratch-sweep: PI_REQUEST_LOG_DIR is set but empty");
	}, 20_000);

	it("exits non-zero naming SWEEP_CARGO_TARGET when it is whitespace", () => {
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: blankEnv({ SWEEP_CARGO_TARGET: "   " }).env });
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("scratch-sweep: SWEEP_CARGO_TARGET is set but empty");
	}, 20_000);

	it("exits non-zero naming SPEND_PACE_DIR when it is empty", () => {
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: blankEnv({ SPEND_PACE_DIR: "" }).env });
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("scratch-sweep: SPEND_PACE_DIR is set but empty");
	}, 20_000);

	it("unset takes each target's default under $HOME", () => {
		const { root, env } = blankEnv({ SWEEP_CARGO_TARGET: undefined, PI_REQUEST_LOG_DIR: undefined, SPEND_PACE_DIR: undefined });
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain(`${join(root, ".cache", "cargo-target")} does not exist; nothing to sweep`);
		expect(r.stdout).toContain(`${join(root, ".cache", "pi-requests")} does not exist; nothing to sweep`);
		expect(r.stdout).toContain(`${join(root, ".cache", "spend-pace", "ledger")} does not exist; nothing to sweep`);
	}, 20_000);

	it("keeps the whitespace a set value carries, so a padded path is the path", () => {
		const { root, env } = blankEnv({});
		const padded = join(root, " cargo-target ");
		mkdirSync(join(padded, "old", "debug"), { recursive: true });
		writeFileSync(join(padded, "old", "debug", "x"), "x");
		ageHours(join(padded, "old", "debug", "x"), 100);
		ageHours(join(padded, "old", "debug"), 100);
		ageHours(join(padded, "old"), 100);
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: { ...env, SWEEP_CARGO_TARGET: padded } });
		expect(r.status).toBe(0);
		expect(existsSync(join(padded, "old"))).toBe(false);
	}, 20_000);
});

const HOLD = "import fcntl, sys, time\nf = open(sys.argv[1], 'rb')\nfcntl.flock(f, fcntl.LOCK_EX)\nprint('locked', flush=True)\ntime.sleep(60)\n";

/** A child process holding an exclusive flock on lock, resolved once it holds it. */
function holdLock(lock: string): Promise<ChildProcess> {
	return new Promise((resolve, reject) => {
		const child = spawn("python3", ["-I", "-c", HOLD, lock], { env: childEnv({}), stdio: ["ignore", "pipe", "inherit"] });
		child.once("error", reject);
		child.stdout?.once("data", () => resolve(child));
	});
}

describe("bin/scratch-sweep — cargo target roots", () => {
	/** HOME is the temp root too, so a row that ignored SWEEP_DEV_ROOT still could not reach ~/Developer. */
	function devFixture() {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "scratch");
		mkdirSync(scratch);
		return { dev: join(root, "dev"), env: childEnv({ HOME: root, ...targetOverrides(root, scratch) }) };
	}
	function run(f: ReturnType<typeof devFixture>) {
		return spawnSync(SWEEP, [], { encoding: "utf-8", env: f.env });
	}
	/** A clone's target/ with a CACHEDIR.TAG and a .cargo-lock in each profile. */
	function clone(f: ReturnType<typeof devFixture>, name: string, profiles = ["debug"]): string {
		const target = join(f.dev, name, "target");
		mkdirSync(target, { recursive: true });
		writeFileSync(join(target, "CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n");
		for (const profile of profiles) {
			mkdirSync(join(target, profile), { recursive: true });
			writeFileSync(join(target, profile, ".cargo-lock"), "");
		}
		return target;
	}
	/** A file at dir/name, its mtime `hours` old. */
	function fileEntry(dir: string, name: string, hours: number): string {
		mkdirSync(dir, { recursive: true });
		const path = join(dir, name);
		writeFileSync(path, "x");
		ageHours(path, hours);
		return path;
	}
	/** A dir at dir/name holding one file, both `hours` old. */
	function dirEntry(dir: string, name: string, hours: number): string {
		const path = join(dir, name);
		fileEntry(path, "f", hours);
		ageHours(path, hours);
		return path;
	}

	it("removes entries untouched 7 days in deps, build, incremental and .fingerprint, keeps fresh ones", () => {
		const f = devFixture();
		const debug = join(clone(f, "a"), "debug");
		const stale = [
			fileEntry(join(debug, "deps"), "old.rlib", 192),
			dirEntry(join(debug, "build"), "old-pkg", 192),
			dirEntry(join(debug, "incremental"), "old-sess", 192),
			dirEntry(join(debug, ".fingerprint"), "old-fp", 192),
		];
		const fresh = [
			fileEntry(join(debug, "deps"), "new.rlib", 1),
			dirEntry(join(debug, "build"), "new-pkg", 1),
			dirEntry(join(debug, "incremental"), "new-sess", 1),
			dirEntry(join(debug, ".fingerprint"), "new-fp", 1),
		];
		expect(run(f).status).toBe(0);
		for (const path of stale) expect(existsSync(path)).toBe(false);
		for (const path of fresh) expect(existsSync(path)).toBe(true);
	}, 20_000);

	it("keeps an incremental session dir with a fresh file inside, though the dir is old (depth 1)", () => {
		const f = devFixture();
		const sess = dirEntry(join(clone(f, "a"), "debug", "incremental"), "sess", 1);
		ageHours(sess, 192);
		expect(run(f).status).toBe(0);
		expect(existsSync(sess)).toBe(true);
	}, 20_000);

	it("leaves a clone without CACHEDIR.TAG untouched", () => {
		const f = devFixture();
		const debug = join(f.dev, "a", "target", "debug");
		mkdirSync(debug, { recursive: true });
		writeFileSync(join(debug, ".cargo-lock"), "");
		const stale = fileEntry(join(debug, "deps"), "old.rlib", 192);
		expect(run(f).status).toBe(0);
		expect(existsSync(stale)).toBe(true);
	}, 20_000);

	it("leaves <DEV>/wt/<x>/target untouched, though it has a CACHEDIR.TAG", () => {
		const f = devFixture();
		const stale = fileEntry(join(clone(f, "wt/x"), "debug", "deps"), "old.rlib", 192);
		expect(run(f).status).toBe(0);
		expect(existsSync(stale)).toBe(true);
	}, 20_000);

	it("skips a profile whose .cargo-lock a running build holds, names it, and sweeps the other profile", async () => {
		const f = devFixture();
		const target = clone(f, "a", ["debug", "release"]);
		const held = fileEntry(join(target, "debug", "deps"), "old.rlib", 192);
		const free = fileEntry(join(target, "release", "deps"), "old.rlib", 192);
		const holder = await holdLock(join(target, "debug", ".cargo-lock"));
		try {
			const r = run(f);
			expect(r.status).toBe(0);
			expect(r.stdout).toContain(`skipped ${join(target, "debug")}: a build holds its lock`);
			expect(existsSync(held)).toBe(true);
			expect(existsSync(free)).toBe(false);
		} finally {
			holder.kill();
		}
	}, 20_000);

	it("prints one summary line per clone with the entries and bytes its sweep freed", () => {
		const f = devFixture();
		const debug = join(clone(f, "a"), "debug");
		fileEntry(join(clone(f, "b"), "debug", "deps"), "new.rlib", 1);
		fileEntry(join(debug, "deps"), "old.rlib", 192);
		dirEntry(join(debug, "build"), "old-pkg", 192);
		const lines = run(f).stdout.split("\n");
		const summary = (name: string) => lines.find((l) => l.startsWith(`scratch-sweep: ${join(f.dev, name)} freed `));
		expect(summary("a")).toMatch(/ bytes in 2 entries$/);
		expect(summary("b")).toMatch(/ bytes in 0 entries$/);
	}, 20_000);

	it("keeps top-level files of target/, though they are old", () => {
		const f = devFixture();
		const timings = fileEntry(clone(f, "a"), "test-timings.json", 192);
		expect(run(f).status).toBe(0);
		expect(existsSync(timings)).toBe(true);
	}, 20_000);

	it("exits non-zero naming SWEEP_DEV_ROOT when it is empty", () => {
		const f = devFixture();
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: { ...f.env, SWEEP_DEV_ROOT: "" } });
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("scratch-sweep: SWEEP_DEV_ROOT is set but empty");
	}, 20_000);
});
