/**
 * Every checkout under `~/Developer/wt` and under each checkout's
 * `.claude/worktrees`, reaped when nothing it holds exists anywhere else
 * (WO-2026-092, owner 2026-11-08; `claude` scope, owner 2026-12-15).
 *
 * One walk classifies each top-level entry — linked `worktree`, standalone
 * `clone`, `scratch` (no `.git`) and `other` — and then the subagent namespace
 * beneath it. A checkout is removed only when every gate holds: clean, nothing
 * only local, unused, idle. One that fails a gate is reported, never deleted,
 * with the specific thing that would be lost: dirty file count, unpushed
 * commits with their branches, stash entries, ignored bytes, or the pid holding
 * it. The report is `~/Developer/wt/.reaper-report.json`, written on every pass
 * whether it held anything or not.
 *
 * Two facts shape the implementation more than the rest:
 *
 * - **Cost.** This runs at every session start. The classification and the one
 *   cwd sweep cost ~0.5 s on this box's ~300 entries (2.5 ms over 236 `/proc`
 *   entries on a Debian box), and a gate costs one git spawn, so the gates run
 *   under a wall-time budget: what the pass did not reach is reported as
 *   deferred, not silently kept.
 * - **Nothing goes with unsaved work.** A gate that cannot be evaluated is a
 *   keep. There is one removal path for a worktree, `removeWorktreeTree`
 *   (WO-2026-091), passed in as `removeWorktree`; this module never runs
 *   `git worktree remove` itself.
 *
 * Design: `docs/design/checkout-reaper.md`. Decision:
 * `decisions/subagents/051-wt-checkout-reaper.md`.
 *
 * No pi import: this module stays unit-testable.
 */
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import {
	type BuildOutputReport,
	type CargoPruneResult,
	type CommandRunner,
	describeBuildOutput,
	dirSizeBytes,
	pruneCargoArtifactsFor,
	removeWorktreeTarget,
	sharedDepInfoFiles,
	spawnRunner,
	worktreeTargetDir,
} from "./build-output-reaper.ts";
import { runGit } from "./git-run.ts";
import { cargoTargetDirFor, cargoTargetRoot, repoNameFromWorktreePath, subagentWorktreeBase } from "./subagent-worktree.ts";

// ── The recorder's calls, as constants ─────────────────────────────────────

/** A checkout whose newest write is older than this is idle enough to be a
 *  candidate. The owner asked for "no longer needed" and left the number to the
 *  recorder, who set 7 days (WO-2026-092 §Rulings). */
export const IDLE_DAYS = 7;

/** A checkout that passes every gate except the 7-day idle ones loses its own
 *  `target/` once it has been idle this long, and the whole tree when it is also
 *  merged into the remote mainline (owner 2026-12-07, WO-disk-cruft § D4: 4 hours,
 *  superseding 1 day, R2 and D3). Build output is the bulk of a landed tree's bytes
 *  and is rebuilt on demand; the tree is not. */
export const TARGET_IDLE_HOURS = 4;

/** A git checkout under `~/Developer/notes` goes once no entry inside it, `.git` included, has
 *  changed ctime for this long (owner 2026-12-15, Matrix `$7I_zVZU5bKyLUBEeqeHybrcLc40pFhCHM_Fduk1B8Kk`).
 *  Reviewers reclone a checkout the pass removed. Design: `docs/design/checkout-reaper.md` § Notes build output. */
export const CHECKOUT_IDLE_HOURS = 72;

/** Wall-time bound on one pass, gates included. Measured, not asserted:
 *  `docs/design/checkout-reaper.md` §Cost carries the numbers behind it. */
export const REAPER_PASS_BUDGET_MS = 1_800;

/** Where the pass leaves what it kept. Written even when it kept nothing. */
export const REAPER_REPORT_FILE = ".reaper-report.json";

/** Files one tree walk stats before it stops and reports its numbers as floors. */
const TREE_WALK_CAP = 2_000;

const MS_PER_DAY = 86_400_000;
const TARGET_IDLE_MS = TARGET_IDLE_HOURS * 3_600_000;

// ── The walk ───────────────────────────────────────────────────────────────

/** A linked worktree (`.git` file), a standalone clone (`.git` directory), a
 *  directory with no `.git` at all, or a shape this module will not judge. */
export type CheckoutKind = "worktree" | "clone" | "scratch" | "other";

/** Which reaper owns the removal decision. The subagent namespace is 027's
 *  (`reapFinishedWorktrees`): the general walk reports those rows and leaves
 *  their gates alone. `claude` is a child of a `<checkout>/.claude/worktrees`
 *  (see {@link scopeParents}); it has the `wt` gates and removal. */
export type CheckoutScope = "wt" | "subagents" | "claude";

export interface CheckoutEntry {
	path: string;
	kind: CheckoutKind;
	scope: CheckoutScope;
	/** The repository a linked worktree belongs to, derived from its gitdir. */
	parentCwd: string | null;
	/** `<clone>/.git` or `<clone>/.git/worktrees/<name>`; null for scratch. */
	gitDir: string | null;
	/** A linked worktree whose gitdir is **gone**: the repository that owned it
	 *  was deleted, so no git gate can run in it and `git worktree remove` has no
	 *  repository to remove it from. */
	orphaned: boolean;
	/** Days since the newest write to the checkout's own git metadata, or null
	 *  when none of it could be read. */
	ageDays: number | null;
}

export interface WalkOptions {
	/** `~/Developer/wt`. */
	root: string;
	/** `~/Developer/wt/subagents`. */
	subagentBase: string;
	now?: number;
}

/** @internal test hook — the home this module reads. `os.homedir()` answers
 *  from the process's start-up home and ignores an in-process `HOME` change, so
 *  a row that drives the real `session_start` pass needs this seam to keep off
 *  the box's own checkouts and shared cargo dirs. Never set outside tests. */
let homeOverride: string | undefined;
export function _testSetReaperHome(home: string | undefined): void {
	homeOverride = home;
}

export function reaperHome(): string {
	return homeOverride ?? homedir();
}

/** `~/Developer/wt` and the subagent namespace inside it, for one home. The home
 *  is explicit, so this never reads `PI_SUBAGENT_WT_ROOT`: a caller that wants the
 *  override refused must read the base itself (the `session_start` handler does,
 *  before the reap chain exists). */
export function wtRoots(home: string = reaperHome()): { root: string; subagentBase: string } {
	const subagentBase = subagentWorktreeBase(home);
	return { root: path.dirname(subagentBase), subagentBase };
}

/**
 * Every candidate under the {@link scopeParents}, classified and aged. No
 * spawns: one `readdir` per scope, one `lstat` per entry and per checkout's
 * `.claude`, and a handful of `stat`s on the paths that move when a checkout is
 * written to.
 *
 * The age is the newest write to the checkout's **own** git metadata — index,
 * HEAD, the worktree's own reflog. A shared path is deliberately not read:
 * `packed-refs` and `refs/` are one copy per clone, so a commit in one worktree
 * would age every sibling. The screen only decides what to look at; the removal
 * itself re-checks the tree's own newest file mtime (`treeNewestWithin`), and a
 * checkout holding uncommitted or unpushed work fails the clean and pushed
 * gates whatever its age says.
 */
export function walkCheckouts(opts: WalkOptions): CheckoutEntry[] {
	const now = opts.now ?? Date.now();
	const entries: CheckoutEntry[] = [];
	const seen = new Set<string>();
	for (const [scope, parent] of scopeParents(opts)) {
		for (const name of readNames(parent)) {
			const full = path.join(parent, name);
			// The namespace directory is a scope, not a scratch entry inside it.
			if (full === opts.subagentBase) continue;
			if (seen.has(full)) continue;
			seen.add(full);
			entries.push(classify(full, scope, now));
		}
	}
	return entries;
}

/**
 * The directories the walk reads, each with its scope. `root` (`~/Developer/wt`)
 * and the subagent base are the first two. Then every `<checkout>/.claude/worktrees`
 * whose `<checkout>` is a real directory directly under `~/Developer` (the main
 * clones), under `root`, or under the subagent base. `root` is `<home>/Developer/wt`
 * (see {@link wtRoots}), so `~/Developer` is its parent. The scope root and the
 * subagent base are not checkouts. No symlink is followed at any level.
 */
export function scopeParents(opts: WalkOptions): Array<[CheckoutScope, string]> {
	const developer = path.dirname(opts.root);
	const notScopeRoot = (p: string): boolean => p !== opts.root && p !== opts.subagentBase;
	const checkouts = [
		...realDirs(developer).filter(notScopeRoot),
		...realDirs(opts.root).filter(notScopeRoot),
		...realDirs(opts.subagentBase),
	];
	const scopes: Array<[CheckoutScope, string]> = [["wt", opts.root], ["subagents", opts.subagentBase]];
	for (const checkout of checkouts) {
		const claude = path.join(checkout, ".claude");
		const parent = path.join(claude, "worktrees");
		if (isRealDir(claude) && isRealDir(parent)) scopes.push(["claude", parent]);
	}
	return scopes;
}

/** The real directories directly under `dir` (no symlinks), by name. */
function realDirs(dir: string): string[] {
	return readNames(dir)
		.map((name) => path.join(dir, name))
		.filter(isRealDir);
}

/** Absent is an answer; any other lstat failure (EACCES, EIO) is not, and throws. */
function isRealDir(p: string): boolean {
	try {
		return fs.lstatSync(p).isDirectory();
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code === "ENOENT" || code === "ENOTDIR") return false;
		throw e;
	}
}

function readNames(dir: string): string[] {
	let dirents: fs.Dirent[];
	try {
		dirents = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return []; // no such scope: nothing to walk
	}
	return dirents
		.filter((d) => !d.name.startsWith(".") && (d.isDirectory() || d.isSymbolicLink()))
		.map((d) => d.name)
		.sort();
}

function classify(full: string, scope: CheckoutScope, now: number): CheckoutEntry {
	const base = { path: full, scope, parentCwd: null, gitDir: null, orphaned: false };
	// A symlink is never traversed. A link under `wt/` is a pointer, not a
	// checkout: following it would classify the worktree it names as this
	// entry, and 091 would then remove that tree rather than the link.
	let link: fs.Stats;
	try {
		link = fs.lstatSync(full);
	} catch {
		// Gone between the readdir and the stat: nothing to judge, nothing to keep.
		return { ...base, kind: "other", ageDays: null };
	}
	if (link.isSymbolicLink()) return { ...base, kind: "other", ageDays: null };
	let dotGit: fs.Stats;
	try {
		dotGit = fs.lstatSync(path.join(full, ".git"));
	} catch {
		return { ...base, kind: "scratch", ageDays: ageOf([full], now) };
	}
	if (dotGit.isFile()) {
		const link = worktreeGitDir(full);
		if (!link) return { ...base, kind: "other", ageDays: null };
		const { gitDir, orphaned } = link;
		return {
			...base,
			kind: "worktree",
			orphaned,
			parentCwd: orphaned ? null : parentRepoOf(gitDir),
			gitDir,
			ageDays: orphaned ? null : ageOf(metaPaths(gitDir, "worktree"), now),
		};
	}
	if (dotGit.isDirectory()) {
		const gitDir = path.join(full, ".git");
		return { ...base, kind: "clone", gitDir, ageDays: ageOf(metaPaths(gitDir, "clone"), now) };
	}
	// A symlinked `.git`, a socket, a directory whose `.git` is something else:
	// not a shape this module judges, so not a shape it removes.
	return { ...base, kind: "other", ageDays: null };
}

/** `gitdir: <path>` from a linked worktree's `.git` file. A relative gitdir is
 *  resolved against the worktree, which is what git itself does. */
function readGitDirFile(dotGit: string): string | null {
	let text: string;
	try {
		text = fs.readFileSync(dotGit, "utf8");
	} catch {
		return null;
	}
	const match = /^gitdir:\s*(.+)$/m.exec(text);
	if (!match) return null;
	const target = match[1].trim();
	if (target.length === 0) return null;
	return path.resolve(path.dirname(dotGit), target);
}

/**
 * The gitdir a worktree's `.git` file names, and whether it is gone. Null when `.git` names
 * no gitdir. The owner's R13 (2026-11-09): a gitdir that does not exist makes the worktree
 * an orphan, whatever the tree around it looks like. A gitdir that exists is never orphaned,
 * even when git then fails in the tree.
 */
export function worktreeGitDir(dir: string): { gitDir: string; orphaned: boolean } | null {
	const gitDir = readGitDirFile(path.join(dir, ".git"));
	return gitDir ? { gitDir, orphaned: !fs.existsSync(gitDir) } : null;
}

/** `<repo>/.git/worktrees/<name>` → `<repo>`. Null for any other admin dir: a
 *  hand-made gitdir gives the removal no parent to run git in, and
 *  `removeWorktreeTree` then falls back to the tree itself. */
function parentRepoOf(gitDir: string): string | null {
	const parts = gitDir.split(path.sep);
	if (parts.length < 4) return null;
	if (parts[parts.length - 3] !== ".git" || parts[parts.length - 2] !== "worktrees") return null;
	const repo = parts.slice(0, -3).join(path.sep);
	return repo.length === 0 ? path.sep : repo;
}

/** The files that move when someone works in *this* checkout. */
function metaPaths(gitDir: string, kind: "worktree" | "clone"): string[] {
	const names =
		kind === "clone"
			? ["index", "HEAD", "ORIG_HEAD", "MERGE_HEAD", "FETCH_HEAD", "packed-refs", "logs/HEAD"]
			: ["index", "HEAD", "ORIG_HEAD", "MERGE_HEAD", "REBASE_HEAD", "locked", "logs/HEAD"];
	return names.map((name) => path.join(gitDir, name));
}

/** Days since the newest mtime among `paths`, or null when not one is readable
 *  — an age nobody read is not "old". */
function ageOf(paths: string[], now: number): number | null {
	let newest = 0;
	for (const p of paths) {
		try {
			const st = fs.statSync(p);
			if (st.mtimeMs > newest) newest = st.mtimeMs;
		} catch {
			/* absent: a checkout has no MERGE_HEAD most of the time */
		}
	}
	return newest === 0 ? null : (now - newest) / MS_PER_DAY;
}

// ── The report ─────────────────────────────────────────────────────────────

/** Why a checkout was left alone. `budget` is not a gate — the pass ran out of
 *  wall time before reaching it, and the next pass will. */
export type KeepGate =
	| "scratch"
	| "other"
	| "active"
	| "age-unknown"
	| "no-cwd-evidence"
	| "in-use"
	| "locked"
	| "dirty"
	| "stash"
	| "unpushed"
	| "git-error"
	| "subagent"
	| "budget"
	| "dry-run";

/** The thing that would be lost if the checkout were deleted now. */
export interface UnsavedFacts {
	/** The branch the checkout has out. */
	branch?: string | null;
	/** `git status --porcelain -uall` lines: modified, staged and untracked. */
	dirtyFiles?: number;
	/** Stash entries this checkout would lose — all of a clone's, the ones on
	 *  this worktree's branch for a worktree. */
	stashes?: number;
	/** Commits on this checkout's local branches not reachable from any remote
	 *  ref, and the branches that carry them. */
	unpushedCommits?: number;
	unpushedBranches?: string[];
	/** Bytes git ignores inside the tree. Deleted with it: an ignored file is not
	 *  a blocker (M2 gate 3), so the report names the bytes instead. */
	ignoredBytes?: number;
	/** The process whose cwd is inside the checkout. */
	pid?: number;
	processCwd?: string;
	/** Days since the newest non-ignored file changed, when the tree failed the
	 *  removal-time mtime check while its git metadata looked old. */
	newestFileDays?: number;
}

/** What went with a removed checkout. */
export interface RemovedFacts {
	/** The branch deleted with it, when one was. */
	branchDeleted?: string | null;
	/** D3: removed short of `IDLE_DAYS` because its HEAD is an ancestor of this ref. */
	mergedInto?: string;
	/** R13: an orphaned worktree, deleted with no repository to remove it from. */
	orphaned?: { gitdir: string };
	/** 091's build-output line: `target/` and the clone's shared cargo dir. */
	buildOutput?: string;
	buildOutputReport?: BuildOutputReport;
	/** The shared dir this pass pruned for a checkout 091 does not attribute (a
	 *  seat-made tree outside the subagent namespace). */
	cargo?: CargoPruneResult;
	/** R12: `.d` files this removal took that also named another checkout still
	 *  on disk. That checkout rebuilds the unit; this says so. */
	sharedWith?: Array<{ depInfo: string; checkouts: string[] }>;
}

export interface ReaperRow {
	path: string;
	kind: CheckoutKind;
	scope: CheckoutScope;
	/** Null when no git metadata could be read (`age-unknown`). */
	ageDays: number | null;
	state: "removed" | "kept" | "deferred";
	gate: KeepGate | null;
	detail?: string;
	unsaved?: UnsavedFacts;
	removed?: RemovedFacts;
	/** The tree stayed and its `target/` went (R2): `bytes` is the size measured
	 *  before the removal, `null` when `du` could not read it. */
	targetDropped?: { bytes: number | null };
	/** Scratch rows: measured bytes, and whether the walk stopped early — `true`
	 *  means `bytes` is a floor, not a total. */
	bytes?: number;
	bytesLowerBound?: boolean;
	checkedAt: string;
}

/** A cargo target dir or git checkout under `~/Developer/notes` that the pass removed, with the size
 *  `du` measured before the removal (`null` when it could not be read). */
export interface NotesBuildOutputDrop {
	path: string;
	kind: "cargo" | "checkout";
	bytes: number | null;
}

export interface ReaperReport {
	generatedAt: string;
	/** The pass's wall-time bound, and what it actually took. */
	budgetMs: number;
	elapsedMs: number;
	removed: ReaperRow[];
	kept: ReaperRow[];
	deferred: ReaperRow[];
	/** Set by the pass's notes step (`dropIdleNotesBuildOutput`); absent when the
	 *  general pass ran alone. */
	notesDropped?: NotesBuildOutputDrop[];
	/** Set by the pass's jobs step (`dropOldJobDirs`); absent when the general pass ran alone. */
	jobsDropped?: string[];
	/** Failures outside any one row. */
	problems: string[];
}

export function reportPath(root: string): string {
	return path.join(root, REAPER_REPORT_FILE);
}

/** The last pass's report, or null when none was written, it is unreadable, or
 *  it is from a shape this build does not know. */
export function readReaperReport(root: string): ReaperReport | null {
	let text: string;
	try {
		text = fs.readFileSync(reportPath(root), "utf8");
	} catch {
		return null;
	}
	try {
		const parsed = JSON.parse(text);
		if (!parsed || typeof parsed !== "object") return null;
		if (!Array.isArray(parsed.removed) || !Array.isArray(parsed.kept) || !Array.isArray(parsed.deferred)) return null;
		return parsed as ReaperReport;
	} catch {
		return null;
	}
}

/** Write the report where the next session start and `/reaper` read it. A
 *  rename keeps a concurrent reader off a half-written file. */
export function writeReaperReport(root: string, report: ReaperReport): void {
	const target = reportPath(root);
	const temp = `${target}.tmp`;
	fs.writeFileSync(temp, `${JSON.stringify(report, null, 2)}\n`);
	fs.renameSync(temp, target);
}

/** One line for the session-start summary: what the last pass left held. */
export function summarizeReport(report: ReaperReport): string {
	const parts = [`${report.kept.length} held`, `${report.removed.length} removed`];
	if (report.deferred.length > 0) parts.push(`${report.deferred.length} deferred`);
	if (report.jobsDropped && report.jobsDropped.length > 0) parts.push(`${report.jobsDropped.length} job dirs dropped`);
	const dropped = report.kept.filter((row) => row.targetDropped).length;
	if (dropped > 0) parts.push(`${dropped} target/ dropped`);
	const byGate = new Map<KeepGate, number>();
	for (const row of report.kept) {
		if (!row.gate || row.gate === "scratch" || row.gate === "active") continue;
		byGate.set(row.gate, (byGate.get(row.gate) ?? 0) + 1);
	}
	const named = [...byGate.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([gate, n]) => `${gate} ${n}`);
	return `[Reaper] ${parts.join(", ")}${named.length > 0 ? ` (${named.join(", ")})` : ""} as of ${report.generatedAt.slice(11, 16)} — /reaper`;
}

/** The session-start notice for one pass: what it removed and the `target/` it
 *  dropped, or null when it did neither. */
export function describePassRemovals(report: ReaperReport): string | null {
	const dropped = report.kept.filter((row) => row.targetDropped);
	const notes = report.notesDropped ?? [];
	const jobs = report.jobsDropped ?? [];
	if (report.removed.length === 0 && dropped.length === 0 && notes.length === 0 && jobs.length === 0) return null;
	const parts: string[] = [];
	if (report.removed.length > 0) {
		const lines = report.removed.map((row) => `${row.path}${row.removed?.orphaned ? " (orphaned)" : ""}`);
		parts.push(`removed ${lines.length}: ${lines.slice(0, 6).join(", ")}${lines.length > 6 ? `, +${lines.length - 6} more` : ""}`);
	}
	if (dropped.length > 0) {
		const freed = dropped.reduce((sum, row) => sum + (row.targetDropped?.bytes ?? 0), 0);
		const floor = dropped.some((row) => row.targetDropped?.bytes === null) ? "+" : "";
		parts.push(`dropped target/ of ${dropped.length} (${formatBytes(freed)}${floor})`);
	}
	if (notes.length > 0) {
		const freed = notes.reduce((sum, drop) => sum + (drop.bytes ?? 0), 0);
		const floor = notes.some((drop) => drop.bytes === null) ? "+" : "";
		const named = notes.map((drop) => `${drop.path} (${drop.bytes === null ? "size?" : formatBytes(drop.bytes)})`);
		parts.push(`removed build output of ${notes.length} notes dir(s) (${formatBytes(freed)}${floor}): ${named.join(", ")}`);
	}
	if (jobs.length > 0) parts.push(`dropped ${jobs.length} job dir(s): ${jobs.map(shortPath).join(", ")}`);
	return `[Reaper] ${parts.join("; ")} — /reaper`;
}

/** `/reaper`: one line per row, grouped, with the unsaved thing named. */
export function formatReport(report: ReaperReport): string {
	const lines: string[] = [];
	const age = (row: ReaperRow): string => (row.ageDays === null ? "age?" : `${row.ageDays.toFixed(1)}d`);
	const unsaved = (row: ReaperRow): string => {
		const f = row.unsaved ?? {};
		const bits: string[] = [];
		if (typeof f.dirtyFiles === "number") bits.push(`${f.dirtyFiles} dirty`);
		if (typeof f.unpushedCommits === "number") {
			const branches = f.unpushedBranches?.length ? ` on ${f.unpushedBranches.join(",")}` : "";
			bits.push(`${f.unpushedCommits} unpushed${branches}`);
		}
		if (typeof f.stashes === "number") bits.push(`${f.stashes} stash`);
		if (typeof f.ignoredBytes === "number") bits.push(`${formatBytes(f.ignoredBytes)} ignored`);
		if (typeof f.pid === "number") bits.push(`pid ${f.pid}`);
		if (typeof f.newestFileDays === "number") bits.push(`newest file ${f.newestFileDays.toFixed(1)}d`);
		return bits.join(", ");
	};

	if (report.removed.length > 0) {
		lines.push(`removed (${report.removed.length}):`);
		for (const row of report.removed) {
			const extras = [
				row.removed?.orphaned ? "orphaned: no repository left to remove it from" : null,
				row.removed?.branchDeleted ? `branch ${row.removed.branchDeleted}` : null,
				row.removed?.mergedInto ? `merged into ${row.removed.mergedInto}` : null,
				row.removed?.buildOutput ?? null,
				...(row.removed?.sharedWith ?? []).map(
					(s) => `shared ${shortPath(s.depInfo)} also named ${s.checkouts.map(shortPath).join(",")}`,
				),
			].filter((bit): bit is string => bit !== null);
			lines.push(`  ${shortPath(row.path)} (${age(row)})${extras.length > 0 ? ` — ${extras.join("; ")}` : ""}`);
		}
	}
	const dropped = report.kept.filter((row) => row.targetDropped);
	if (dropped.length > 0) {
		lines.push(`target/ dropped, tree kept (${dropped.length}):`);
		for (const row of dropped) {
			const bytes = row.targetDropped?.bytes;
			lines.push(`  ${shortPath(row.path)} (${age(row)}) — ${typeof bytes === "number" ? formatBytes(bytes) : "size not measured"}`);
		}
	}
	const kept = report.kept.filter((row) => row.gate !== "active");
	if (kept.length > 0) {
		lines.push(`kept (${kept.length}):`);
		for (const row of kept) {
			const what = unsaved(row) || row.detail || "";
			const scratch = typeof row.bytes === "number" ? `${formatBytes(row.bytes)}${row.bytesLowerBound ? "+" : ""}` : "";
			lines.push(`  ${shortPath(row.path)} (${age(row)}) [${row.gate ?? "?"}] ${[what, scratch].filter(Boolean).join(" ")}`.trimEnd());
		}
	}
	const active = report.kept.filter((row) => row.gate === "active" && !row.targetDropped);
	if (active.length > 0) {
		const shown = active.slice(0, 8).map((row) => shortPath(row.path));
		lines.push(
			`active, not actionable (${active.length}): ${shown.join(", ")}${active.length > shown.length ? `, +${active.length - shown.length} more` : ""}`,
		);
	}
	if (report.jobsDropped && report.jobsDropped.length > 0) {
		lines.push(`job dirs dropped (${report.jobsDropped.length}):`);
		for (const dir of report.jobsDropped) lines.push(`  ${shortPath(dir)}`);
	}
	if (report.deferred.length > 0) {
		lines.push(`deferred past the ${report.budgetMs} ms budget (${report.deferred.length}) — evaluated at a later session start:`);
		for (const row of report.deferred) lines.push(`  ${shortPath(row.path)} (${age(row)}) ${row.detail ?? ""}`.trimEnd());
	}
	for (const problem of report.problems) lines.push(`problem: ${problem}`);
	if (lines.length === 0) lines.push("nothing held: every checkout under wt/ is in use, young, or gone.");
	lines.push(`report: ${REAPER_REPORT_FILE} (${report.generatedAt}, ${report.elapsedMs} ms)`);
	return lines.join("\n");
}

function shortPath(p: string): string {
	const home = reaperHome();
	return p.startsWith(`${home}/`) ? `~/${p.slice(home.length + 1)}` : p;
}

function formatBytes(bytes: number): string {
	const mib = bytes / 1024 ** 2;
	if (mib >= 1024) return `${(mib / 1024).toFixed(1)} GiB`;
	if (mib >= 1) return `${mib.toFixed(1)} MiB`;
	return `${Math.round(bytes / 1024)} KiB`;
}

// ── Probes ─────────────────────────────────────────────────────────────────
// The cwd sweep lives in `cwd-probe.ts` (one concern, one file); re-exported
// because that is the surface the reaper's tests and callers already use.

import { processCwdProbe, processInside, type CwdProbe, type ProcessCwd } from "./cwd-probe.ts";

// ── The pass ───────────────────────────────────────────────────────────────

export type RemoveWorktreeFn = (
	deps: { run?: CommandRunner; home?: string },
	rs: { worktreePath: string | null; isolationBranch: string | null; parentHeadCommit: string | null; parentCwd: string },
	policy: { force: boolean; finalCommit: string | null; relockReason: string },
) => Promise<{
	ok: boolean;
	stage?: "unlock" | "remove" | "branch";
	detail?: string;
	buildOutput?: BuildOutputReport;
}>;

export interface ReapCheckoutsOptions {
	root: string;
	subagentBase: string;
	/** The home whose `~/.cache/cargo-target` holds one dir per clone. */
	home?: string;
	now?: number;
	budgetMs?: number;
	/** Gate everything, remove nothing. The dry-run and measurement mode. */
	dryRun?: boolean;
	/** 091's `removeWorktreeTree`. Required: a default here would be a second
	 *  removal path, which this order forbids. */
	removeWorktree: RemoveWorktreeFn;
	/** 027's verdicts for the subagent namespace, so its gates are not re-run
	 *  here (a `ReapResult`, structurally). */
	subagentResults?: ReadonlyArray<{ worktreePath: string; outcome: string; detail?: string }>;
	/** Every worktree path a subagent meta names, as 027's reap read them. A
	 *  namespace checkout one of them names is 027's to decide, whatever this
	 *  pass makes of its age. The set is handed over rather than re-read: the
	 *  same scan costs ~0.4 s for this box's thousand metas. */
	subagentMetaPaths?: Iterable<string>;
	/** 027's scan of the namespace was incomplete — an unreadable meta, a meta
	 *  whose reap threw, or a list that could not be read. A tree it failed to
	 *  attribute must not be judged here, so every namespace checkout is
	 *  reported as ungoverned and none is a removal candidate. */
	subagentScopeFailed?: boolean;
	/** Why the scan was incomplete, named by 027's reap: the meta file that
	 *  yielded nothing, or the meta whose processing threw. Reported so the
	 *  operator can tell a torn file to delete from a failure to investigate. */
	subagentScopeDetail?: string;
	/** Injection seams: the real ones are `runGit`, the cwd sweep and `du`. */
	git?: typeof runGit;
	run?: CommandRunner;
	listCwds?: () => Promise<CwdProbe>;
}

export interface ReapCheckoutsResult {
	report: ReaperReport;
	/** Where the report was written (or would have been, when the write failed). */
	reportPath: string;
}

/**
 * One pass: walk, gate, remove what nothing else holds, report the rest.
 *
 * The gates run cheapest first, so a checkout that is young or locked costs no
 * spawn, and `git status` retires four of them at once. Two expensive probes are
 * deferred until something needs them, because on a box where nothing is
 * removable they must cost nothing:
 *
 * - the cwd sweep runs when the first candidate reaches the unused gate;
 * - the scratch sizes are report-only, so they are measured after every checkout
 *   and only when the pass still has most of its budget left.
 */
export async function reapCheckouts(opts: ReapCheckoutsOptions): Promise<ReapCheckoutsResult> {
	const startedAt = Date.now();
	const now = opts.now ?? startedAt;
	const budgetMs = opts.budgetMs ?? REAPER_PASS_BUDGET_MS;
	const report: ReaperReport = {
		generatedAt: new Date(now).toISOString(),
		budgetMs,
		elapsedMs: 0,
		removed: [],
		kept: [],
		deferred: [],
		problems: [],
	};
	const run = opts.run ?? spawnRunner;
	let probe: CwdProbe | null = null;
	const ctx: ReapContext = {
		home: opts.home ?? reaperHome(),
		now,
		git: opts.git ?? runGit,
		run,
		cwds: async () => {
			if (!probe) {
				probe = opts.listCwds ? await opts.listCwds() : await processCwdProbe(run, reaperHome());
				if (probe.problem) report.problems.push(probe.problem);
				if (probe.note) report.problems.push(probe.note);
			}
			return probe;
		},
		report,
		checkedAt: report.generatedAt,
		entries: [],
		dryRun: opts.dryRun === true,
		removeWorktree: opts.removeWorktree,
	};

	const entries = walkCheckouts({ root: opts.root, subagentBase: opts.subagentBase, now });
	ctx.entries = entries;
	const governed = namespacePaths(opts);
	const elapsed = (): number => Date.now() - startedAt;
	const overBudget = (): boolean => !ctx.dryRun && elapsed() > budgetMs;

	// Orphans first (certainly dead and cheapest to decide), then oldest first: a
	// pass that runs out of budget spends it on the checkouts most likely to be
	// dead, and the order is stable from pass to pass. Scratch is last: it is
	// report-only, so it must never take the budget a gate needed.
	const checkouts = entries.filter((e) => e.kind === "worktree" || e.kind === "clone");
	const others = entries.filter((e) => e.kind === "scratch" || e.kind === "other");
	checkouts.sort((a, b) => {
		const rank = (e: CheckoutEntry): number => (e.orphaned ? Number.MAX_SAFE_INTEGER : (e.ageDays ?? -1));
		return rank(b) - rank(a) || a.path.localeCompare(b.path);
	});
	others.sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1) || a.path.localeCompare(b.path));

	for (const entry of checkouts) {
		try {
			if (entry.scope === "subagents" && (opts.subagentScopeFailed || governed.has(entry.path))) {
				report.kept.push(
					subagentRow(
						entry,
						opts.subagentResults,
						report.generatedAt,
						opts.subagentScopeFailed === true,
						opts.subagentScopeDetail,
					),
				);
				continue;
			}
			if (overBudget()) {
				report.deferred.push(deferredRow(entry, report.generatedAt, "no gate ran"));
				continue;
			}
			const row = await gateAndReap(entry, ctx);
			if (row.state === "removed") report.removed.push(row);
			else report.kept.push(row);
		} catch (e) {
			report.problems.push(`${entry.path}: ${e instanceof Error ? e.message : String(e)}`);
			report.kept.push({ ...baseRow(entry, report.generatedAt), gate: "git-error", detail: "gate threw; see problems" });
		}
	}

	await sizeScratch(others, ctx, ctx.dryRun ? Number.POSITIVE_INFINITY : budgetMs - elapsed(), report);

	report.elapsedMs = elapsed();
	const target = reportPath(opts.root);
	try {
		writeReaperReport(opts.root, report);
	} catch (e) {
		report.problems.push(`${target} not written: ${e instanceof Error ? e.message : String(e)}`);
	}
	return { report, reportPath: target };
}

interface ReapContext {
	home: string;
	now: number;
	git: typeof runGit;
	run: CommandRunner;
	/** The pass's report, so a probe that cannot answer says so in `problems`
	 *  instead of throwing the row away. */
	report: ReaperReport;
	/** The one cwd sweep, run on first need and cached: a pass that removes
	 *  nothing must not pay for it. */
	cwds: () => Promise<CwdProbe>;
	checkedAt: string;
	entries: readonly CheckoutEntry[];
	dryRun: boolean;
	removeWorktree: RemoveWorktreeFn;
}

/** Every worktree path 027's subtree covers: the paths its metas name, and the
 *  verdicts it reached. Its gates are not re-run here. */
function namespacePaths(opts: ReapCheckoutsOptions): Set<string> {
	const paths = new Set<string>();
	for (const result of opts.subagentResults ?? []) {
		if (typeof result.worktreePath === "string" && result.worktreePath.length > 0) paths.add(result.worktreePath);
	}
	for (const path of opts.subagentMetaPaths ?? []) {
		if (typeof path === "string" && path.length > 0) paths.add(path);
	}
	return paths;
}

function deferredRow(entry: CheckoutEntry, checkedAt: string, detail: string): ReaperRow {
	return { ...baseRow(entry, checkedAt), state: "deferred", gate: "budget", detail };
}

function baseRow(entry: CheckoutEntry, checkedAt: string): ReaperRow {
	return { path: entry.path, kind: entry.kind, scope: entry.scope, ageDays: entry.ageDays, state: "kept", gate: null, checkedAt };
}

// ── Scratch, and the subagent namespace ────────────────────────────────────

/** A non-git directory under `wt/`: reported with its age and size, never
 *  deleted (owner ask 3). Sizes are measured by one batched `du` for the whole
 *  set, and only when the pass still has most of its budget — roughly 1.2 s for
 *  this box's 40 dirs/t 1.44 GiB, which is why it never runs before a gate has
 *  had its chance. Rows whose size was not measured say so. */
async function sizeScratch(
	entries: readonly CheckoutEntry[],
	ctx: ReapContext,
	remainingMs: number,
	report: ReaperReport,
): Promise<void> {
	const rows = entries.map((entry) => ({
		entry,
		row: { ...baseRow(entry, report.generatedAt), gate: (entry.kind === "other" ? "other" : "scratch") as KeepGate },
	}));
	if (rows.length === 0) return;
	// Only what the pass can still afford: `du` prints a directory's line as it
	// finishes one, so a kill mid-way leaves the ones already measured, and the
	// rest say so rather than reporting zero.
	const sizes = await batchSizes(ctx.run, entries.map((e) => e.path), Math.min(remainingMs, 4_000));
	for (const { entry, row } of rows) {
		const bytes = sizes.get(entry.path);
		if (bytes !== undefined) row.bytes = bytes;
		else row.detail = "size not measured: the pass had no time left for it";
		report.kept.push(row);
	}
}

/** One `du -sk` for every path at once: `du` counts a shared extent once, and a
 *  batched pass costs one walk instead of one spawn per directory. A path it did
 *  not reach — killed at the bound, or unreadable — is absent from the answer
 *  rather than reported as zero. */
async function batchSizes(run: CommandRunner, paths: readonly string[], timeoutMs: number): Promise<Map<string, number>> {
	const sizes = new Map<string, number>();
	if (paths.length === 0 || timeoutMs <= 0) return sizes;
	const result = await run("du", ["-sk", ...paths], { cwd: path.dirname(paths[0]), timeoutMs });
	for (const line of result.stdout.split("\n")) {
		// macOS separates with a tab, GNU du with spaces.
		const match = /^(\d+)\s+(.+)$/.exec(line.trim());
		if (!match) continue;
		sizes.set(path.resolve(path.dirname(paths[0]), match[2].trim()), Number.parseInt(match[1], 10) * 1024);
	}
	return sizes;
}

/** The subagent namespace is 027's: report its verdict and leave the gates
 *  alone. A namespace checkout no meta names is nobody's record, and falls
 *  through to this pass's gates. */
function subagentRow(
	entry: CheckoutEntry,
	results: ReapCheckoutsOptions["subagentResults"],
	checkedAt: string,
	scopeFailed: boolean,
	scopeDetail?: string,
): ReaperRow {
	const verdict = results?.find((r) => r.worktreePath === entry.path);
	const row: ReaperRow = { ...baseRow(entry, checkedAt), gate: "subagent" };
	row.detail = verdict
		? `subagent ${verdict.outcome}${verdict.detail ? `: ${verdict.detail}` : ""}`
		: scopeFailed
			? `027's scan was incomplete${scopeDetail ? ` (${scopeDetail})` : ""}: its subtree is not judged by this pass`
			: "subagent tree held by 027's gates";
	return row;
}

// ── The gates, one checkout ────────────────────────────────────────────────

async function gateAndReap(entry: CheckoutEntry, ctx: ReapContext): Promise<ReaperRow> {
	const keep = (gate: KeepGate, extra?: Partial<ReaperRow>): ReaperRow => ({ ...baseRow(entry, ctx.checkedAt), gate, ...extra });

	// R13 — a `.git` file whose gitdir is gone. There is nowhere to run a gate
	// (git fails in such a tree) and nowhere to remove a worktree from, so it is
	// decided here, before the gates that need a repository.
	if (entry.orphaned) return removeOrphaned(entry, ctx, keep);

	// gate 4a — git's own "do not remove me".
	if (entry.kind === "worktree" && entry.gitDir && fs.existsSync(path.join(entry.gitDir, "locked"))) {
		return keep("locked", { detail: "git worktree lock" });
	}
	// gate 5 — idle. No metadata read at all is not an age.
	if (entry.ageDays === null) return keep("age-unknown", { detail: "no readable git metadata" });
	if (entry.ageDays < TARGET_IDLE_HOURS / 24) return keep("active");
	// Short of IDLE_DAYS the tree stays unless its work is merged (D3); the gates
	// then decide its `target/` (R2) or its removal. Failing any gate keeps both,
	// and a young tree's row stays the "active" it always was.
	const treeIdle = entry.ageDays >= IDLE_DAYS;
	const target = worktreeTargetDir(entry.path);
	const hold = (gate: KeepGate, extra?: Partial<ReaperRow>): ReaperRow => (treeIdle ? keep(gate, extra) : keep("active"));

	// gate 1 (+ 3's bytes) — one `git status` answers the working tree, the
	// branch and the ignored paths.
	const status = parseStatus(
		await ctx.git(entry.path, ["--no-optional-locks", "status", "--porcelain", "--branch", "--ignored=matching", "-uall"]),
	);
	if (!status.ok) return hold("git-error", { detail: status.detail });
	const unsaved: UnsavedFacts = { branch: status.branch, dirtyFiles: status.dirtyFiles };
	// Report-only, and the young tree's row says none of it: skip the `du`.
	const ignoredBytes = treeIdle ? await ignoredBytesOf(entry, ctx, status.ignoredPaths) : null;
	if (ignoredBytes !== null) unsaved.ignoredBytes = ignoredBytes;
	if (status.dirtyFiles > 0) return hold("dirty", { unsaved });

	const stash = stashesFor(entry, status.branch);
	if (stash.lost > 0) return hold("stash", { unsaved: { ...unsaved, stashes: stash.lost }, detail: stash.detail });

		// gate 2 — nothing only local, by reachability. The patch-equivalence probe
		// is spent at most once per tree, below, after the other gates have passed.
		const reach = await unpushedCandidates(entry, ctx, status);
		if (!reach.ok) return hold("git-error", { detail: reach.detail });
		const candidates = reach.candidates;
		let probe: Promise<Mainline> | null = null;
		const mainline = (): Promise<Mainline> => (probe ??= mainlineOf(entry, ctx));

		// gate 5 again, on the tree: metadata is not the whole checkout.
		const fresh = treeIdle ? treeNewestWithin(entry.path, ctx.now - IDLE_DAYS * MS_PER_DAY, status.ignoredPaths) : null;
		const wholeTreeIdle = treeIdle && fresh === null;
		let merged = false;
		if (wholeTreeIdle) {
			// gate 4b — unused, and the last expensive probe before a removal: a pass
			// that removes nothing never pays for the cwd sweep. Without the probe
			// there is no evidence either way, and "probably fine" is a keep.
			const busy = await unusedCheck(entry, ctx);
			if (busy) return keep(busy.gate, { unsaved: busy.unsaved, detail: busy.detail });
			if (candidates.length > 0) {
				const left = unpushedAfter(candidates, await mainline());
				if (left.length > 0) return keep("unpushed", { unsaved: withUnpushed(unsaved, left, status) });
			}
		} else {
			// The tree stays unless it is merged and has been idle `TARGET_IDLE_HOURS`
			// (D3); its `target/` can still go (R2).
			const stays =
				fresh === null
					? keep("active")
					: keep("active", {
							unsaved: { ...unsaved, newestFileDays: (ctx.now - fresh) / MS_PER_DAY },
							detail: "a file in the tree changed inside the idle window",
						});
			if (treeNewestWithin(entry.path, ctx.now - TARGET_IDLE_MS, status.ignoredPaths) !== null) return stays;
			if (await unusedCheck(entry, ctx)) return stays;
			// Merged: main holds every commit of HEAD, under its own id or another. A merge
			// commit is never `-`, so a merge main lacks blocks it.
			const m = await mainline();
			const left = unpushedAfter(candidates, m);
			merged = m.ok && m.lacking === 0 && left.length === 0;
			if (!merged) {
				if (left.length > 0) return hold("unpushed", { unsaved: withUnpushed(unsaved, left, status) });
				return dropIdleTarget(entry, ctx, target, stays);
			}
		}

	// Every gate holds. R12's scan runs before the removal deletes its evidence.
	const sharedWith = sharedWithLive(entry, ctx);
	const settled = withUnpushed(unsaved, [], status);
	const row: ReaperRow = { ...baseRow(entry, ctx.checkedAt), unsaved: settled, removed: { sharedWith } };
	if (sharedWith.length === 0) delete row.removed;
	if (ctx.dryRun) return { ...row, gate: "dry-run", detail: "every gate holds: dry run, nothing removed" };

	const removal = await removeCheckout(entry, ctx, status, sharedWith);
	if (!removal.ok) return keep(removal.gate ?? "git-error", { unsaved: settled, detail: removal.detail });
	return {
		...row,
		state: "removed",
		gate: null,
		removed: { ...removal.facts, ...(merged ? { mergedInto: MAINLINE_REF } : {}), ...(sharedWith.length > 0 ? { sharedWith } : {}) },
	};
}

/** Gate 4b: the one cwd sweep, resolved on first need. The returned row is
 *  set when the checkout cannot be shown unused, and names why. */
async function unusedCheck(entry: CheckoutEntry, ctx: ReapContext): Promise<ReaperRow | null> {
	const probe = await ctx.cwds();
	if (probe.problem !== null) return { ...baseRow(entry, ctx.checkedAt), gate: "no-cwd-evidence", detail: `cwd evidence unavailable: not removing (${probe.problem})` };
	const busy = processInside(probe.cwds, entry.path);
	if (!busy) return null;
	return { ...baseRow(entry, ctx.checkedAt), gate: "in-use", unsaved: { pid: busy.pid, processCwd: busy.cwd } };
}

/** R2: a tree that stays (`stays` is its row) loses its own `target/` when every
 *  gate has held, the caller has found the tree idle `TARGET_IDLE_HOURS`, and it is unused.
 *  The removal is 091's `removeWorktreeTarget`; any other outcome returns `stays`
 *  unchanged. */
async function dropIdleTarget(
	entry: CheckoutEntry,
	ctx: ReapContext,
	target: string | null,
	stays: ReaperRow,
): Promise<ReaperRow> {
	if (target === null) return stays;
	if (await unusedCheck(entry, ctx)) return stays;
	if (ctx.dryRun) return { ...stays, gate: "dry-run", detail: "every gate holds: dry run, target/ not dropped" };
	let bytes: number | null = null;
	try {
		bytes = await dirSizeBytes(target, ctx.run);
	} catch {
		/* the drop does not depend on the size; the row says it was not measured */
	}
	const failures: string[] = [];
	if (!removeWorktreeTarget(entry.path, (detail) => failures.push(detail))) {
		ctx.report.problems.push(...failures);
		return { ...stays, detail: [stays.detail, ...failures].filter(Boolean).join("; ") || undefined };
	}
	return { ...stays, targetDropped: { bytes } };
}

/** The ref a worktree's work must be on to count as merged: the remote's default
 *  branch, as last fetched. `origin/HEAD` names it without a second spawn to
 *  resolve the branch. */
export const MAINLINE_REF = "origin/HEAD";

/** A worktree's HEAD against the remote mainline, from one `git cherry origin/HEAD HEAD`
 *  (at most one per tree, see gateAndReap). `equal` holds the commits marked `-`: main
 *  has the same patch id. `lacking` counts the `+` commits. `ok` is false when git
 *  cannot answer, which adds a problems row, and for a clone, which has several heads
 *  and is never checked: its candidates stay unpushed. */
interface Mainline {
	ok: boolean;
	equal: ReadonlySet<string>;
	lacking: number;
}

async function mainlineOf(entry: CheckoutEntry, ctx: ReapContext): Promise<Mainline> {
	if (entry.kind !== "worktree") return { ok: false, equal: new Set(), lacking: 0 };
	const result = await ctx.git(entry.path, ["cherry", MAINLINE_REF, "HEAD"]);
	const equal = new Set<string>();
	let lacking = 0;
	let problem: string | null = result.ok ? null : result.err;
	if (result.ok) {
		for (const line of result.out.split("\n")) {
			if (line.length === 0) continue;
			const mark = /^([-+]) ([0-9a-f]+)$/.exec(line);
			if (mark === null) {
				problem = `unexpected git cherry line: ${line}`;
				break;
			}
			if (mark[1] === "-") equal.add(mark[2]!);
			else lacking++;
		}
	}
	if (problem !== null) {
		ctx.report.problems.push(`${entry.path}: not checked against ${MAINLINE_REF}: ${problem}`);
		return { ok: false, equal: new Set(), lacking: 0 };
	}
	return { ok: true, equal, lacking };
}

/** The candidates main does not hold under their own id or another. */
function unpushedAfter(candidates: readonly Candidate[], mainline: Mainline): Candidate[] {
	return candidates.filter((c) => !mainline.equal.has(c.sha));
}

/** The unpushed facts a row reports: the count, and the branches that hold the commits. */
function withUnpushed(unsaved: UnsavedFacts, left: readonly Candidate[], status: StatusResult): UnsavedFacts {
	const branches = [...new Set(left.map((c) => (c.name === "HEAD" ? (status.branch ?? "HEAD") : c.name.replace(/^refs\/heads\//, ""))))]
		.filter((name) => name !== "")
		.sort();
	return { ...unsaved, unpushedCommits: left.length, ...(branches.length > 0 ? { unpushedBranches: branches } : {}) };
}

/**
 * R13's removal, shared by the wt reaper and the notes pass: a plain recursive delete. With
 * no repository left there is nothing to run `git worktree remove` in.
 */
export function removeOrphanTree(dir: string): void {
	fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * R13 — an orphaned worktree: `.git` is a file, and the gitdir it names does
 * not exist because the repository that owned the checkout was deleted.
 *
 * This is the one removal that is not `removeWorktreeTree`, and it is the only
 * one that can be: there is no repository to run `git worktree remove` in, no
 * object store for a branch to live in, and no git gate to evaluate. The owner
 * ruled it (2026-11-09, WO-2026-092 R13) — the directory goes, and the report
 * says plainly that nothing was preserved because nothing could be. A gitdir
 * that *does* exist means the tree is never treated this way, even when git
 * then fails inside it.
 */
async function removeOrphaned(
	entry: CheckoutEntry,
	ctx: ReapContext,
	keep: (gate: KeepGate, extra?: Partial<ReaperRow>) => ReaperRow,
): Promise<ReaperRow> {
	const sized = measureTree(entry.path, TREE_WALK_CAP);
	const built: ReaperRow = { ...baseRow(entry, ctx.checkedAt), bytes: sized.bytes };
	if (sized.truncated) built.bytesLowerBound = true;
	if (sized.newestMtimeMs > 0) built.ageDays = (ctx.now - sized.newestMtimeMs) / MS_PER_DAY;
	// Unused is still checked: a tree a process is working in is not debris.
	const busy = await unusedCheck(entry, ctx);
	if (busy) return { ...built, gate: busy.gate, unsaved: busy.unsaved, detail: busy.detail };
	const detail = `orphaned worktree: gitdir ${entry.gitDir} does not exist, so no repository could remove it and nothing in it can be preserved`;
	if (ctx.dryRun) return { ...built, gate: "dry-run", detail: `${detail} — dry run, nothing removed` };
	try {
		removeOrphanTree(entry.path);
	} catch (e) {
		return { ...built, gate: "git-error", detail: `${detail}; rm -rf failed: ${e instanceof Error ? e.message : String(e)}` };
	}
	return { ...built, state: "removed", gate: null, removed: { orphaned: { gitdir: entry.gitDir ?? "" } }, detail };
}

// ── Gate 1: `git status`, parsed once for four gates ───────────────────────

interface StatusResult {
	ok: boolean;
	detail?: string;
	branch: string | null;
	upstream: string | null;
	/** Commits on HEAD not on `upstream`; null when there is no usable upstream. */
	ahead: number | null;
	dirtyFiles: number;
	ignoredPaths: string[];
}

/** Porcelain v1 with `--branch` and `--ignored=matching`: a `##` header, one
 *  `!! ` line per ignored path, one line per changed path. */
export function parseStatus(result: { ok: boolean; out: string; err: string; timedOut: boolean }): StatusResult {
	if (!result.ok) {
		const empty: StatusResult = { ok: false, branch: null, upstream: null, ahead: null, dirtyFiles: 0, ignoredPaths: [] };
		return { ...empty, detail: `git status failed${result.timedOut ? " (timed out)" : ""}: ${result.err}` };
	}
	let branch: string | null = null;
	let upstream: string | null = null;
	let ahead: number | null = null;
	let dirtyFiles = 0;
	const ignoredPaths: string[] = [];
	for (const line of result.out.split("\n")) {
		if (line.length === 0) continue;
		if (line.startsWith("## ")) {
			const header = line.slice(3).trim();
			const unborn = /^(?:No commits yet on|Initial commit on) (.+)$/.exec(header);
			if (unborn) {
				branch = unborn[1].trim();
				continue;
			}
			if (/^HEAD \(no branch\)/.test(header)) continue;
			const bracketAt = header.indexOf(" [");
			const names = (bracketAt === -1 ? header : header.slice(0, bracketAt)).split("...");
			branch = names[0].trim() || null;
			upstream = names[1] ? names[1].trim() : null;
			if (upstream === null) continue;
			const bracket = bracketAt === -1 ? null : header.slice(bracketAt + 2).replace(/\]$/, "");
			if (bracket !== null && /\bgone\b/.test(bracket)) {
				upstream = null; // the tracking ref is gone: no evidence of anything
				continue;
			}
			const aheadMatch = bracket === null ? null : /\bahead (\d+)/.exec(bracket);
			// A bracket is only printed when the branch has diverged, so no
			// bracket with a live upstream means in sync.
			ahead = aheadMatch ? Number.parseInt(aheadMatch[1], 10) : 0;
			continue;
		}
		if (line.startsWith("!! ")) {
			ignoredPaths.push(line.slice(3));
			continue;
		}
		dirtyFiles++;
	}
	return { ok: true, branch, upstream, ahead, dirtyFiles, ignoredPaths };
}

// ── Gate 1b: the stash entries this checkout would lose ────────────────────

/** A stash lives in the shared repository (`refs/stash` and its reflog), so
 *  removing a linked worktree loses none of them; what it can lose is an entry
 *  made on this worktree's branch, which the reflog names (`WIP on <branch>:`).
 *  A clone carries the whole repository with it, so every entry counts. An entry
 *  whose branch cannot be read counts too — an unknown owner is not a "no". */
function stashesFor(entry: CheckoutEntry, branch: string | null): { lost: number; detail?: string } {
	if (!entry.gitDir) return { lost: 0 };
	const commonDir = commonDirOf(entry.gitDir);
	let reflog = "";
	try {
		reflog = fs.readFileSync(path.join(commonDir, "logs", "refs", "stash"), "utf8");
	} catch {
		/* no stash was ever taken here */
	}
	const branches = reflog
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => /(?:WIP on|On) ([^:]+): /.exec(line)?.[1] ?? null);
	const refExists = fs.existsSync(path.join(commonDir, "refs", "stash"));
	if (branches.length === 0 && refExists) return { lost: 1, detail: "refs/stash present with no readable reflog" };
	if (entry.kind === "clone") {
		return branches.length > 0 ? { lost: branches.length, detail: `${branches.length} stash entries in the clone` } : { lost: 0 };
	}
	const mine = branches.filter((name) => name === branch).length;
	return mine > 0 ? { lost: mine, detail: `${mine} stash entries on branch ${branch ?? "(detached)"}` } : { lost: 0 };
}

/** The repository a worktree's gitdir belongs to. A linked worktree's gitdir
 *  records it in `commondir` (`../..`); the main worktree *is* the common dir. */
function commonDirOf(gitDir: string): string {
	let link: string;
	try {
		link = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
	} catch {
		return gitDir;
	}
	if (link.length === 0) return gitDir;
	return path.resolve(gitDir, link);
}

// ── Gate 2: nothing only local ─────────────────────────────────────────────

/** Commits the checkout holds that no remote ref holds, with the branches that
 *  carry them.
 *
 *  A worktree dies alone, so its own branch is the spec (HEAD). A clone takes
 *  every local ref with it, so all of them are: `--branches` for R4's shape (a
 *  merged branch beside another one that exists only locally), `HEAD` because
 *  `--branches` starts from `refs/heads/*` and a clone left on a detached HEAD
 *  has no branch naming its commit, and `--tags` because a local tag can be a
 *  commit's only ref. `%S` names the ref that reached each commit, so the count
 *  and the refs come out of one spawn. */
/** One commit only local, by reachability: `sha` and the ref that reached it (`%S`). */
interface Candidate {
	sha: string;
	name: string;
}

async function unpushedCandidates(
	entry: CheckoutEntry,
	ctx: ReapContext,
	status: StatusResult,
): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; detail: string }> {
	// A worktree in sync with its upstream has nothing only local: `ahead 0`
	// means every commit on HEAD is reachable from that remote ref.
	if (entry.kind === "worktree" && status.upstream !== null && status.ahead === 0) return { ok: true, candidates: [] };
	const spec = entry.kind === "clone" ? ["--branches", "HEAD", "--tags"] : ["HEAD"];
	const result = await ctx.git(entry.path, [
		"-c",
		"color.ui=false",
		"-c",
		"log.showSignature=false",
		"log",
		"--source",
		...spec,
		"--not",
		"--remotes",
		"--pretty=format:%H%x09%S",
	]);
	if (!result.ok) return { ok: false, detail: `git log --not --remotes failed: ${result.err}` };
	const candidates = result.out
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => {
			const [sha, source] = line.split("\t");
			return { sha: sha ?? "", name: source?.trim() ?? "" };
		});
	return { ok: true, candidates };
}

// ── Gate 3: the bytes git ignores ──────────────────────────────────────────

async function ignoredBytesOf(entry: CheckoutEntry, ctx: ReapContext, ignored: readonly string[]): Promise<number | null> {
	if (ignored.length === 0) return 0;
	const result = await ctx.run("du", ["-csk", ...ignored], { cwd: entry.path });
	if (result.exitCode !== 0) {
		ctx.report.problems.push(`${entry.path}: ignored bytes not measured: ${result.stderr.trim() || `du exit ${result.exitCode}`}`);
		return null;
	}
	const total = result.stdout
		.split("\n")
		.map((line) => line.trim().split(/\s+/))
		.find((parts) => parts[1] === "total");
	const kb = Number.parseInt(total?.[0] ?? "", 10);
	return Number.isFinite(kb) ? kb * 1024 : null;
}

// ── Gate 5, second half: the tree's own mtimes ─────────────────────────────

/** Which timestamp a tree walk reads, and whether it enters `.git`. */
export interface TreeClock {
	time: "mtimeMs" | "ctimeMs";
	skipGit: boolean;
}

/** Work files: mtime, git's own storage left out. */
export const MTIME_SKIP_GIT: TreeClock = { time: "mtimeMs", skipGit: true };
/** A checkout's idle test: ctime, `.git` counted. A `cp -p` copy keeps old mtimes but gets a fresh ctime. */
export const CTIME_WITH_GIT: TreeClock = { time: "ctimeMs", skipGit: false };

/** The newest time (per `clock`) in the tree at or after `cutoff`, or null when every file
 *  (outside the ignored paths, and outside `.git` when `clock` skips it) is older. Ignored paths
 *  are left out on purpose: build output is not work, and gate 3 already names
 *  the bytes it costs. Stops at the first hit — the caller only asks whether the
 *  tree is fresh. */
export function treeNewestWithin(
	root: string,
	cutoff: number,
	ignored: readonly string[] = [],
	clock: TreeClock = MTIME_SKIP_GIT,
): number | null {
	const skip = new Set<string>();
	for (const p of ignored) skip.add(p.replace(/\/$/, ""));
	const stack: Array<{ dir: string; rel: string }> = [{ dir: root, rel: "" }];
	while (stack.length > 0) {
		const { dir, rel } = stack.pop()!;
		let ents: fs.Dirent[];
		try {
			ents = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const ent of ents) {
			const childRel = rel.length === 0 ? ent.name : `${rel}/${ent.name}`;
			if ((clock.skipGit && ent.name === ".git") || skip.has(childRel) || (rel.length === 0 && skip.has(ent.name))) continue;
			const full = path.join(dir, ent.name);
			let st: fs.Stats;
			try {
				st = fs.lstatSync(full);
			} catch {
				continue;
			}
			if (st[clock.time] >= cutoff) return st[clock.time];
			if (st.isDirectory()) stack.push({ dir: full, rel: childRel });
		}
	}
	return null;
}

function measureTree(dir: string, cap: number): { bytes: number; truncated: boolean; newestMtimeMs: number } {
	let bytes = 0;
	let seen = 0;
	let newestMtimeMs = 0;
	const walk = (d: string): boolean => {
		let ents: fs.Dirent[];
		try {
			ents = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return true;
		}
		for (const ent of ents) {
			if (seen >= cap) return false;
			const full = path.join(d, ent.name);
			let st: fs.Stats;
			try {
				st = fs.lstatSync(full);
			} catch {
				continue;
			}
			seen++;
			if (st.mtimeMs > newestMtimeMs) newestMtimeMs = st.mtimeMs;
			if (st.isDirectory()) {
				if (!walk(full)) return false;
			} else {
				bytes += st.blocks * 512;
			}
		}
		return true;
	};
	const complete = walk(dir);
	return { bytes, truncated: !complete, newestMtimeMs };
}

// ── R12: a `.d` that names two checkouts ───────────────────────────────────

/** The shared cargo dirs a checkout's build output could sit in: the namespace
 *  rule 091 attributes by, plus the directory names a seat-made tree is known by
 *  (`~/.cache/cargo-target/<tree>` is what a seat sets when it spawns one).
 *  Only dirs that exist come back. */
function sharedDirsFor(entry: CheckoutEntry, home: string): string[] {
	const dirs: string[] = [];
	const namespaced = repoNameFromWorktreePath(entry.path, subagentWorktreeBase(home));
	if (namespaced) dirs.push(cargoTargetDirFor(namespaced, home));
	const root = cargoTargetRoot(home);
	for (const name of [path.basename(entry.path), entry.parentCwd ? path.basename(entry.parentCwd) : ""]) {
		if (name.length === 0) continue;
		const candidate = path.join(root, name);
		if (!dirs.includes(candidate)) dirs.push(candidate);
	}
	return dirs.filter((dir) => fs.existsSync(dir));
}

/** R12: `.d` files this checkout's removal will take that also name another
 *  checkout still on disk. Dep-info is keyed by crate unit, so one `.d` can name
 *  two worktrees and the artifacts under its stem are one copy: the other tree
 *  rebuilds the unit, and its own later removal degrades to the coarse route.
 *  The row says so, so the rebuild is explained rather than discovered. */
function sharedWithLive(entry: CheckoutEntry, ctx: ReapContext): Array<{ depInfo: string; checkouts: string[] }> {
	const live = ctx.entries
		.filter((other) => other.path !== entry.path && other.kind !== "scratch" && other.kind !== "other")
		.map((other) => other.path);
	const found: Array<{ depInfo: string; checkouts: string[] }> = [];
	for (const dir of sharedDirsFor(entry, ctx.home)) found.push(...sharedDepInfoFiles(dir, entry.path, live));
	return found;
}

// ── The removal ────────────────────────────────────────────────────────────

interface RemovalOutcome {
	ok: boolean;
	gate?: KeepGate;
	detail?: string;
	facts?: RemovedFacts;
}

async function removeCheckout(
	entry: CheckoutEntry,
	ctx: ReapContext,
	status: StatusResult,
	sharedWith: Array<{ depInfo: string; checkouts: string[] }>,
): Promise<RemovalOutcome> {
	if (entry.kind === "clone") {
		try {
			fs.rmSync(entry.path, { recursive: true, force: true });
		} catch (e) {
			return { ok: false, gate: "git-error", detail: `rm -rf failed: ${e instanceof Error ? e.message : String(e)}` };
		}
		const facts: RemovedFacts = { branchDeleted: status.branch };
		if (sharedWith.length > 0) facts.sharedWith = sharedWith;
		const pruned = await pruneSharedShare(entry, ctx);
		if (pruned) facts.cargo = pruned;
		return { ok: true, facts };
	}

	const head = await ctx.git(entry.path, ["rev-parse", "HEAD"]);
	if (!head.ok) return { ok: false, gate: "git-error", detail: `git rev-parse HEAD failed: ${head.err}` };
	const headSha = head.out.trim();

	// 091 deletes the branch when its final commit equals the commit it started
	// from — its test for "nothing unsaved on it". The reaper has proved the
	// same thing more strongly (gate 2: every commit on the branch is on a remote
	// ref), so both facts it compares are the branch's own HEAD.
	const removal = await ctx.removeWorktree(
		// This pass's world has one home: `wtRoots(home)` and `cargoTargetRoot(home)`
		// both derive from it, so the tree's base and its cargo share agree.
		{ run: ctx.run, base: subagentWorktreeBase(ctx.home), cargoHome: ctx.home },
		{
			worktreePath: entry.path,
			isolationBranch: status.branch,
			parentHeadCommit: headSha,
			parentCwd: entry.parentCwd ?? entry.path,
		},
		{ force: false, finalCommit: headSha, relockReason: `wt reaper: ${entry.path} (removal failed)` },
	);
	if (!removal.ok) {
		return {
			ok: false,
			gate: removal.stage === "unlock" ? "locked" : "git-error",
			detail: `removal failed (${removal.stage ?? "?"}): ${removal.detail ?? "no detail"}`,
		};
	}
	const facts: RemovedFacts = { branchDeleted: status.branch };
	if (removal.buildOutput) {
		facts.buildOutputReport = removal.buildOutput;
		const line = describeBuildOutput(removal.buildOutput);
		if (line) facts.buildOutput = line;
	}
	if (sharedWith.length > 0) facts.sharedWith = sharedWith;
	// 091 attributes by the subagent namespace, so a seat-made tree's share of
	// `~/.cache/cargo-target/<tree>` is left where it was; this pass drops it.
	if (!removal.buildOutput?.cargo) {
		const pruned = await pruneSharedShare(entry, ctx);
		if (pruned) {
			facts.cargo = pruned;
			const line = `${pruned.filesDeleted} files + ${pruned.dirsDeleted} dirs from ${pruned.depInfoMatched}/${pruned.depInfoScanned} .d (exact)`;
			facts.buildOutput = facts.buildOutput ? `${facts.buildOutput}; ${line}` : line;
		}
	}
	return { ok: true, facts };
}

/** 091's route 1 for a tree its namespace rule does not attribute, one shared dir
 *  at a time. Route 2 is deliberately not run here: the bound (M3) owns the
 *  coarse pass, and running it per removal would rebuild other trees' crates
 *  inside a session-start pass. */
async function pruneSharedShare(entry: CheckoutEntry, ctx: ReapContext): Promise<CargoPruneResult | null> {
	for (const dir of sharedDirsFor(entry, ctx.home)) {
		const pruned = await pruneCargoArtifactsFor(dir, entry.path, { run: ctx.run });
		if (pruned.depInfoMatched > 0) return pruned;
	}
	return null;
}
