/**
 * Dirs under `~/Developer/notes` that the pass removes when idle and unused: a cargo
 * target dir (idle `TARGET_IDLE_HOURS`, newest mtime) and a git checkout (idle
 * `CHECKOUT_IDLE_HOURS`, newest ctime with `.git` counted). Text notes and the topic
 * folders that hold them are never removed. Rules: `docs/design/checkout-reaper.md`
 * § Notes build output (owner 2026-12-07, `work-orders/WO-disk-cruft.md` § D4; owner
 * 2026-12-15, the checkout kind).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { type CommandRunner, dirSizeBytes, spawnRunner } from "./build-output-reaper.ts";
import {
	CHECKOUT_IDLE_HOURS,
	CTIME_WITH_GIT,
	MTIME_SKIP_GIT,
	type NotesBuildOutputDrop,
	reaperHome,
	removeOrphanTree,
	TARGET_IDLE_HOURS,
	treeNewestWithin,
	type TreeClock,
	worktreeGitDir,
} from "./checkout-reaper.ts";
import { type CwdProbe, processCwdProbe, processInside } from "./cwd-probe.ts";

/** The first line of a cargo cache tag (cachedir.org). */
const CACHEDIR_SIGNATURE = "Signature: 8a477f597d28d172789f06886806bc55";
const TAG_FILE = "CACHEDIR.TAG";
const GIT_ENTRY = ".git";
const HOUR_MS = 3_600_000;

/** `~/Developer/notes` under `home`. */
export function notesRoot(home: string = reaperHome()): string {
	return path.join(home, "Developer", "notes");
}

/** The tag's first line is the signature and the tag names cargo. */
function isCargoTag(file: string): boolean {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch {
		return false;
	}
	return text.split("\n", 1)[0] === CACHEDIR_SIGNATURE && /cargo/i.test(text);
}

export type NotesTargetKind = NotesBuildOutputDrop["kind"];

export interface NotesTarget {
	dir: string;
	kind: NotesTargetKind;
}

/** What makes `dir` a target, or null. A checkout wins over a cargo tag: removing a checkout
 *  removes its source too, so it is judged by its own rule. */
function targetKind(dir: string, ents: fs.Dirent[]): NotesTargetKind | null {
	if (ents.some((ent) => ent.name === GIT_ENTRY && (ent.isDirectory() || ent.isFile()))) return "checkout";
	const tagged = ents.some((ent) => ent.name === TAG_FILE && ent.isFile());
	return tagged && isCargoTag(path.join(dir, TAG_FILE)) ? "cargo" : null;
}

/**
 * The cargo target dirs and git checkouts under `root`, sorted by path. The walk never follows
 * a symlink, skips `.git`, and does not enter a cargo target, so a tag nested in one is not a
 * second target. A checkout is a target, and the walk goes on inside it, so a cargo target in
 * a checkout is its own target; a checkout nested in a checkout is not a target. `root` and the
 * topic folders one level down (`notes/<topic>`) are never a target.
 */
export function findNotesTargets(root: string): NotesTarget[] {
	const found: NotesTarget[] = [];
	const stack: Array<{ dir: string; depth: number; inCheckout: boolean }> = [{ dir: root, depth: 0, inCheckout: false }];
	while (stack.length > 0) {
		const { dir, depth, inCheckout } = stack.pop()!;
		let ents: fs.Dirent[];
		try {
			ents = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		const kind = depth >= 2 ? targetKind(dir, ents) : null;
		if (kind === "cargo") {
			found.push({ dir, kind });
			continue;
		}
		const insideNext = inCheckout || kind === "checkout";
		if (kind === "checkout" && !inCheckout) found.push({ dir, kind });
		for (const ent of ents) {
			if (ent.isDirectory() && ent.name !== GIT_ENTRY) {
				stack.push({ dir: path.join(dir, ent.name), depth: depth + 1, inCheckout: insideNext });
			}
		}
	}
	return found.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

/** The outermost cargo target dirs under `root`, sorted: a cargo target nested in another is
 *  not listed. */
export function findCargoTargetDirs(root: string): string[] {
	return findNotesTargets(root)
		.filter((t) => t.kind === "cargo")
		.map((t) => t.dir);
}

export interface NotesBuildOutputOptions {
	/** The home whose `Developer/notes` is walked; defaults to the reaper's home. */
	home?: string;
	now?: number;
	run?: CommandRunner;
	/** Test seam for the process sweep; defaults to {@link processCwdProbe}. */
	listCwds?: () => Promise<CwdProbe>;
}

export interface NotesBuildOutputResult {
	dropped: NotesBuildOutputDrop[];
	/** Failures and unanswerable gates. A dir whose gate could not be answered is kept. */
	problems: string[];
}

/** Each kind's idle gate: how long its tree must be untouched, and which clock says so. */
const IDLE_GATE: Record<NotesTargetKind, { hours: number; clock: TreeClock }> = {
	cargo: { hours: TARGET_IDLE_HOURS, clock: MTIME_SKIP_GIT },
	checkout: { hours: CHECKOUT_IDLE_HOURS, clock: CTIME_WITH_GIT },
};

/**
 * Remove each target under notes that is idle for its kind's gate and has no process cwd
 * inside it. Never throws: a failed removal is a problem, and the dir stays.
 */
export async function dropIdleNotesBuildOutput(opts: NotesBuildOutputOptions = {}): Promise<NotesBuildOutputResult> {
	const home = opts.home ?? reaperHome();
	const run = opts.run ?? spawnRunner;
	const now = opts.now ?? Date.now();
	const result: NotesBuildOutputResult = { dropped: [], problems: [] };
	let probe: CwdProbe | null = null;
	/** Checkouts removed so far. Sorted order puts a checkout before the targets inside it, so
	 *  an idle checkout's cargo targets are gone with it and get no row of their own. */
	const removedCheckouts: string[] = [];
	for (const { dir, kind } of findNotesTargets(notesRoot(home))) {
		if (removedCheckouts.some((c) => dir.startsWith(c + path.sep))) continue;
		const gate = IDLE_GATE[kind];
		if (treeNewestWithin(dir, now - gate.hours * HOUR_MS, [], gate.clock) !== null) continue;
		if (probe === null) {
			probe = opts.listCwds ? await opts.listCwds() : await processCwdProbe(run, home);
			if (probe.problem !== null) result.problems.push(probe.problem);
			if (probe.note !== undefined) result.problems.push(probe.note);
		}
		if (probe.problem !== null) continue;
		if (processInside(probe.cwds, dir) !== null) continue;
		let bytes: number | null = null;
		try {
			bytes = await dirSizeBytes(dir, run);
		} catch {
			/* the removal does not depend on the size; the row says it was not measured */
		}
		const failure = await removeTarget(dir, kind, run);
		if (failure !== null) {
			result.problems.push(failure);
			continue;
		}
		result.dropped.push({ path: dir, kind, bytes });
		if (kind === "checkout") removedCheckouts.push(dir);
	}
	return result;
}

/** Remove one target. Returns the problem to report, or null when it is gone. */
async function removeTarget(dir: string, kind: NotesTargetKind, run: CommandRunner): Promise<string | null> {
	try {
		if (kind === "cargo" || fs.lstatSync(path.join(dir, GIT_ENTRY)).isDirectory()) {
			fs.rmSync(dir, { recursive: true, force: true });
			return null;
		}
		// R13: a gitdir that is gone leaves no repository to remove the worktree from.
		if (worktreeGitDir(dir)?.orphaned) {
			removeOrphanTree(dir);
			return null;
		}
		// A worktree: its main repo removes it, so the main repo's worktree list stays clean.
		const common = await run("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir });
		if (common.exitCode !== 0) return `${dir} not removed: git rev-parse failed: ${common.stderr.trim() || `exit ${common.exitCode}`}`;
		const removed = await run("git", ["--git-dir", common.stdout.trim(), "worktree", "remove", "--force", dir], { cwd: dir });
		if (removed.exitCode !== 0) return `${dir} not removed: git worktree remove failed: ${removed.stderr.trim() || `exit ${removed.exitCode}`}`;
		return null;
	} catch (e) {
		return `${dir} not removed: ${e instanceof Error ? e.message : String(e)}`;
	}
}
