/**
 * bin/scratch-sweep: removes entries past their target's max age (the TARGETS table).
 * Design: README.md § heavy.slice.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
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
