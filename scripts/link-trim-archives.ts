#!/usr/bin/env bun
/**
 * Add the trim link to archives written before session-trim recorded it
 * (docs/design/extensions.md § session-trim).
 *
 *   link-trim-archives.ts                 dry run: print what would be added
 *   link-trim-archives.ts --write         add one line to each archive the dry run lists
 *   link-trim-archives.ts --undo          take the added lines out again
 *   link-trim-archives.ts --root <dir>    default ~/.pi/agent/sessions
 *
 * Do not run two at once: one can cut off the other's line while that one
 * reports success.
 */
import { createHash } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	fsyncSync,
	ftruncateSync,
	openSync,
	readFileSync,
	readdirSync,
	statSync,
	writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import { TRIM_LINK, TRIM_MARKER, trimLink } from "../extensions/session-trim.ts";

export interface Identity {
	dev: number;
	ino: number;
	size: number;
	mtimeMs: number;
}

/** The file operations the script's guards are about, injected so a test can move them under it. */
export interface Io {
	list(dir: string): string[];
	read(path: string): { bytes: Buffer; identity: Identity };
	/** `undefined` when the file is gone. */
	stat(path: string): Identity | undefined;
	write(fd: number, bytes: Buffer): number;
	truncate(fd: number, size: number): void;
}

const identityFrom = ({ dev, ino, size, mtimeMs }: Identity): Identity => ({ dev, ino, size, mtimeMs });
const same = (a: Identity, b: Identity): boolean =>
	a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const disk: Io = {
	list: (dir) => readdirSync(dir),
	read(path) {
		const fd = openSync(path, "r");
		try {
			// Before the read: a change during it then fails the check before the write.
			const identity = identityFrom(fstatSync(fd));
			return { bytes: readFileSync(fd), identity };
		} finally {
			closeSync(fd);
		}
	},
	stat(path) {
		const found = statSync(path, { throwIfNoEntry: false });
		return found && identityFrom(found);
	},
	write: (fd, bytes) => writeSync(fd, bytes),
	truncate: (fd, size) => ftruncateSync(fd, size),
};

/** What the script keeps of a line: no message text. */
interface Line {
	id: string;
	parentId: string | null;
	kind: string;
	time: string;
	marker?: { name: string; entries: number; length: number };
}

export interface File {
	path: string;
	/** As read, for the read-back after an append. */
	bytes: Buffer;
	/** What the file must still be when the script writes. */
	identity: Identity;
	entries: Line[];
	length: number;
	link?: { child: string; parent: string | null };
}

export interface Verdict {
	path: string;
	refused?: string;
	/** Why an accepted line was not added. */
	failed?: string;
	child?: Line;
	parent?: Line;
	/** The number of the later archive that shows the link, when one does. */
	confirmedBy?: number;
}

export interface SessionPlan {
	session: string;
	branches: number;
	lost: number;
	/** Entries whose parent no file holds. */
	orphans: number;
	archives: File[];
	verdicts: Verdict[];
}

const LINKED = "it has its link already";
const STOPPED = "not written: writing stopped after a file could not be cut back";

const KINDS: Record<string, string> = {
	user: "your message",
	assistant: "reply",
	toolResult: "tool result",
	system: "system message",
	model_change: "model change",
	thinking_level_change: "thinking level change",
	session_info: "session name",
	compaction: "compaction summary",
	custom_message: "extension message",
	branch_summary: "branch summary",
	label: "label",
	[`custom ${TRIM_MARKER}`]: "note that a trim ran",
};
/** The kinds a trim carries across its cut under a new parent. */
const CARRIED = new Set(["model_change", "thinking_level_change", "session_info", "system"]);
const said = (kind: string): string =>
	KINDS[kind] ?? (kind.startsWith("custom ") ? `extension note (${kind.slice(7)})` : kind);

function load(io: Io, path: string): File {
	const { bytes, identity } = io.read(path);
	const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
	const entries: Line[] = [];
	let length = 0;
	let link: File["link"];
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		const raw = JSON.parse(line);
		if (raw.type === "session") continue;
		if (typeof raw.id !== "string") throw new Error("a line has no id");
		if (raw.type === "custom" && raw.customType === TRIM_LINK) {
			link = { child: raw.data.child, parent: raw.data.parent };
			continue;
		}
		length += line.length + 1;
		const kind =
			raw.type === "message"
				? String(raw.message?.role)
				: raw.type === "custom"
					? `custom ${raw.customType}`
					: raw.type;
		const marker =
			raw.type === "custom" && raw.customType === TRIM_MARKER
				? {
						name: basename(String(raw.data?.archiveFile)),
						entries: raw.data?.droppedEntries,
						length: raw.data?.droppedBytes,
					}
				: undefined;
		entries.push({ id: raw.id, parentId: raw.parentId, kind, time: raw.timestamp, ...(marker && { marker }) });
	}
	return { path, bytes, identity, entries, length, link };
}

const numberOf = (path: string): number => Number(path.slice(path.lastIndexOf(".history") + ".history".length));

const archivesOf = (io: Io, session: string): string[] => {
	const dir = join(session, "..");
	const prefix = `${basename(session)}.history`;
	return io
		.list(dir)
		.filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
		.sort((a, b) => numberOf(a) - numberOf(b))
		.map((name) => join(dir, name));
};

/**
 * Parents that two entries name, plus starts after the first, over each id's
 * first statement, with the links in `earlier` standing for cut children. At
 * zero every entry is on one chain.
 */
function branchesIn(files: readonly File[], earlier: ReadonlyMap<string, string>): number {
	const parents = new Map<string, string | null>();
	for (const file of files) {
		for (const entry of file.entries) {
			if (!parents.has(entry.id)) parents.set(entry.id, earlier.get(entry.id) ?? entry.parentId);
		}
	}
	const children = new Map<string, number>();
	let roots = 0;
	for (const parent of parents.values()) {
		if (parent === null) roots++;
		else children.set(parent, (children.get(parent) ?? 0) + 1);
	}
	return [...children.values()].filter((n) => n > 1).length + Math.max(0, roots - 1);
}

export function planSession(io: Io, session: string): SessionPlan {
	const paths = archivesOf(io, session);
	const refuseAll = (why: string): SessionPlan => ({
		session,
		branches: 0,
		lost: 0,
		orphans: 0,
		archives: [],
		verdicts: paths.map((path) => ({ path, refused: why })),
	});

	let files: File[];
	let live: File;
	try {
		files = paths.map((path) => load(io, path));
		live = load(io, session);
	} catch (error) {
		const kind = error instanceof Error ? error.constructor.name : "error";
		return refuseAll(`a file of this session cannot be read (${kind}); run again`);
	}
	if (archivesOf(io, session).join("\n") !== paths.join("\n")) {
		return refuseAll("an archive appeared or went while the session was read; run again");
	}

	const all = [...files, live];
	const markers = new Map<string, Line>();
	for (const file of all) for (const entry of file.entries) if (entry.marker) markers.set(entry.id, entry);
	const matched = files.map((file) =>
		[...markers.values()].filter(
			({ marker }) =>
				marker!.name === basename(file.path) &&
				marker!.entries === file.entries.length &&
				marker!.length === file.length,
		),
	);
	const lost = [...markers.values()]
		.filter((marker) => !matched.some((each) => each.includes(marker)))
		.map((marker) => marker.time);

	const every = new Set(all.flatMap((file) => file.entries.map((entry) => entry.id)));
	const orphans = new Set(
		all.flatMap((file) =>
			file.entries.filter((entry) => entry.parentId !== null && !every.has(entry.parentId)).map((entry) => entry.id),
		),
	);

	const held = new Set<string>();
	const links = new Map<string, string>();
	const verdicts: Verdict[] = files.map((file, i) => {
		for (const entry of file.entries) held.add(entry.id);
		const parent = file.entries[file.entries.length - 1];
		let child: Line | undefined;
		for (const later of all.slice(i + 1)) {
			if ((child = later.entries.find((entry) => !held.has(entry.id)))) break;
		}
		// The link stands for the later archives' branch count even where this one is refused or linked already.
		const earlier = new Map(links);
		if (file.link) {
			if (file.link.parent !== null) links.set(file.link.child, file.link.parent);
		} else if (child && parent) links.set(child.id, parent.id);

		const refuse = (why: string): Verdict => ({ path: file.path, refused: why });
		if (file.link) return refuse(LINKED);
		if (file.bytes[file.bytes.length - 1] !== 0x0a) return refuse("it does not end in a newline");
		if (matched[i]!.length !== 1) {
			return refuse(
				matched[i]!.length === 0
					? "no trim marker matches it: the trim did not finish, or the file is not whole"
					: "more than one trim marker matches it",
			);
		}
		const time = matched[i]![0]!.time;
		const before = matched.slice(0, i).flat().map((marker) => marker.time).sort().at(-1);
		if (before !== undefined && time <= before) return refuse("its trim is not later than the one before it");
		const next = matched.slice(i + 1).flat().map((marker) => marker.time).sort()[0];
		// The old writer takes the first free number, so after a deletion it names a newer trim below an older one.
		if (next !== undefined && next <= time) return refuse("its trim is later than a higher-numbered one");
		if (lost.some((gone) => gone > time && (next === undefined || gone < next))) {
			return refuse("an archive of the next trim is missing, so the next entry cannot be told");
		}
		if (!child || !parent) return refuse("no entry follows it in a later file");

		let confirmedBy: number | undefined;
		for (let j = i + 1; j < files.length; j++) {
			const later = files[j]!.entries;
			const repeats = file.entries.every((entry, at) => later[at]?.id === entry.id);
			const after = later[file.entries.length];
			if (repeats && after?.id === child.id && after.parentId === parent.id) {
				confirmedBy = numberOf(files[j]!.path);
				break;
			}
		}
		const carried = new Set(
			files
				.slice(0, i + 1)
				.flatMap((each) => each.entries)
				.filter((entry) => CARRIED.has(entry.kind))
				.map((entry) => entry.id),
		);
		for (const later of all.slice(i + 1)) {
			for (const copy of later.entries) {
				if (copy.id === child.id && copy.parentId !== null && copy.parentId !== parent.id && !carried.has(copy.parentId)) {
					return refuse("a later copy of the next entry names another parent");
				}
			}
		}
		if (confirmedBy === undefined && branchesIn(files.slice(0, i + 1), earlier) > 0) {
			return refuse("the link would be a guess and the history before it branches or starts twice");
		}
		return { path: file.path, child, parent, confirmedBy };
	});
	return {
		session,
		branches: branchesIn(files, links),
		lost: lost.length,
		orphans: orphans.size,
		archives: files,
		verdicts,
	};
}

interface Failure {
	why: string;
	/** A file may hold part of a line: nothing more may be written. */
	stop: boolean;
}

/** Append one link. The file keeps its inode, mode and bytes; a failed append is cut off again. */
function append(io: Io, verdict: Verdict, archives: readonly File[]): Failure | undefined {
	const file = archives.find((each) => each.path === verdict.path)!;
	const record = trimLink(
		verdict.child!.id,
		verdict.parent!.id,
		verdict.parent!.id,
		verdict.parent!.time,
		"backfill",
		verdict.confirmedBy !== undefined,
	);
	const line = Buffer.from(`${JSON.stringify(record)}\n`);
	// Every archive: a trim that finished during the read changes a newer one and with it this link.
	for (const other of archives) {
		const now = io.stat(other.path);
		if (!now || !same(now, other.identity)) {
			return { why: "an archive of this session changed after it was read; nothing written", stop: false };
		}
	}
	let fd: number;
	try {
		// Never O_CREAT: an archive that has gone must stay gone.
		fd = openSync(file.path, constants.O_WRONLY | constants.O_APPEND);
	} catch (error) {
		return { why: `${reason(error)}; nothing written`, stop: false };
	}
	try {
		if (!same(identityFrom(fstatSync(fd)), file.identity)) {
			return { why: "it changed after it was read; nothing written", stop: false };
		}
		try {
			if (io.write(fd, line) !== line.length) throw new Error("short write");
			fsyncSync(fd);
			const after = io.read(file.path).bytes;
			const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
			if (
				after.length !== file.bytes.length + line.length ||
				hash(after.subarray(0, file.bytes.length)) !== hash(file.bytes) ||
				!after.subarray(file.bytes.length).equals(line)
			) {
				throw new Error("the file does not read back as written");
			}
		} catch (error) {
			try {
				io.truncate(fd, file.identity.size);
			} catch (second) {
				return {
					why: `${reason(error)}; ${file.path} could NOT be cut back to ${file.identity.size} bytes (${reason(second)})`,
					stop: true,
				};
			}
			file.identity = identityFrom(fstatSync(fd));
			return { why: `${reason(error)}; cut back to the original`, stop: false };
		}
		// The script's own write is not a change for the session's next archive.
		file.identity = identityFrom(fstatSync(fd));
	} finally {
		closeSync(fd);
	}
	return undefined;
}

/** Add one session's links. Returns true once nothing more may be written, in this session or any other. */
export function writeLinks(io: Io, plan: SessionPlan, stopped = false): boolean {
	for (const verdict of plan.verdicts) {
		if (verdict.refused) continue;
		const failure = stopped ? { why: STOPPED, stop: true } : append(io, verdict, plan.archives);
		if (!failure) continue;
		verdict.failed = failure.why;
		stopped = failure.stop;
	}
	return stopped;
}

/** Take a backfilled link out of `path`. A record session-trim wrote is left. */
export function undoLink(io: Io, path: string): "removed" | "none" | Failure {
	const { bytes, identity } = io.read(path);
	if (bytes[bytes.length - 1] !== 0x0a) return "none";
	const start = bytes.lastIndexOf(0x0a, bytes.length - 2) + 1;
	let last: { customType?: string; data?: { source?: string } } | null;
	try {
		last = JSON.parse(bytes.subarray(start).toString("utf8"));
	} catch {
		return "none";
	}
	if (last?.customType !== TRIM_LINK || last.data?.source !== "backfill") return "none";
	const fd = openSync(path, "r+");
	try {
		if (!same(identityFrom(fstatSync(fd)), identity)) {
			return { why: `${path} changed after it was read; left as it is`, stop: false };
		}
		try {
			io.truncate(fd, start);
			fsyncSync(fd);
		} catch (error) {
			return { why: `${path} could NOT be cut back to ${start} bytes (${reason(error)})`, stop: true };
		}
	} finally {
		closeSync(fd);
	}
	return "removed";
}

export function sessionsUnder(root: string): string[] {
	const found = new Set<string>();
	for (const name of readdirSync(root, { recursive: true }) as string[]) {
		const match = /^(.*\.jsonl)\.history\d+$/.exec(name);
		if (match) found.add(join(root, match[1]!));
	}
	return [...found].sort();
}

function apart(a: string, b: string): string {
	const seconds = Math.round((Date.parse(b) - Date.parse(a)) / 1000);
	if (seconds < 60) return `${seconds}s apart`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m apart`;
	return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m apart`;
}

/** Local date and time, for the owner to place a cut. */
function when(iso: string): string {
	const at = new Date(iso);
	const two = (n: number) => String(n).padStart(2, "0");
	return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

const accepted = (v: Verdict): boolean => !v.refused && !v.failed;
const worthALook = (v: Verdict): boolean => accepted(v) && v.confirmedBy === undefined && v.child!.kind !== "assistant";
const sides = (v: Verdict): string =>
	`before: ${said(v.parent!.kind)}, after: ${said(v.child!.kind)}, ${apart(v.parent!.time, v.child!.time)}`;

export function report(plans: readonly SessionPlan[], root: string, wrote: boolean): string {
	const verdicts = plans.flatMap((plan) => plan.verdicts);
	const linked = verdicts.filter((v) => v.refused === LINKED).length;
	const refused = verdicts.filter((v) => v.refused).length - linked;
	const failed = verdicts.filter((v) => v.failed).length;
	const added = verdicts.filter(accepted);
	const confirmed = added.filter((v) => v.confirmedBy !== undefined).length;
	const inferred = added.length - confirmed;
	const look = added.filter(worthALook).length;
	const incomplete = plans.filter((plan) => plan.lost > 0 || plan.orphans > 0).length;
	const name = (path: string) => relative(root, path);
	const out = [
		wrote ? "Trim archive links: written." : "Trim archive links: dry run. Nothing was written.",
		"",
		"Summary",
		`  Archives found: ${verdicts.length}, in ${plans.length} sessions.`,
		wrote ? `  Added one line to: ${added.length}.` : `  To get one line added: ${added.length}.`,
		`    Confirmed: ${confirmed}. A later archive shows the link.`,
		`    Inferred: ${inferred} of ${added.length}. Nothing shows the link; the script takes the archive's last entry.`,
		`      Followed by a reply, so very likely right: ${inferred - look}.`,
		`      Worth a look: ${look}.`,
		...(wrote ? [`  Writes that failed: ${failed}.`] : []),
		`  Refused and left as they are: ${refused}. Their sessions stay marked incomplete.`,
		`  Already linked: ${linked}.`,
		`  Sessions that stay incomplete because an archive or an earlier entry is missing: ${incomplete}.`,
		"  If an inferred link is wrong, replies you rewound away from stay in that conversation's memory, as they do today.",
		"  Where the history before the cut branches or starts twice, the script does not guess: it refuses the archive.",
		...(wrote
			? []
			: [`  If you agree, run with \`--write\`: ${added.length} lines are added, nothing else changes. \`--undo\` takes them out again.`]),
	];
	if (look > 0) {
		out.push(
			"",
			"Worth a look (inferred, and not followed by a reply; local time)",
			"  If you had rewound just before the cut, the replies you rewound away from stay in memory.",
		);
		for (const v of added.filter(worthALook)) {
			out.push(`  ${name(v.path)}`, `    cut at ${when(v.parent!.time)}; ${sides(v)}`);
		}
	}
	out.push("", "All archives, by session");
	for (const plan of plans) {
		out.push(
			`  ${name(plan.session)}`,
			`    places the history branches: ${plan.branches}, trims whose archive is missing: ${plan.lost}, entries that follow one in no file: ${plan.orphans}`,
		);
		for (const v of plan.verdicts) {
			const short = `history${numberOf(v.path)}`;
			if (v.refused) out.push(`    ${short}  ${v.refused === LINKED ? "already linked" : `refused: ${v.refused}`}`);
			else if (v.failed) out.push(`    ${short}  write failed: ${v.failed}`);
			else {
				const how = v.confirmedBy === undefined ? "inferred" : `confirmed by history${v.confirmedBy}`;
				out.push(`    ${short}  ${how}; ${sides(v)}; child=${v.child!.id} parent=${v.parent!.id}`);
			}
		}
	}
	return out.join("\n");
}

/** The command. Returns the exit status. */
export function main(argv: readonly string[], io: Io, print: (text: string) => void): number {
	const args = [...argv];
	const at = args.indexOf("--root");
	const root = at >= 0 ? args.splice(at, 2)[1] : join(homedir(), ".pi/agent/sessions");
	const mode = args[0];
	if (args.length > 1 || (mode !== undefined && mode !== "--write" && mode !== "--undo") || root === undefined) {
		print("usage: link-trim-archives.ts [--write | --undo] [--root <sessions dir>]");
		return 2;
	}

	if (mode === "--undo") {
		let removed = 0;
		const failures: string[] = [];
		undoing: for (const session of sessionsUnder(root)) {
			for (const path of archivesOf(io, session)) {
				const outcome = undoLink(io, path);
				if (outcome === "removed") removed++;
				else if (outcome !== "none") {
					failures.push(outcome.why);
					if (outcome.stop) break undoing;
				}
			}
		}
		print(`Removed the added line from ${removed} archives. Modification times are not restored.`);
		for (const why of failures) print(`NOT removed: ${why}`);
		return failures.length > 0 ? 1 : 0;
	}

	const plans: SessionPlan[] = [];
	let stopped = false;
	// One session's bytes in memory at a time.
	for (const session of sessionsUnder(root)) {
		const plan = planSession(io, session);
		if (mode === "--write") stopped = writeLinks(io, plan, stopped);
		plan.archives = [];
		plans.push(plan);
	}
	print(report(plans, root, mode === "--write"));
	return plans.some((plan) => plan.verdicts.some((v) => v.failed)) ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2), disk, console.log));
