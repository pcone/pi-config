/**
 * Build output under `~/Developer/notes`: a cargo target dir that has been idle for
 * `TARGET_IDLE_HOURS` and has no process inside it is removed. Text notes and the
 * folders that hold them are never removed. Rules: `docs/design/checkout-reaper.md`
 * § Notes build output (owner 2026-12-07, `work-orders/WO-disk-cruft.md` § D4).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { type CommandRunner, dirSizeBytes, spawnRunner } from "./build-output-reaper.ts";
import { reaperHome, type NotesBuildOutputDrop, TARGET_IDLE_HOURS, treeNewestWithin } from "./checkout-reaper.ts";
import { type CwdProbe, processCwdProbe, processInside } from "./cwd-probe.ts";

/** The first line of a cargo cache tag (cachedir.org). */
const CACHEDIR_SIGNATURE = "Signature: 8a477f597d28d172789f06886806bc55";
const TAG_FILE = "CACHEDIR.TAG";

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

/**
 * The outermost cargo target dirs under `root`, sorted. The walk never follows a
 * symlink (`Dirent.isDirectory` is false for one), skips `.git`, and does not enter
 * a tagged dir, so a nested tag inside a target is not a second target. `root` and
 * the topic folders one level down (`notes/<topic>`) are never a target.
 */
export function findCargoTargetDirs(root: string): string[] {
	const found: string[] = [];
	const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
	while (stack.length > 0) {
		const { dir, depth } = stack.pop()!;
		let ents: fs.Dirent[];
		try {
			ents = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		const tagged = ents.some((ent) => ent.name === TAG_FILE && ent.isFile());
		if (depth >= 2 && tagged && isCargoTag(path.join(dir, TAG_FILE))) {
			found.push(dir);
			continue;
		}
		for (const ent of ents) {
			if (ent.isDirectory() && ent.name !== ".git") stack.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
		}
	}
	return found.sort();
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

/**
 * Remove each cargo target dir under notes that is idle `TARGET_IDLE_HOURS` and has
 * no process cwd inside it. Never throws: a failed removal is a problem, and the dir
 * stays.
 */
export async function dropIdleNotesBuildOutput(opts: NotesBuildOutputOptions = {}): Promise<NotesBuildOutputResult> {
	const home = opts.home ?? reaperHome();
	const run = opts.run ?? spawnRunner;
	const cutoff = (opts.now ?? Date.now()) - TARGET_IDLE_HOURS * 3_600_000;
	const result: NotesBuildOutputResult = { dropped: [], problems: [] };
	let probe: CwdProbe | null = null;
	for (const dir of findCargoTargetDirs(notesRoot(home))) {
		if (treeNewestWithin(dir, cutoff) !== null) continue;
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
		try {
			fs.rmSync(dir, { recursive: true, force: true });
		} catch (e) {
			result.problems.push(`${dir} not removed: ${e instanceof Error ? e.message : String(e)}`);
			continue;
		}
		result.dropped.push({ path: dir, bytes });
	}
	return result;
}
