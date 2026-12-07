/**
 * The one reap pass (`extensions/subagent-async/reap-pass.ts`) and its headless
 * trigger `bin/reap` (WO-disk-cruft D4 S1). Every row runs in a temp home and a temp
 * metas dir: nothing reads the box's `~/Developer/wt` or `/tmp` metas. The home seam
 * is the reaper's `_testSetReaperHome`; the subprocess row sets `HOME`, which a fresh
 * process reads at start.
 *
 * Run: bun test tests/reap-pass.test.ts
 */
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _testSetReaperHome } from "../extensions/lib/checkout-reaper.ts";
import { reapUsageFile } from "../extensions/lib/reap-usage.ts";
import { acquireLock } from "../extensions/lib/run-lock.ts";
import { PI_SUBAGENT_META_DIR_ENV } from "../extensions/lib/subagent-state.ts";
import { REAP_SKIPPED_LINE, reapLockFile, runReapPass } from "../extensions/subagent-async/reap-pass.ts";
import { addWorktree, backdate, gitDirOf, makeRepo } from "./helpers/reaper-fixtures.ts";
import { childEnv } from "./helpers/subagent-env.ts";

setDefaultTimeout(30_000);

const dirs: string[] = [];
function tempHome(): string {
	const home = mkdtempSync(join(tmpdir(), "reap-pass-home-"));
	dirs.push(home);
	mkdirSync(join(home, "Developer", "wt"), { recursive: true });
	return home;
}
afterEach(() => {
	_testSetReaperHome(undefined);
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const reportOf = (home: string): string => join(home, "Developer", "wt", ".reaper-report.json");
const usageLines = (home: string): string[] =>
	readFileSync(reapUsageFile(home), "utf8").split("\n").filter((line) => line !== "");
const linuxOnly = it.skipIf(!existsSync("/proc/self/stat"));

describe("runReapPass lock", () => {
	it("runs a pass when the lock is free and releases it", async () => {
		const home = tempHome();
		_testSetReaperHome(home);
		const outcome = await runReapPass({ selfSessionId: "s" });
		expect(outcome.ran).toBe(true);
		expect(existsSync(reportOf(home))).toBe(true);
		expect(reapLockFile()).toBe(join(home, ".cache", "pi-config", "reaper.lock"));
		expect(existsSync(reapLockFile())).toBe(false);
	});

	it("releases the lock when the pass throws", async () => {
		const home = tempHome();
		_testSetReaperHome(home);
		// An unreadable report destination: the pass's report write cannot be a directory.
		const lockFile = join(home, "lock");
		mkdirSync(reportOf(home), { recursive: true });
		await runReapPass({ selfSessionId: "s", lockFile }).catch(() => undefined);
		expect(existsSync(lockFile)).toBe(false);
	});

	linuxOnly("skips at once, writing no report, when a live process holds the lock", async () => {
		const home = tempHome();
		_testSetReaperHome(home);
		const held = acquireLock(reapLockFile())!;
		try {
			expect(await runReapPass({ selfSessionId: "s" })).toEqual({ ran: false });
			expect(existsSync(reportOf(home))).toBe(false);
		} finally {
			held();
		}
		expect((await runReapPass({ selfSessionId: "s" })).ran).toBe(true);
	});
});

describe("runReapPass selfSessionId", () => {
	/** A finished, clean subagent tree whose meta names `parent` as its spawning session and a
	 *  dead owner: only a pass for that session adopts it. */
	function finishedTree(home: string, parent: string): { registry: string; tree: string } {
		const { repo } = makeRepo(home);
		const registry = mkdtempSync(join(tmpdir(), "reap-pass-meta-"));
		dirs.push(registry);
		const sid = "subagent-pass-1";
		const tree = join(registry, "tree");
		addWorktree(repo, tree, `pi-subagent-${sid}`, { lock: true });
		writeFileSync(
			join(registry, `pi-subagent-${sid}.meta.json`),
			JSON.stringify({
				agentName: "worker",
				task: "t",
				worktreePath: tree,
				isolationBranch: `pi-subagent-${sid}`,
				parentCwd: repo,
				ownerPid: 999999,
				ownerStartToken: null,
				parentSessionId: parent,
			}),
		);
		writeFileSync(join(registry, `pi-subagent-${sid}.log`), "── Completed (1 turns, exit 0) ──\n");
		return { registry, tree };
	}

	async function passFor(selfSessionId: string, home: string, registry: string): Promise<void> {
		_testSetReaperHome(home);
		const was = process.env[PI_SUBAGENT_META_DIR_ENV];
		process.env[PI_SUBAGENT_META_DIR_ENV] = registry;
		try {
			expect((await runReapPass({ selfSessionId })).ran).toBe(true);
		} finally {
			if (was === undefined) delete process.env[PI_SUBAGENT_META_DIR_ENV];
			else process.env[PI_SUBAGENT_META_DIR_ENV] = was;
		}
	}

	it("removes the finished tree of the session it is given", async () => {
		const home = tempHome();
		const { registry, tree } = finishedTree(home, "sess-owner");
		await passFor("sess-owner", home, registry);
		expect(existsSync(tree)).toBe(false);
	});

	it("a pass with an id no meta carries adopts no subagent tree", async () => {
		const home = tempHome();
		const { registry, tree } = finishedTree(home, "sess-owner");
		await passFor("bin/reap: no session", home, registry);
		expect(existsSync(tree)).toBe(true);
	});
});

describe("bin/reap", () => {
	function run(home: string): { code: number; out: string } {
		const registry = mkdtempSync(join(tmpdir(), "reap-bin-meta-"));
		dirs.push(registry);
		const p = Bun.spawnSync(["bun", join(import.meta.dir, "..", "bin", "reap")], {
			env: { ...childEnv(), HOME: home, [PI_SUBAGENT_META_DIR_ENV]: registry },
			stdout: "pipe",
			stderr: "pipe",
		});
		return { code: p.exitCode, out: p.stdout.toString().trim() };
	}

	it("prints that nothing was removed", () => {
		const home = tempHome();
		expect(run(home)).toEqual({ code: 0, out: "reap: nothing removed" });
		expect(existsSync(reportOf(home))).toBe(true);
	});

	it("appends one disk-use line to reap-usage.tsv", () => {
		const home = tempHome();
		run(home);
		expect(usageLines(home)).toHaveLength(1);
	});

	it("exits 1 and names the usage file when it cannot be written", () => {
		const home = tempHome();
		mkdirSync(reapUsageFile(home), { recursive: true }); // a directory where the file goes: rename fails
		const registry = mkdtempSync(join(tmpdir(), "reap-bin-meta-"));
		dirs.push(registry);
		const p = Bun.spawnSync(["bun", join(import.meta.dir, "..", "bin", "reap")], {
			env: { ...childEnv(), HOME: home, [PI_SUBAGENT_META_DIR_ENV]: registry },
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(p.exitCode).toBe(1);
		expect(p.stderr.toString()).toContain(reapUsageFile(home));
	});

	it("prints what it removed", () => {
		const home = tempHome();
		const { repo } = makeRepo(home);
		const tree = addWorktree(repo, join(home, "Developer", "wt", "myrepo-done"), "done-branch");
		backdate(gitDirOf(tree));
		backdate(tree);
		const out = run(home);
		expect(out.code).toBe(0);
		expect(out.out).toBe(`[Reaper] removed 1: ${tree} — /reaper`);
		expect(existsSync(tree)).toBe(false);
	});

	linuxOnly("prints the skip line and exits 0 when the lock is held", () => {
		const home = tempHome();
		_testSetReaperHome(home);
		const held = acquireLock(reapLockFile())!;
		try {
			expect(run(home)).toEqual({ code: 0, out: REAP_SKIPPED_LINE });
			expect(existsSync(reportOf(home))).toBe(false);
			expect(usageLines(home)).toHaveLength(1);
		} finally {
			held();
		}
	});
});
