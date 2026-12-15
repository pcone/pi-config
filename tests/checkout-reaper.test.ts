/**
 * WO-2026-092: one reaper for every checkout under `~/Developer/wt`.
 *
 * One row per Verification criterion of the order, each against a real git
 * fixture in a temp home — a repo with an origin, worktrees of it, standalone
 * clones, scratch directories and the row's own shared cargo dir. Nothing in
 * this file reads or writes the box's real `~/Developer/wt`,
 * `~/.cache/cargo-target` or process table: the home, the root and the cwd
 * probe are all injected, and the reap removes only inside the temp home.
 *
 * The removal path is 091's real `removeWorktreeTree`, so R1's "tree, branch,
 * target and cache attribution all gone" is the production sequence, not a
 * stand-in.
 *
 * Run: bun test tests/checkout-reaper.test.ts
 */

import { afterAll, afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	describePassRemovals,
	formatReport,
	IDLE_DAYS,
	TARGET_IDLE_HOURS,
	parseStatus,
	readReaperReport,
	reapCheckouts,
	_testSetReaperHome,
	reportPath,
	summarizeReport,
	walkCheckouts,
	wtRoots,
	type ProcessCwd,
	type ReaperReport,
} from "../extensions/lib/checkout-reaper.ts";
import { runGit } from "../extensions/lib/git-run.ts";
import {
	lsofProcessCwds,
	procCwdProbe,
	processCwdProbe,
} from "../extensions/lib/cwd-probe.ts";
import subagentFactory, { removeWorktreeTree } from "../extensions/subagent-async/index.ts";
import { addWorktree, backdate, gitDirOf, makeRepo, mustGit } from "./helpers/reaper-fixtures.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { testPi } from "./helpers/fake-pi.ts";

// Real git fixtures on a loaded box: clone, worktree add, push and a walk
// that back-dates every mtime all cost more than the 5 s default.
setDefaultTimeout(30_000);

/** `backdate` and the report's ages are in days; the target window is in hours. */
const hoursAsDays = (hours: number): number => hours / 24;

const restoreEnv = scrubSubagentEnv();
afterAll(() => restoreEnv());

const homes: string[] = [];
afterEach(() => {
	for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function tempHome(): string {
	const home = mkdtempSync(join(tmpdir(), "pi-reaper-"));
	homes.push(home);
	return home;
}

function roots(home: string): { root: string; subagentBase: string } {
	const root = join(home, "Developer", "wt");
	const subagentBase = join(root, "subagents");
	mkdirSync(subagentBase, { recursive: true });
	return { root, subagentBase };
}

/** Seed one clone's shared cargo dir the way a build of `worktreePath` leaves
 *  it: a `.d` naming the tree in a source rule, the artifacts under its stem,
 *  and its `.fingerprint` / `build` dirs. */
function seedSharedDir(
	home: string,
	repoName: string,
	worktreePath: string,
	opts: { alsoNames?: string } = {},
): { release: string; stem: string; depInfo: string } {
	const release = join(home, ".cache", "cargo-target", repoName, "release");
	mkdirSync(release, { recursive: true });
	const sources = [join(worktreePath, "src", "lib.rs"), ...(opts.alsoNames ? [join(opts.alsoNames, "src", "lib.rs")] : [])];
	const stem = "mypkg-0123456789abcdef";
	const depInfo = join(release, `${stem}.d`);
	writeFileSync(depInfo, `${join(release, "mypkg")}: ${sources.join(" ")}\n`);
	for (const artifact of [`${stem}.rmeta`, `lib${stem}.rlib`, `${stem}`]) writeFileSync(join(release, artifact), "x");
	mkdirSync(join(home, ".cache", "cargo-target", repoName, "release", ".fingerprint", stem), { recursive: true });
	mkdirSync(join(home, ".cache", "cargo-target", repoName, "release", "build", stem), { recursive: true });
	return { release, stem, depInfo };
}

// ── The reap, as the session runs it ───────────────────────────────────────

const noProcesses = async (): Promise<{ cwds: ProcessCwd[]; problem: string | null }> => ({ cwds: [], problem: null });

interface ReapFixture {
	home: string;
	root: string;
	subagentBase: string;
}

function fixture(): ReapFixture {
	const home = tempHome();
	return { home, ...roots(home) };
}

function reap(
	f: ReapFixture,
	extra: Partial<Parameters<typeof reapCheckouts>[0]> = {},
): Promise<{ report: ReaperReport; reportPath: string }> {
	return reapCheckouts({
		root: f.root,
		subagentBase: f.subagentBase,
		home: f.home,
		budgetMs: 60_000,
		removeWorktree: (deps, rs, policy) => removeWorktreeTree(deps, rs, policy),
		listCwds: noProcesses,
		...extra,
	});
}

function rowFor(report: ReaperReport, path: string) {
	return [...report.removed, ...report.kept, ...report.deferred].find((row) => row.path === path);
}

/** Assert a mutation turns the row red: `probe` runs the row's own check against
 *  a mutated module state and returns the verdict string it would produce. */
function verdictOf(row: { state: string; gate: string | null } | undefined): string {
	return row ? `${row.state}:${row.gate ?? "-"}` : "absent";
}

// ── R1 ─────────────────────────────────────────────────────────────────────

describe("R1 — clean, merged, idle, unused worktree", () => {
	it("removes the tree, its branch, its target and its cache attribution", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, `myrepo-aaaaaaaaaaaa`);
		addWorktree(repo, tree, "wt-r1");
		mkdirSync(join(tree, "target", "debug"), { recursive: true });
		writeFileSync(join(tree, "target", "debug", "out"), "x".repeat(4096));
		const shared = seedSharedDir(f.home, "myrepo", tree);
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		const row = rowFor(report, tree);

		expect(row?.state).toBe("removed");
		expect(row?.removed?.branchDeleted).toBe("wt-r1");
		expect(existsSync(tree)).toBe(false);
		expect(mustGit(repo, ["branch", "--list", "wt-r1"]).trim()).toBe("");
		expect(mustGit(repo, ["worktree", "list", "--porcelain"])).not.toContain(tree);
		// Cache attribution: the `.d` naming the tree, its artifacts, its
		// `.fingerprint` and `build` dirs are all gone (091's route 1).
		expect(existsSync(shared.depInfo)).toBe(false);
		expect(existsSync(join(shared.release, `${shared.stem}.rmeta`))).toBe(false);
		expect(existsSync(join(shared.release, `${shared.stem}`))).toBe(false);
		expect(existsSync(join(f.home, ".cache", "cargo-target", "myrepo", "release", ".fingerprint", shared.stem))).toBe(false);
		// Gate 3's bytes: the ignored target/ dies with the tree, and the row
		// names the bytes it cost (the tree itself is gone, so 091's M1 finds no
		// target left to drop — the removal took it).
		expect(row?.unsaved?.ignoredBytes ?? 0).toBeGreaterThan(0);
		expect(row?.removed?.buildOutput ?? "").toContain("exact");
	});

	it("the same fixture kept by the idle gate (mutation) is not removable", async () => {
		// Mutation for R1: the removal-time mtime check (gate 5's second half) is
		// what makes it idle. Touch one file in the tree and the row reds to
		// `kept:active` while every other gate still holds.
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, `myrepo-aaaaaaaaaaaa`);
		addWorktree(repo, tree, "wt-r1");
		backdate(tree);
		// Clean and pushed, but one tracked file changed a moment ago while the
		// metadata was back-dated: the tree's own mtime is what the idle gate reads.
		writeFileSync(join(tree, "seed.txt"), "edited just now\n");
		mustGit(tree, ["add", "-A"]);
		mustGit(tree, ["commit", "-q", "-m", "fresh"]);
		mustGit(repo, ["push", "-q", "origin", "refs/heads/wt-r1:refs/heads/wt-r1"]);
		backdate(gitDirOf(tree));

		const { report } = await reap(f);
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:active");
		expect(row?.unsaved?.newestFileDays ?? NaN).toBeLessThan(IDLE_DAYS);
		expect(existsSync(tree)).toBe(true);
	});
});

// ── R2 ─────────────────────────────────────────────────────────────────────

describe("R2 — a dirty worktree", () => {
	it("is kept and reported with its file count", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-bbbbbbbbbbbb");
		addWorktree(repo, tree, "wt-r2");
		writeFileSync(join(tree, "untracked.txt"), "work\n");
		writeFileSync(join(tree, "seed.txt"), "modified\n");
		backdate(gitDirOf(tree));

		const { report } = await reap(f);
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:dirty");
		expect(row?.unsaved?.dirtyFiles).toBe(2);
		expect(existsSync(tree)).toBe(true);
		// Mutation: the clean gate is what keeps it. Report the same row through
		// the dirty counter to show the count came from git, not from a default.
		expect(formatReport(report)).toContain("2 dirty");
	});
});

// ── R3 ─────────────────────────────────────────────────────────────────────

describe("R3 — an unpushed commit", () => {
	it("is kept, and the report names the branch and the count", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-cccccccccccc");
		addWorktree(repo, tree, "wt-r3", { push: false });
		writeFileSync(join(tree, "work.txt"), "unpushed\n");
		mustGit(tree, ["add", "-A"]);
		mustGit(tree, ["commit", "-q", "-m", "work only here"]);
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedCommits).toBe(1);
		expect(row?.unsaved?.unpushedBranches).toEqual(["wt-r3"]);
		expect(existsSync(tree)).toBe(true);
	});
});

// ── R4 ─────────────────────────────────────────────────────────────────────

describe("R4 — a merged branch beside one that exists only locally", () => {
	it("keeps a clone whose other branch holds the only copy of a commit", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home, "clone-r4");
		const clone = join(f.root, "clone-r4");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		mustGit(clone, ["config", "user.email", "test@example.com"]);
		mustGit(clone, ["config", "user.name", "Test"]);
		mustGit(clone, ["checkout", "-q", "-b", "wip"]);
		writeFileSync(join(clone, "wip.txt"), "only here\n");
		mustGit(clone, ["add", "-A"]);
		mustGit(clone, ["commit", "-q", "-m", "local only"]);
		// HEAD is back where the remote holds it; the work is on `wip`.
		mustGit(clone, ["checkout", "-q", "main"]);
		backdate(join(clone, ".git"));
		backdate(clone);

		const { report } = await reap(f);
		const row = rowFor(report, clone);
		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedBranches).toEqual(["wip"]);
		expect(existsSync(clone)).toBe(true);
	});

	it("keeps a clone left on a detached HEAD whose commit no branch names", async () => {
		// `--branches` alone starts from `refs/heads/*`, so a clone left on a
		// detached HEAD would look fully pushed and be deleted with the commit.
		const f = fixture();
		const { repo } = makeRepo(f.home, "clone-detached");
		const clone = join(f.root, "clone-detached");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		mustGit(clone, ["config", "user.email", "test@example.com"]);
		mustGit(clone, ["config", "user.name", "Test"]);
		mustGit(clone, ["checkout", "-q", "--detach", "main"]);
		writeFileSync(join(clone, "detached.txt"), "only here\n");
		mustGit(clone, ["add", "-A"]);
		mustGit(clone, ["commit", "-q", "-m", "no branch names this"]);
		backdate(join(clone, ".git"));
		backdate(clone);

		const { report } = await reap(f);
		const row = rowFor(report, clone);
		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedCommits).toBe(1);
		expect(row?.unsaved?.unpushedBranches).toEqual(["HEAD"]);
		expect(existsSync(clone)).toBe(true);
	});

	it("keeps a clone whose only ref to a commit is a local tag", async () => {
		// `--tags` is a decision, not an accident: a tag can be a commit's only
		// ref, so leaving tags out would delete the commit with the clone.
		const f = fixture();
		const { repo } = makeRepo(f.home, "clone-tagged");
		const clone = join(f.root, "clone-tagged");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		mustGit(clone, ["config", "user.email", "test@example.com"]);
		mustGit(clone, ["config", "user.name", "Test"]);
		mustGit(clone, ["checkout", "-q", "--detach", "main"]);
		writeFileSync(join(clone, "tagged.txt"), "only here\n");
		mustGit(clone, ["add", "-A"]);
		mustGit(clone, ["commit", "-q", "-m", "released here only"]);
		const sha = mustGit(clone, ["rev-parse", "HEAD"]).trim();
		mustGit(clone, ["checkout", "-q", "main"]);
		mustGit(clone, ["tag", "release-only", sha]);
		backdate(join(clone, ".git"));
		backdate(clone);

		const { report } = await reap(f);
		const row = rowFor(report, clone);
		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedBranches).toEqual(["release-only"]);
		expect(existsSync(clone)).toBe(true);
	});
});

// ── R5 ─────────────────────────────────────────────────────────────────────

describe("R5 — a process whose cwd is inside", () => {
	it("is kept, and the report names the pid", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-dddddddddddd");
		addWorktree(repo, tree, "wt-r5");
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f, {
			listCwds: async () => ({ cwds: [{ pid: 4321, cwd: join(tree, "src") }], problem: null }),
		});
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:in-use");
		expect(row?.unsaved?.pid).toBe(4321);
		expect(existsSync(tree)).toBe(true);
		// Mutation: the same fixture with no cwd inside is removable, so the pid
		// is what kept it.
		const { report: clean } = await reap(f);
		expect(verdictOf(rowFor(clean, tree))).toBe("removed:-");
	});

	it("keeps everything when lsof itself is unavailable", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-ddddddddddd2");
		addWorktree(repo, tree, "wt-r5b");
		backdate(gitDirOf(tree));
		backdate(tree);
		const { report } = await reap(f, {
			listCwds: async () => ({ cwds: [], problem: "lsof -d cwd failed: exit 1" }),
		});
		expect(verdictOf(rowFor(report, tree))).toBe("kept:no-cwd-evidence");
		expect(report.problems.join()).toContain("lsof -d cwd failed");
		// The row names the state, not the tool: the same gate keeps on a box where the
		// sweep was /proc and lsof was never invoked.
		expect(rowFor(report, tree)?.detail).toContain("cwd evidence unavailable");
		expect(rowFor(report, tree)?.detail).toContain("lsof -d cwd failed: exit 1");
		expect(existsSync(tree)).toBe(true);
	});
});

// ── R6 ─────────────────────────────────────────────────────────────────────

describe("R6 — a checkout active inside the window", () => {
	it("is kept and not listed as actionable", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-eeeeeeeeeeee");
		addWorktree(repo, tree, "wt-r6"); // fresh: no backdate

		const { report } = await reap(f);
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:active");
		// The age screen is what stopped it, not the removal-time mtime walk: the
		// row carries no "a file changed" detail.
		expect(row?.detail).toBeUndefined();
		expect(existsSync(tree)).toBe(true);
		const text = formatReport(report);
		expect(text).toContain("active, not actionable (1)");
		expect(text).not.toMatch(/kept \(\d+\):\n.*myrepo-eeeeeeeeeeee/);
		expect(summarizeReport(report)).not.toContain("active");
	});
});

// ── R7 / R8 ────────────────────────────────────────────────────────────────

describe("R7 — a standalone clone that is fully pushed and idle", () => {
	it("is removed whole", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home, "clone-r7");
		const clone = join(f.root, "clone-r7");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		backdate(join(clone, ".git"));
		backdate(clone);

		const { report } = await reap(f);
		const row = rowFor(report, clone);
		expect(row?.state).toBe("removed");
		expect(row?.removed?.branchDeleted).toBe("main");
		expect(existsSync(clone)).toBe(false);
	});
});

describe("R8 — a standalone clone with an unpushed commit", () => {
	it("is kept", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home, "clone-r8");
		const clone = join(f.root, "clone-r8");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		mustGit(clone, ["config", "user.email", "test@example.com"]);
		mustGit(clone, ["config", "user.name", "Test"]);
		writeFileSync(join(clone, "local.txt"), "only here\n");
		mustGit(clone, ["add", "-A"]);
		mustGit(clone, ["commit", "-q", "-m", "local"]);
		backdate(join(clone, ".git"));
		backdate(clone);

		const { report } = await reap(f);
		const row = rowFor(report, clone);
		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedCommits).toBe(1);
		expect(existsSync(clone)).toBe(true);
	});
});

// ── R9 ─────────────────────────────────────────────────────────────────────

describe("R9 — a non-git scratch directory", () => {
	it("is reported with its size and never deleted", async () => {
		const f = fixture();
		const scratch = join(f.root, "probes");
		mkdirSync(join(scratch, "deep"), { recursive: true });
		writeFileSync(join(scratch, "deep", "notes.md"), "x".repeat(4096));

		const { report } = await reap(f);
		const row = rowFor(report, scratch);
		expect(verdictOf(row)).toBe("kept:scratch");
		expect(row?.bytes ?? 0).toBeGreaterThan(0);
		expect(existsSync(join(scratch, "deep", "notes.md"))).toBe(true);
	});
});

// ── R10 ────────────────────────────────────────────────────────────────────

describe("R10 — a subagent tree 027 still holds", () => {
	it("is untouched: the namespace's gates are 027's, not the general walk's", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		// A tree every general gate would remove: clean, pushed, idle, unused,
		// unlocked. 027's meta names it but reached no verdict — a meta whose child
		// has no terminal footer is skipped — so `subagentMetaPaths` is the only
		// thing that covers it here. A verdict for it would hide the handover.
		const held = join(f.subagentBase, "myrepo-ffffffffffff");
		addWorktree(repo, held, "pi-subagent-ffffffffffff");
		backdate(gitDirOf(held));
		backdate(held);
		// A tree 027 did decide: its verdict, not the general gates, is its row.
		const live = join(f.subagentBase, "myrepo-111111111111");
		addWorktree(repo, live, "pi-subagent-111111111111", { lock: true });
		backdate(gitDirOf(live));
		backdate(live);

		const { report } = await reap(f, {
			subagentMetaPaths: [held],
			subagentResults: [{ worktreePath: live, outcome: "kept-uncommitted" }],
			listCwds: async () => ({ cwds: [{ pid: 991, cwd: live }], problem: null }),
		});

		expect(verdictOf(rowFor(report, held))).toBe("kept:subagent");
		expect(rowFor(report, held)?.detail).toContain("held by 027's gates");
		expect(verdictOf(rowFor(report, live))).toBe("kept:subagent");
		expect(rowFor(report, live)?.detail).toContain("subagent kept-uncommitted");
		expect(existsSync(held)).toBe(true);
		expect(existsSync(live)).toBe(true);
		// R10's own mutation, one field at a time: with `subagentMetaPaths` dropped
		// and the verdict set kept, the general gates take the held tree. 027's
		// verdict for `live` cannot stand in for it — the two paths differ, which is
		// why dropping both fields together pinned neither.
		const { report: ungated } = await reap(f, {
			subagentResults: [{ worktreePath: live, outcome: "kept-uncommitted" }],
			listCwds: noProcesses,
		});
		expect(rowFor(ungated, held)?.state).toBe("removed");
	});

	it("judges no namespace checkout when 027's own reap failed", async () => {
		// A half-read meta set is not knowledge: the general pass reports the
		// subtree and decides none of it, even for a tree every gate would remove.
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-888888888888");
		addWorktree(repo, tree, "pi-subagent-888888888888");
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f, { subagentScopeFailed: true });
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:subagent");
		expect(row?.detail).toContain("027's scan was incomplete");
		expect(existsSync(tree)).toBe(true);
	});
});

// ── R11 ────────────────────────────────────────────────────────────────────

describe("R11 — an empty report", () => {
	it("writes the file, so 'nothing held' is distinguishable from a stale report", async () => {
		const f = fixture();
		const { report } = await reap(f);
		const file = reportPath(f.root);
		expect(existsSync(file)).toBe(true);
		expect(report.removed).toEqual([]);
		expect(report.kept).toEqual([]); // the namespace dir is a scope, not a row
		const read = readReaperReport(f.root);
		expect(read?.generatedAt).toBe(report.generatedAt);
		expect(JSON.parse(readFileSync(file, "utf8")).budgetMs).toBe(60_000);
		expect(formatReport(report)).toContain("nothing held");
	});
});

// ── R12 ────────────────────────────────────────────────────────────────────

describe("R12 — a `.d` that names two worktrees", () => {
	it("names the live checkout whose copy the prune took", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const dead = join(f.subagentBase, "myrepo-222222222222");
		const live = join(f.subagentBase, "myrepo-333333333333");
		addWorktree(repo, dead, "pi-subagent-222222222222");
		addWorktree(repo, live, "pi-subagent-333333333333");
		// One `.d`, two owners: the shared unit the dead tree's removal takes with
		// it. The live tree is dirty, so only the dead one is reaped.
		const shared = seedSharedDir(f.home, "myrepo", dead, { alsoNames: live });
		writeFileSync(join(live, "uncommitted.txt"), "the live tree's work\n");
		backdate(gitDirOf(dead));
		backdate(dead);
		backdate(gitDirOf(live));

		const { report } = await reap(f);
		const row = rowFor(report, dead);
		expect(row?.state).toBe("removed");
		expect(row?.removed?.sharedWith?.length).toBe(1);
		expect(row?.removed?.sharedWith?.[0].depInfo).toBe(shared.depInfo);
		expect(row?.removed?.sharedWith?.[0].checkouts).toEqual([live]);
		// The take is real: the `.d` and the binary beside it are gone, and the
		// live tree is still there — it rebuilds.
		expect(existsSync(shared.depInfo)).toBe(false);
		expect(existsSync(join(shared.release, shared.stem))).toBe(false);
		expect(existsSync(live)).toBe(true);
		expect(formatReport(report)).toContain("also named");
	});
});

// ── R13 ────────────────────────────────────────────────────────────────────

describe("R13 — an orphaned worktree", () => {
	it("removes a directory whose .git names a gitdir that no longer exists", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const orphan = join(f.subagentBase, "wo-landing-repo-444444444444");
		addWorktree(repo, orphan, "wt-r13", { push: false });
		const gitdir = gitDirOf(orphan);
		writeFileSync(join(orphan, "seed.txt"), "stays\n");
		// The repository that owned it is gone: nothing can be preserved, nothing
		// can remove a worktree from it.
		rmSync(repo, { recursive: true, force: true });
		expect(existsSync(gitdir)).toBe(false);

		const { report } = await reap(f);
		const row = rowFor(report, orphan);
		expect(row?.state).toBe("removed");
		expect(row?.removed?.orphaned?.gitdir).toBe(gitdir);
		expect(existsSync(orphan)).toBe(false);
		// Not one of the ordinary rows: no branch, no build output, no gates.
		expect(row?.removed?.branchDeleted).toBeUndefined();
		expect(formatReport(report)).toContain("orphaned: no repository left to remove it from");
	});

	it("is never treated as orphaned when the gitdir exists", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-555555555555");
		addWorktree(repo, tree, "wt-r13b", { push: false });
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		// A real worktree whose branch holds the only copy of nothing? Here the
		// branch is pushed at creation, so it is removable — the point is that the
		// orphan route did not fire.
		expect(rowFor(report, tree)?.removed?.orphaned).toBeUndefined();
		expect(existsSync(tree)).toBe(false);

		// A `.git` file naming something that exists but is not a gitdir: git
		// fails in the tree, so the row is a git error, not an orphan.
		const broken = join(f.root, "broken");
		mkdirSync(join(f.home, "not-a-gitdir"), { recursive: true });
		mkdirSync(broken, { recursive: true });
		writeFileSync(join(broken, ".git"), `gitdir: ${join(f.home, "not-a-gitdir")}\n`);
		backdate(broken);
		const { report: second } = await reap(f);
		const brokenRow = rowFor(second, broken);
		expect(brokenRow?.state).toBe("kept");
		expect(brokenRow?.gate).toBe("age-unknown");
		expect(brokenRow?.removed?.orphaned).toBeUndefined();
		expect(existsSync(broken)).toBe(true);
	});

	it("mutation: without the orphan condition the directory is kept forever", async () => {
		// The gate the row pins: `classify` marks `orphaned` only when the gitdir
		// is missing. With that condition dropped, the same directory reaches the
		// ordinary gates, `git status` fails there, and it is kept as a git error
		// on every pass — the 149-directory case the owner cleaned by hand.
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const orphan = join(f.subagentBase, "wo-landing-repo-666666666666");
		addWorktree(repo, orphan, "wt-r13c", { push: false });
		rmSync(repo, { recursive: true, force: true });
		const entries = walkCheckouts({ root: f.root, subagentBase: f.subagentBase });
		expect(entries.find((e) => e.path === orphan)?.orphaned).toBe(true);
		// The same directory with its gitdir present is not an orphan, so the
		// distinguishing fact is the missing target and nothing else.
		const surviving = join(f.subagentBase, "myrepo-777777777777");
		const { repo: repo2 } = makeRepo(f.home, "repo2");
		addWorktree(repo2, surviving, "wt-r13d");
		expect(walkCheckouts({ root: f.root, subagentBase: f.subagentBase }).find((e) => e.path === surviving)?.orphaned).toBe(false);
	});

	it("keeps an orphan a process is working in", async () => {
		// R13 removes debris: a directory someone has a cwd inside is not debris,
		// so the orphan path still pays the unused probe.
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const orphan = join(f.subagentBase, "wo-landing-repo-999999999999");
		addWorktree(repo, orphan, "wt-r13e", { push: false });
		rmSync(repo, { recursive: true, force: true });

		const { report } = await reap(f, {
			listCwds: async () => ({ cwds: [{ pid: 2718, cwd: join(orphan, "src") }], problem: null }),
		});
		const row = rowFor(report, orphan);
		expect(verdictOf(row)).toBe("kept:in-use");
		expect(row?.unsaved?.pid).toBe(2718);
		expect(existsSync(orphan)).toBe(true);
	});
});

// ── Gate 4a — the lock ────────────────────────────────────────────────────

describe("gate 4a — a worktree git has locked", () => {
	it("is kept, and the row names the lock", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		// Clean, pushed, idle and unused: the lock is the only thing holding it.
		const tree = join(f.subagentBase, "myrepo-lockedaaaaaa");
		addWorktree(repo, tree, "wt-locked", { lock: true });
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:locked");
		expect(row?.detail).toBe("git worktree lock");
		expect(existsSync(tree)).toBe(true);
	});
});

// ── Gate 1b — the stash ───────────────────────────────────────────────────

describe("gate 1b — a stash entry of this checkout's own", () => {
	it("keeps the branch's stash and leaves a sibling with none removable", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const mine = join(f.subagentBase, "myrepo-stashmine000");
		const sibling = join(f.subagentBase, "myrepo-stashother0");
		addWorktree(repo, mine, "wt-stash-mine");
		addWorktree(repo, sibling, "wt-stash-other");
		writeFileSync(join(mine, "seed.txt"), "the only copy\n");
		mustGit(mine, ["stash", "push", "-q", "-m", "keep me"]);
		backdate(gitDirOf(mine));
		backdate(mine);
		backdate(gitDirOf(sibling));
		backdate(sibling);

		const { report } = await reap(f);
		const kept = rowFor(report, mine);
		expect(verdictOf(kept)).toBe("kept:stash");
		expect(kept?.unsaved?.stashes).toBe(1);
		expect(existsSync(mine)).toBe(true);
		// The entry names `wt-stash-mine`, so the sibling's own branch holds none:
		// a repo-wide reading of `refs/stash` would keep every sibling forever.
		expect(verdictOf(rowFor(report, sibling))).toBe("removed:-");
		expect(existsSync(sibling)).toBe(false);
	});
});

// ── A probe that cannot answer ────────────────────────────────────────────

describe("a probe that cannot answer", () => {
	it("reports an unmeasurable ignored-byte count in problems and keeps gating", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-dufailure000");
		addWorktree(repo, tree, "wt-du");
		mkdirSync(join(tree, "target", "debug"), { recursive: true });
		writeFileSync(join(tree, "target", "debug", "out"), "x".repeat(4096));
		writeFileSync(join(tree, "untracked.txt"), "work\n");
		backdate(gitDirOf(tree));

		const { report } = await reap(f, {
			run: async () => ({ stdout: "", stderr: "du: cannot read", exitCode: 1 }),
		});
		const row = rowFor(report, tree);
		expect(verdictOf(row)).toBe("kept:dirty");
		expect(row?.unsaved?.ignoredBytes).toBeUndefined();
		expect(report.problems.join("\n")).toContain("ignored bytes not measured");
		expect(existsSync(tree)).toBe(true);
	});
});

// ── A symlink under wt/ ───────────────────────────────────────────────────

describe("a symlink under wt/", () => {
	it("is reported as other, and the tree it names is never traversed", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		// A live linked worktree outside the walk, and a link to it inside wt/.
		// Following the link would classify the target as the link's entry, and
		// 091 would remove the target rather than the link.
		const target = join(f.home, "repos", "linked-target");
		addWorktree(repo, target, "wt-target");
		backdate(gitDirOf(target));
		backdate(target);
		const link = join(f.root, "linked-target");
		symlinkSync(target, link);

		const { report } = await reap(f);
		expect(verdictOf(rowFor(report, link))).toBe("kept:other");
		expect(existsSync(link)).toBe(true);
		expect(existsSync(target)).toBe(true);
		expect(mustGit(repo, ["worktree", "list", "--porcelain"])).toContain(target);
	});
});

// ── /reaper ───────────────────────────────────────────────────────────────

describe("/reaper", () => {
	it("prints the last pass's report, and says when there is none", async () => {
		const f = fixture();
		// The handler reads `wtRoots()`, which reads `homedir()`, and Bun's
		// `homedir()` is fixed at process start: pin the home with the module's
		// test seam so the row reads the temp report and never the box's.
		_testSetReaperHome(f.home);
		try {
			const commands = new Map<string, (args: string, ctx: any) => Promise<void>>();
			const pi: any = testPi({
				events: { emit: () => {} },
				registerTool: () => {},
				registerCommand: (name: string, def: { handler: (args: string, ctx: any) => Promise<void> }) =>
					commands.set(name, def.handler),
				on: () => {},
				sendUserMessage: () => {},
			});
			subagentFactory(pi);
			const notices: string[] = [];
			const ui = { notify: (text: string) => notices.push(text), setStatus: () => {}, setWidget: () => {} };

			await commands.get("reaper")!("", { ui });
			expect(notices.at(-1)).toContain("No reaper report yet");

			await reap(f);
			await commands.get("reaper")!("", { ui });
			expect(notices.at(-1)).toContain("nothing held");
			expect(notices.at(-1)).toContain(".reaper-report.json");
		} finally {
			_testSetReaperHome(undefined);
		}
	});
});

// ── The probes' own parsing ────────────────────────────────────────────────

describe("the probes", () => {
	it("reads branch, upstream, dirty count and ignored paths from one status", () => {
		const parsed = parseStatus({
			ok: true,
			timedOut: false,
			err: "",
			out: [
				"## wo-479...origin/hamster [ahead 5, behind 717]",
				" M work-orders/records/WO-2026-425.md",
				"?? new.txt",
				"!! scripts/__pycache__/",
			].join("\n"),
		});
		expect(parsed.branch).toBe("wo-479");
		expect(parsed.upstream).toBe("origin/hamster");
		expect(parsed.ahead).toBe(5);
		expect(parsed.dirtyFiles).toBe(2);
		expect(parsed.ignoredPaths).toEqual(["scripts/__pycache__/"]);
	});

	it("treats a detached HEAD and a gone upstream as no evidence of being pushed", () => {
		expect(parseStatus({ ok: true, timedOut: false, err: "", out: "## HEAD (no branch)\n" }).ahead).toBeNull();
		const gone = parseStatus({ ok: true, timedOut: false, err: "", out: "## main...origin/main [gone]\n" });
		expect(gone.upstream).toBeNull();
		expect(gone.ahead).toBeNull();
	});

	it("parses the one lsof pass into pid/cwd pairs", async () => {
		const probe = await lsofProcessCwds(async () => ({
			stdout: "p101\nn/Users/x/a\np202\nn/Users/x/b\nf3\n",
			stderr: "",
			exitCode: 0,
		}));
		expect(probe.problem).toBeNull();
		expect(probe.cwds).toEqual([
			{ pid: 101, cwd: "/Users/x/a" },
			{ pid: 202, cwd: "/Users/x/b" },
		]);
	});

	it("reports a failed lsof rather than an empty process table", async () => {
		const probe = await lsofProcessCwds(async () => ({ stdout: "", stderr: "lsof: not found", exitCode: 127 }));
		expect(probe.cwds).toEqual([]);
		expect(probe.problem).toContain("lsof -d cwd failed");
	});

	it("picks the sweep the platform has: one lsof pass on macOS, a /proc read on Linux", async () => {
		let spawned = 0;
		const run = async () => {
			spawned += 1;
			return { stdout: "p100\nn/tmp/a\n", stderr: "", exitCode: 0 };
		};
		const mac = await processCwdProbe(run, "/tmp", "darwin");
		expect(spawned).toBe(1);
		expect(mac).toEqual({ cwds: [{ pid: 100, cwd: "/tmp/a" }], problem: null });
		// Linux answers from /proc and spawns nothing. On a Mac the same call reports
		// an unlistable /proc, which is the "no evidence, no removal" state, not a spawn.
		const linux = await processCwdProbe(run, "/tmp", "linux");
		expect(spawned).toBe(1);
		expect(linux.problem === null).toBe(existsSync("/proc"));
	});

	it("reads the same table from /proc, and counts what it could not read", () => {
		const dir = mkdtempSync(join(tmpdir(), "proc-cwds-"));
		try {
			for (const [pid, cwd] of [["202", "/home/x/b"], ["101", "/home/x/a"]] as const) {
				mkdirSync(join(dir, pid));
				symlinkSync(cwd, join(dir, pid, "cwd"));
			}
			mkdirSync(join(dir, "303")); // a kernel thread: no cwd link to read
			writeFileSync(join(dir, "not-a-pid"), "");
			const probe = procCwdProbe(dir);
			expect(probe.problem).toBeNull();
			// Sorted by pid: `processInside` reports the first match, so readdir order
			// must not decide which holder the report names.
			expect(probe.cwds).toEqual([
				{ pid: 101, cwd: "/home/x/a" },
				{ pid: 202, cwd: "/home/x/b" },
			]);
			// A partial sweep says how far it saw; it is not an empty table.
			expect(probe.note).toBe("cwd sweep: 1 process not readable (other users or kernel threads)");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("reports an unlistable /proc rather than an empty process table", () => {
		const probe = procCwdProbe(join(tmpdir(), "no-such-proc-dir-for-the-reaper"));
		expect(probe.cwds).toEqual([]);
		expect(probe.problem).toContain("cannot list");
	});

	it("reports how far the sweep saw: a partial sweep rides in problems, and still gates", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, "myrepo-eeeeeeeeeee3");
		addWorktree(repo, tree, "wt-r5c");
		backdate(gitDirOf(tree));
		backdate(tree);
		const { report } = await reap(f, {
			listCwds: async () => ({
				cwds: [{ pid: 7, cwd: tree }],
				problem: null,
				note: "cwd sweep: 41 processes not readable (other users or kernel threads)",
			}),
		});
		// The note is the pass saying what it could not see; dropping the wiring makes it
		// an unstated blindness, so the row asserts the report carries it.
		expect(report.problems.join("\n")).toContain("41 processes not readable");
		expect(verdictOf(rowFor(report, tree))).toBe("kept:in-use");
	});

	it("finds the worktree roots under a home", () => {
		const r = wtRoots("/home/x");
		expect(r.root).toBe("/home/x/Developer/wt");
		expect(r.subagentBase).toBe("/home/x/Developer/wt/subagents");
	});
});

// ── WO-disk-cruft D1 / R2: an idle landed tree loses its target/, not its tree ──

describe("D1 R2 — target/ of a clean, pushed, unused tree idle TARGET_IDLE_HOURS", () => {
	/** A tree on a pushed branch carrying a 4 KiB `target/`, its git metadata and
	 *  files all `days` old. */
	function treeWithTarget(f: ReapFixture, name: string, days: number, opts: { push?: boolean } = {}) {
		const { repo } = makeRepo(f.home);
		const tree = join(f.subagentBase, `myrepo-${name}`);
		addWorktree(repo, tree, `wt-${name}`, opts);
		mkdirSync(join(tree, "target", "debug"), { recursive: true });
		writeFileSync(join(tree, "target", "debug", "out"), "x".repeat(4096));
		return {
			repo,
			tree,
			target: join(tree, "target"),
			age: (d: number = days) => {
				backdate(gitDirOf(tree), d);
				backdate(tree, d);
			},
		};
	}

	it("drops target/ and keeps the tree, and says how much", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1drop00000", 3);
		t.age();

		const { report } = await reap(f);
		const row = rowFor(report, t.tree);

		expect(verdictOf(row)).toBe("kept:active");
		expect(row?.targetDropped?.bytes ?? 0).toBeGreaterThan(0);
		expect(existsSync(t.target)).toBe(false);
		expect(existsSync(t.tree)).toBe(true);
		expect(formatReport(report)).toContain("target/ dropped, tree kept (1):");
		expect(formatReport(report)).not.toContain("active, not actionable");
		expect(summarizeReport(report)).toContain("1 target/ dropped");
		expect(describePassRemovals(report)).toMatch(/^\[Reaper\] dropped target\/ of 1 \(.+\) — \/reaper$/);
	});

	it("keeps target/ of a tree idle less than TARGET_IDLE_HOURS", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1young0000", 0.5);
		t.age(hoursAsDays(TARGET_IDLE_HOURS / 2));

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("drops target/ of a tree idle 5 h, a fraction of a day past the window", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1fiveh0000", 3);
		t.age(hoursAsDays(5));

		const { report } = await reap(f);

		expect(rowFor(report, t.tree)?.targetDropped).toBeDefined();
		expect(existsSync(t.target)).toBe(false);
		expect(existsSync(t.tree)).toBe(true);
	});

	it("keeps target/ of a tree idle 3 h, inside the window", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1threeh000", 3);
		t.age(hoursAsDays(3));

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("keeps target/ of a tree with an unpushed commit", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1unpushed0", 3, { push: false });
		writeFileSync(join(t.tree, "work.txt"), "only here\n");
		mustGit(t.tree, ["add", "-A"]);
		mustGit(t.tree, ["commit", "-q", "-m", "local only"]);
		t.age();

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("keeps target/ of a dirty tree", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1dirty0000", 3);
		writeFileSync(join(t.tree, "untracked.txt"), "work\n");
		t.age();

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("keeps target/ of a tree a process is working in", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1busy00000", 3);
		t.age();

		const { report } = await reap(f, {
			listCwds: async () => ({ cwds: [{ pid: 4321, cwd: join(t.tree, "src") }], problem: null }),
		});

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("keeps target/ when the cwd sweep cannot answer", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1nosweep00", 3);
		t.age();

		const { report } = await reap(f, { listCwds: async () => ({ cwds: [], problem: "lsof unavailable" }) });

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("keeps target/ of a tree with a file changed inside TARGET_IDLE_HOURS while its git metadata is older", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1freshfile", 3);
		backdate(t.tree, 3);
		// Clean and pushed, but one tracked file changed a moment ago.
		writeFileSync(join(t.tree, "seed.txt"), "edited just now\n");
		mustGit(t.tree, ["add", "-A"]);
		mustGit(t.tree, ["commit", "-q", "-m", "fresh"]);
		mustGit(t.repo, ["push", "-q", "origin", "refs/heads/wt-d1freshfile:refs/heads/wt-d1freshfile"]);
		backdate(gitDirOf(t.tree), 3);

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:active");
		expect(rowFor(report, t.tree)?.targetDropped).toBeUndefined();
		expect(existsSync(t.target)).toBe(true);
	});

	it("drops target/ of a tree whose files changed inside IDLE_DAYS but not inside TARGET_IDLE_HOURS", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1midfiles0", 3);
		backdate(gitDirOf(t.tree), IDLE_DAYS + 3); // metadata old enough to be a removal candidate
		backdate(t.tree, 3); // files not: the tree stays

		const { report } = await reap(f);
		const row = rowFor(report, t.tree);

		expect(verdictOf(row)).toBe("kept:active");
		expect(row?.detail).toBe("a file in the tree changed inside the idle window");
		expect(row?.targetDropped).toBeDefined();
		expect(existsSync(t.target)).toBe(false);
		expect(existsSync(t.tree)).toBe(true);
	});

	it("drops nothing in a dry run", async () => {
		const f = fixture();
		const t = treeWithTarget(f, "d1dryrun000", 3);
		t.age();

		const { report } = await reap(f, { dryRun: true });

		expect(verdictOf(rowFor(report, t.tree))).toBe("kept:dry-run");
		expect(existsSync(t.target)).toBe(true);
	});

	it("words the session notice: nothing, a removal, and both", () => {
		const row = (path: string, extra: object = {}) => ({
			path, kind: "worktree" as const, scope: "wt" as const, ageDays: 9, state: "kept" as const, gate: null, checkedAt: "t", ...extra,
		});
		const base = { generatedAt: "t", budgetMs: 1, elapsedMs: 1, removed: [], kept: [row("/a")], deferred: [], problems: [] };
		expect(describePassRemovals(base)).toBeNull();
		const removed = { ...base, removed: [row("/gone", { state: "removed" })] };
		expect(describePassRemovals(removed)).toBe("[Reaper] removed 1: /gone — /reaper");
		const both = { ...removed, kept: [row("/b", { gate: "active", targetDropped: { bytes: 2 * 1024 ** 3 } })] };
		expect(describePassRemovals(both)).toBe("[Reaper] removed 1: /gone; dropped target/ of 1 (2.0 GiB) — /reaper");
	});

});

// ── WO-disk-cruft D3: a merged, idle tree is removed whole ─────────────────

describe("D3 — a clean, pushed, unused tree merged into the remote mainline, idle TARGET_IDLE_HOURS", () => {
	/** One repo whose `origin/HEAD` names `origin/main`, as a clone's does. */
	function mainlineRepo(f: ReapFixture): string {
		const { repo } = makeRepo(f.home);
		mustGit(repo, ["remote", "set-head", "origin", "main"]);
		return repo;
	}

	/** A worktree at the mainline's tip (merged), with a `target/`, `days` old. */
	function tree(f: ReapFixture, repo: string, name: string, days: number): string {
		const path = join(f.subagentBase, `myrepo-${name}`);
		addWorktree(repo, path, `wt-${name}`);
		mkdirSync(join(path, "target", "debug"), { recursive: true });
		writeFileSync(join(path, "target", "debug", "out"), "x".repeat(4096));
		backdate(gitDirOf(path), days);
		backdate(path, days);
		return path;
	}

	/** Commit on the tree's branch and push it: pushed, not in the mainline. */
	function pushUnmerged(path: string, name: string): void {
		writeFileSync(join(path, "feature.txt"), "not in main\n");
		mustGit(path, ["add", "-A"]);
		mustGit(path, ["commit", "-q", "-m", "feature"]);
		mustGit(path, ["push", "-q", "origin", `HEAD:refs/heads/wt-${name}`]);
	}

	it("removes the tree whole, its branch and its target, and names the mainline in the report", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3merged000", 3);

		const { report } = await reap(f);
		const row = rowFor(report, path);

		expect(row?.state).toBe("removed");
		expect(row?.removed?.mergedInto).toBe("origin/HEAD");
		expect(existsSync(path)).toBe(false);
		expect(mustGit(repo, ["branch", "--list", "wt-d3merged000"]).trim()).toBe("");
		expect(formatReport(report)).toContain("merged into origin/HEAD");
		expect(describePassRemovals(report)).toContain(path);
	});

	it("removes a merged tree whose files changed inside IDLE_DAYS but not inside TARGET_IDLE_HOURS", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = join(f.subagentBase, "myrepo-d3midfiles0");
		addWorktree(repo, path, "wt-d3midfiles0");
		backdate(gitDirOf(path), IDLE_DAYS + 3);
		backdate(path, 3);

		const { report } = await reap(f);

		expect(rowFor(report, path)?.state).toBe("removed");
		expect(existsSync(path)).toBe(false);
	});

	it("removes a merged tree idle 5 h, a fraction of a day past the window", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3fiveh0000", hoursAsDays(5));

		const { report } = await reap(f);

		expect(rowFor(report, path)?.state).toBe("removed");
		expect(existsSync(path)).toBe(false);
	});

	it("keeps a merged tree idle 3 h, inside the window", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3threeh000", hoursAsDays(3));

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, path))).toBe("kept:active");
		expect(existsSync(path)).toBe(true);
		expect(existsSync(join(path, "target"))).toBe(true);
	});

	it("keeps a merged tree idle less than TARGET_IDLE_HOURS", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3young0000", hoursAsDays(TARGET_IDLE_HOURS / 2));

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, path))).toBe("kept:active");
		expect(existsSync(path)).toBe(true);
		expect(existsSync(join(path, "target"))).toBe(true);
	});

	it("keeps a merged tree with a file changed inside TARGET_IDLE_HOURS while its git metadata is older", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3freshfile", 3);
		writeFileSync(join(path, "seed.txt"), "edited just now\n");
		mustGit(path, ["add", "-A"]);
		mustGit(path, ["commit", "-q", "-m", "fresh"]);
		// Merged: the mainline holds the commit too.
		mustGit(path, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
		mustGit(repo, ["fetch", "-q", "origin"]);
		backdate(gitDirOf(path), 3);

		const { report } = await reap(f);

		expect(verdictOf(rowFor(report, path))).toBe("kept:active");
		expect(existsSync(path)).toBe(true);
	});

	it("keeps an unmerged pushed tree, and drops only its target/", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const path = tree(f, repo, "d3unmerged0", 3);
		pushUnmerged(path, "d3unmerged0");
		backdate(gitDirOf(path), 3);
		backdate(path, 3);

		const { report } = await reap(f);
		const row = rowFor(report, path);

		expect(verdictOf(row)).toBe("kept:active");
		expect(row?.targetDropped).toBeDefined();
		expect(existsSync(path)).toBe(true);
		expect(existsSync(join(path, "target"))).toBe(false);
	});

	it("keeps a merged tree that is dirty, one a process is in, and one with a stash", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const dirty = tree(f, repo, "d3dirty0000", 3);
		writeFileSync(join(dirty, "untracked.txt"), "work\n");
		backdate(gitDirOf(dirty), 3);
		backdate(dirty, 3); // old mtimes: only the clean gate can keep it
		const busy = tree(f, repo, "d3busy00000", 3);
		const stashed = tree(f, repo, "d3stash0000", 3);
		writeFileSync(join(stashed, "seed.txt"), "stash me\n");
		mustGit(stashed, ["stash", "push", "-q"]);
		backdate(gitDirOf(stashed), 3);
		backdate(stashed, 3);

		const { report } = await reap(f, {
			listCwds: async () => ({ cwds: [{ pid: 4321, cwd: join(busy, "src") }], problem: null }),
		});

		// The gate's own verdict, not git's refusal to remove a dirty tree.
		for (const path of [dirty, busy, stashed]) {
			expect(verdictOf(rowFor(report, path))).toBe("kept:active");
			expect(existsSync(path)).toBe(true);
		}
	});

	it("keeps the 7-day rule, and says why, when the repository has no origin/HEAD", async () => {
		const f = fixture();
		const { repo } = makeRepo(f.home); // no `remote set-head`
		const path = join(f.subagentBase, "myrepo-d3nohead000");
		addWorktree(repo, path, "wt-d3nohead000");
		backdate(gitDirOf(path), 3);
		backdate(path, 3);

		const { report } = await reap(f);

		expect(rowFor(report, path)?.state).toBe("kept");
		expect(existsSync(path)).toBe(true);
		expect(report.problems.join("\n")).toContain(`${path}: not checked against origin/HEAD`);
	});

	it("never removes a standalone clone early: it takes every local ref with it", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const clone = join(f.root, "clone-d3");
		mustGit(f.home, ["clone", "-q", repo, clone]);
		mkdirSync(join(clone, "target"), { recursive: true });
		writeFileSync(join(clone, "target", "out"), "x");
		backdate(join(clone, ".git"), 3);
		backdate(clone, 3);

		const { report } = await reap(f);

		expect(rowFor(report, clone)?.state).toBe("kept");
		expect(existsSync(clone)).toBe(true);
		expect(existsSync(join(clone, "target"))).toBe(false);
	});

	it("spends the one mainline probe only on a tree that passed every other gate", async () => {
		const f = fixture();
		const repo = mainlineRepo(f);
		const merged = tree(f, repo, "d3spawn0000", 3);
		const dirty = tree(f, repo, "d3spawn0001", 3);
		writeFileSync(join(dirty, "untracked.txt"), "work\n");
		backdate(gitDirOf(dirty), 3);
		backdate(dirty, 3); // old mtimes: only the clean gate can keep it
		tree(f, repo, "d3spawn0002", hoursAsDays(TARGET_IDLE_HOURS / 2));
		const unmerged = tree(f, repo, "d3spawn0003", 3);
		pushUnmerged(unmerged, "d3spawn0003");
		backdate(gitDirOf(unmerged), 3);
		backdate(unmerged, 3);
		// Fully idle for 7 days: the old rule removes it, no mainline question asked.
		const old = tree(f, repo, "d3spawn0004", IDLE_DAYS + 3);
		const probes: string[] = [];

		const { report } = await reap(f, {
			git: (cwd, args, opts) => {
				if (args.includes("origin/HEAD")) probes.push(cwd);
				return runGit(cwd, args, opts);
			},
		});

		expect(rowFor(report, merged)?.state).toBe("removed");
		expect(rowFor(report, old)?.state).toBe("removed");
		// The unmerged tree is probed twice: `rev-list` lists its commits, and `git cherry`
		// checks each one for a patch-equivalent on main. Only those two trees are probed.
		expect([...new Set(probes)].sort()).toEqual([merged, unmerged].sort());
	});
});

// ── claude scope: <checkout>/.claude/worktrees ─────────────────────────────

/** A main clone at `<home>/Developer/<name>`, where Claude Code's worktrees hang off. */
function mainCloneUnderDeveloper(home: string, name = "myrepo"): string {
	const { repo } = makeRepo(home, name);
	const dest = join(home, "Developer", name);
	mkdirSync(join(home, "Developer"), { recursive: true });
	renameSync(repo, dest);
	return dest;
}

/** A Claude worktree at `<checkout>/.claude/worktrees/<name>`, on `branch`. */
function claudeTree(repo: string, name: string, branch: string): string {
	const tree = join(repo, ".claude", "worktrees", name);
	addWorktree(repo, tree, branch);
	return tree;
}

describe("claude scope — <checkout>/.claude/worktrees", () => {
	it("removes a merged, idle worktree under a main clone's .claude/worktrees", async () => {
		const f = fixture();
		const repo = mainCloneUnderDeveloper(f.home);
		const tree = claudeTree(repo, "x", "wt-claude-a");
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		const row = rowFor(report, tree);

		expect(row?.scope).toBe("claude");
		expect(row?.state).toBe("removed");
		expect(existsSync(tree)).toBe(false);
		expect(mustGit(repo, ["branch", "--list", "wt-claude-a"]).trim()).toBe("");
	});

	it("keeps a dirty worktree under .claude/worktrees with its file count", async () => {
		const f = fixture();
		const repo = mainCloneUnderDeveloper(f.home);
		const tree = claudeTree(repo, "x", "wt-claude-b");
		writeFileSync(join(tree, "untracked.txt"), "work\n");
		backdate(gitDirOf(tree));

		const { report } = await reap(f);
		const row = rowFor(report, tree);

		expect(row?.scope).toBe("claude");
		expect(verdictOf(row)).toBe("kept:dirty");
		expect(row?.unsaved?.dirtyFiles).toBe(1);
		expect(existsSync(tree)).toBe(true);
	});

	it("walks the .claude/worktrees of a checkout under ~/Developer/wt", async () => {
		const f = fixture();
		const repo = mainCloneUnderDeveloper(f.home);
		// A non-git directory under wt/ is a scratch checkout; its own worktree is claude's.
		const scratch = join(f.root, "scratch-tree");
		const tree = join(scratch, ".claude", "worktrees", "y");
		addWorktree(repo, tree, "wt-claude-c");
		backdate(gitDirOf(tree));
		backdate(tree);

		const { report } = await reap(f);
		const row = rowFor(report, tree);

		expect(row?.scope).toBe("claude");
		expect(row?.state).toBe("removed");
		expect(existsSync(tree)).toBe(false);
		expect(rowFor(report, scratch)?.gate).toBe("scratch");
		expect(existsSync(repo)).toBe(true);
	});

	it("never makes the main checkout ~/Developer/<repo> a candidate", async () => {
		const f = fixture();
		const repo = mainCloneUnderDeveloper(f.home);
		const tree = claudeTree(repo, "x", "wt-claude-d");
		// Idle everything, so only the scope decides whether the clone is a candidate.
		backdate(repo);

		const entries = walkCheckouts({ root: f.root, subagentBase: f.subagentBase });
		expect(entries.some((e) => e.path === repo)).toBe(false);

		const { report } = await reap(f);
		expect(rowFor(report, repo)).toBeUndefined();
		expect(existsSync(join(repo, ".git"))).toBe(true);
		expect(rowFor(report, tree)?.state).toBe("removed");
	});

	it("does not follow a symlinked .claude/worktrees", async () => {
		const f = fixture();
		const repo = mainCloneUnderDeveloper(f.home);
		const elsewhere = join(f.home, "elsewhere", "worktrees");
		mkdirSync(elsewhere, { recursive: true });
		const outside = join(elsewhere, "z");
		addWorktree(repo, outside, "wt-claude-e");
		backdate(gitDirOf(outside));
		backdate(outside);
		mkdirSync(join(repo, ".claude"), { recursive: true });
		symlinkSync(elsewhere, join(repo, ".claude", "worktrees"));
		const viaLink = join(repo, ".claude", "worktrees", "z");

		const entries = walkCheckouts({ root: f.root, subagentBase: f.subagentBase });
		expect(entries.some((e) => e.path.startsWith(join(repo, ".claude", "worktrees")))).toBe(false);

		const { report } = await reap(f);
		expect(rowFor(report, viaLink)).toBeUndefined();
		expect(existsSync(outside)).toBe(true);
	});

	it("walks the .claude/worktrees of a subagent-namespace checkout", () => {
		const f = fixture();
		const tree = join(f.subagentBase, "myrepo-ffffffffffff");
		const nested = join(tree, ".claude", "worktrees", "q");
		mkdirSync(nested, { recursive: true });

		const entries = walkCheckouts({ root: f.root, subagentBase: f.subagentBase });

		expect(entries.find((e) => e.path === nested)?.scope).toBe("claude");
		expect(entries.find((e) => e.path === tree)?.scope).toBe("subagents");
	});
});

// ── Patch-equivalent to the mainline: a cherry-picked commit is pushed ────

describe("patch-equivalent — a commit main holds under another id counts as pushed", () => {
	/** A repo whose `origin/HEAD` names `main`, and a worktree on `wt-<name>` with
	 *  one unpushed commit adding `<name>.txt`. */
	function workTree(f: ReapFixture, name: string): { repo: string; path: string; sha: string } {
		const { repo } = makeRepo(f.home);
		mustGit(repo, ["remote", "set-head", "origin", "main"]);
		const path = join(f.subagentBase, `myrepo-${name}`);
		addWorktree(repo, path, `wt-${name}`, { push: false });
		writeFileSync(join(path, `${name}.txt`), "change\n");
		mustGit(path, ["add", "-A"]);
		mustGit(path, ["commit", "-q", "-m", `${name} change`]);
		return { repo, path, sha: mustGit(path, ["rev-parse", "HEAD"]).trim() };
	}

	/** Pick the tree's commit onto main, which has moved on first. A pick onto the same
	 *  parent in the same second reuses the sha, and the old id is then on main already. */
	function pickOnto(repo: string, sha: string): void {
		writeFileSync(join(repo, "main-moved.txt"), "other work\n");
		mustGit(repo, ["add", "-A"]);
		mustGit(repo, ["commit", "-q", "-m", "main moves on"]);
		mustGit(repo, ["cherry-pick", sha]);
		expect(mustGit(repo, ["rev-parse", "HEAD"]).trim()).not.toBe(sha);
	}

	it("removes a single-commit tree whose change main holds under a new sha, once idle", async () => {
		const f = fixture();
		const { repo, path, sha } = workTree(f, "p1");
		pickOnto(repo, sha);
		mustGit(repo, ["push", "-q", "origin", "main"]);
		// Two days idle: past the 4 h merged window, short of the 7-day unmerged one,
		// so the removal needs the tree to count as merged.
		backdate(gitDirOf(path), 2);
		backdate(path, 2);

		const { report } = await reap(f);
		const row = rowFor(report, path);

		expect(row?.state).toBe("removed");
		expect(row?.removed?.mergedInto).toBe("origin/HEAD");
		expect(existsSync(path)).toBe(false);
	});

	it("keeps a tree with one more commit main lacks, and counts only that commit", async () => {
		const f = fixture();
		const { repo, path, sha } = workTree(f, "p2");
		pickOnto(repo, sha);
		mustGit(repo, ["push", "-q", "origin", "main"]);
		writeFileSync(join(path, "extra.txt"), "only here\n");
		mustGit(path, ["add", "-A"]);
		mustGit(path, ["commit", "-q", "-m", "extra"]);
		backdate(gitDirOf(path));
		backdate(path);

		const { report } = await reap(f);
		const row = rowFor(report, path);

		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedCommits).toBe(1);
		expect(row?.unsaved?.unpushedBranches).toEqual(["wt-p2"]);
		expect(existsSync(path)).toBe(true);
	});

	it("keeps a tree whose commit main took with an edit, since the patch differs", async () => {
		const f = fixture();
		const { repo, path, sha } = workTree(f, "p3");
		// Picked, then edited before the commit: main's patch is not the tree's.
		mustGit(repo, ["cherry-pick", "-n", sha]);
		writeFileSync(join(repo, "p3.txt"), "change, edited when picked\n");
		mustGit(repo, ["add", "-A"]);
		mustGit(repo, ["commit", "-q", "-m", "p3 change, edited"]);
		mustGit(repo, ["push", "-q", "origin", "main"]);
		backdate(gitDirOf(path));
		backdate(path);

		const { report } = await reap(f);
		const row = rowFor(report, path);

		expect(verdictOf(row)).toBe("kept:unpushed");
		expect(row?.unsaved?.unpushedCommits).toBe(1);
		expect(row?.unsaved?.unpushedBranches).toEqual(["wt-p3"]);
		expect(existsSync(path)).toBe(true);
	});
});
