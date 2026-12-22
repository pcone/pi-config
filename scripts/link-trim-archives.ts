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
	readSync,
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
	/** The file from its start, a piece at a time. A piece is good until the next is asked for. */
	chunks(path: string): Iterable<Buffer>;
	/** `undefined` when the file is gone. */
	stat(path: string): Identity | undefined;
	write(fd: number, bytes: Buffer): number;
	truncate(fd: number, size: number): void;
	sync(fd: number): void;
}

const identityFrom = ({ dev, ino, size, mtimeMs }: Identity): Identity => ({ dev, ino, size, mtimeMs });
const same = (a: Identity, b: Identity): boolean =>
	a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** Why a file could not be read, for the person who reads the output. */
function plain(error: unknown): string {
	if (error instanceof SyntaxError) return "a line in it is damaged or half written";
	const code = (error as NodeJS.ErrnoException).code;
	if (code === "ENOENT") return "it is not there";
	if (code === "EACCES" || code === "EPERM") return "no permission";
	if (code === "ERR_ENCODING_INVALID_ENCODED_DATA") return "it is not valid text";
	return reason(error);
}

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
	*chunks(path) {
		const fd = openSync(path, "r");
		try {
			const piece = Buffer.allocUnsafe(1 << 16);
			for (let size; (size = readSync(fd, piece, 0, piece.length, null)) > 0; ) yield piece.subarray(0, size);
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
	sync: (fd) => fsyncSync(fd),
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
	link?: { child: string; parent: string | null; source: string };
}

export interface Verdict {
	path: string;
	refused?: string;
	/** Why an accepted line was not added. */
	failed?: string;
	/** The later file that shows another parent than the line this script added earlier. */
	disprovedBy?: string;
	child?: Line;
	parent?: Line;
	/** The number of the later archive that shows the link, when one does. */
	confirmedBy?: number;
	/** An inferred link past a lost parent: if it is wrong, real turns are left out with it. */
	mayLose?: boolean;
}

export interface SessionPlan {
	session: string;
	/** Why the session could not be looked at. */
	unread?: string;
	/** Absent when the session was not read whole. */
	found?: { branches: number; orphans: number; gap: boolean };
	/** Trims whose archive is missing. */
	lost: number;
	archives: File[];
	verdicts: Verdict[];
}

const LINKED = "it has its link already";
const STOPPED = "not written: writing stopped after a file could not be cut back";
/** As a marker's line spells it; a quoted one inside a message is escaped. */
const NOTE = `"customType":"${TRIM_MARKER}"`;
/** How an added line starts, to know a torn one. */
const LINK_START = `{"type":"custom","customType":"${TRIM_LINK}"`;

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
			link = { child: raw.data.child, parent: raw.data.parent, source: raw.data.source };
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
 * Each id's first stated parent, file by file, with `links` standing for the
 * children a cut re-rooted.
 */
function statedParents(
	files: readonly File[],
	links: ReadonlyMap<string, string | null>,
): Map<string, string | null> {
	const parents = new Map<string, string | null>();
	for (const file of files) {
		for (const entry of file.entries) {
			if (!parents.has(entry.id)) parents.set(entry.id, links.has(entry.id) ? links.get(entry.id)! : entry.parentId);
		}
	}
	return parents;
}

/** Parents that two entries name, plus starts after the first. */
function branchesIn(parents: ReadonlyMap<string, string | null>): number {
	const children = new Map<string, number>();
	let roots = 0;
	for (const parent of parents.values()) {
		if (parent === null) roots++;
		else children.set(parent, (children.get(parent) ?? 0) + 1);
	}
	return [...children.values()].filter((n) => n > 1).length + Math.max(0, roots - 1);
}

/** The chain from `leaf`: how many entries it holds, and whether it reaches an id that no file holds. */
function chainFrom(parents: ReadonlyMap<string, string | null>, leaf: string | undefined): { held: number; gap: boolean } {
	const seen = new Set<string>();
	for (let id = leaf ?? null; id !== null && !seen.has(id); id = parents.get(id)!) {
		if (!parents.has(id)) return { held: seen.size, gap: true };
		seen.add(id);
	}
	return { held: seen.size, gap: false };
}

/** What the files after archive `i` say about the parent `child` had at its cut. */
function laterSay(
	files: readonly File[],
	live: File,
	i: number,
	child: string,
	parent: string | null,
): { confirmedBy?: number; disprovedBy?: string } {
	const cut = files[i]!.entries;
	const carried = new Set(
		files
			.slice(0, i + 1)
			.flatMap((each) => each.entries)
			.filter((entry) => CARRIED.has(entry.kind))
			.map((entry) => entry.id),
	);
	let confirmedBy: number | undefined;
	for (const later of [...files.slice(i + 1), live]) {
		const repeats = later !== live && cut.every((entry, at) => later.entries[at]?.id === entry.id);
		const name = later === live ? "the session file" : `history${numberOf(later.path)}`;
		for (const [at, copy] of later.entries.entries()) {
			if (copy.id !== child) continue;
			// An archive that repeats this one whole holds the entry as it was; any other copy may be one a trim re-rooted.
			if (repeats && at === cut.length) {
				if (copy.parentId !== parent) return { disprovedBy: name };
				confirmedBy ??= numberOf(later.path);
			} else if (copy.parentId !== null && copy.parentId !== parent && !carried.has(copy.parentId)) {
				return { disprovedBy: name };
			}
		}
	}
	return { confirmedBy };
}

const unreadable = (what: string, error: unknown): string =>
	`${what} cannot be read (${plain(error)}); run again, and if it repeats the file is damaged or missing`;

export function planSession(io: Io, session: string): SessionPlan {
	const blank = { session, lost: 0, archives: [], verdicts: [] };
	const unlisted = (error: unknown): SessionPlan => ({
		...blank,
		unread: `its folder cannot be listed (${plain(error)})`,
	});
	let paths: string[];
	try {
		paths = archivesOf(io, session);
	} catch (error) {
		return unlisted(error);
	}
	const refuseAll = (why: string): SessionPlan =>
		paths.length === 0
			? { ...blank, unread: why }
			: { ...blank, verdicts: paths.map((path) => ({ path, refused: why })) };

	let files: File[];
	let live: File;
	let reading = session;
	try {
		files = paths.map((path) => load(io, (reading = path)));
		live = load(io, (reading = session));
	} catch (error) {
		return refuseAll(unreadable(basename(reading), error));
	}
	try {
		if (archivesOf(io, session).join("\n") !== paths.join("\n")) {
			return refuseAll("an archive appeared or went while the session was read; run again");
		}
	} catch (error) {
		return unlisted(error);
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
	const dangles = (parent: string | null) => parent !== null && !every.has(parent);
	const orphans = new Set(
		all.flatMap((file) => file.entries.filter((entry) => dangles(entry.parentId)).map((entry) => entry.id)),
	);

	const held = new Set<string>();
	const links = new Map<string, string | null>();
	const verdicts: Verdict[] = files.map((file, i) => {
		for (const entry of file.entries) held.add(entry.id);
		const parent = file.entries[file.entries.length - 1];
		let child: Line | undefined;
		for (const later of all.slice(i + 1)) {
			if ((child = later.entries.find((entry) => !held.has(entry.id)))) break;
		}
		// session-trim's own record is the truth; only a line this script adds, or added, can be wrong.
		const link = file.link ?? (child && parent && { child: child.id, parent: parent.id, source: "backfill" });
		const said = link && link.source === "backfill" ? laterSay(files, live, i, link.child, link.parent) : {};
		// The link stands for the later archives' history even where this one is refused, unless a later
		// file disproves it: overriding the true parent would hide the branch the guess check looks for.
		const earlier = new Map(links);
		if (link && !said.disprovedBy) links.set(link.child, link.parent);

		const refuse = (why: string): Verdict => ({ path: file.path, refused: why });
		if (file.link) return { ...refuse(LINKED), disprovedBy: said.disprovedBy };
		if (file.bytes[file.bytes.length - 1] !== 0x0a) return refuse("it does not end in a newline");
		if (matched[i]!.length !== 1) {
			return refuse(
				matched[i]!.length === 0
					? "no note of a trim matches it: the trim did not finish, or the file is not whole"
					: "more than one note of a trim matches it",
			);
		}
		const time = matched[i]![0]!.time;
		const before = matched.slice(0, i).flat().map((marker) => marker.time).sort().at(-1);
		if (before !== undefined && time <= before) return refuse("its trim is not later than the one before it");
		const next = matched.slice(i + 1).flat().map((marker) => marker.time).sort()[0];
		// The old writer takes the first free number, so after a deletion it names a newer trim below an older one.
		if (next !== undefined && next <= time) return refuse("its trim is later than a higher-numbered one");
		if (lost.some((gone) => gone > time && (next === undefined || gone < next))) {
			return refuse("the next trim's archive is missing or does not match its note, so the next entry cannot be told");
		}
		if (!child || !parent) return refuse("no entry follows it in a later file");

		const { confirmedBy, disprovedBy } = said;
		let mayLose = false;
		if (disprovedBy) return refuse(`${disprovedBy} shows another parent for the next entry`);
		if (confirmedBy === undefined) {
			const joined = statedParents(files.slice(0, i + 1), earlier);
			if (branchesIn(joined) > 0) {
				return refuse("the link would be a guess and the history before it branches or starts twice");
			}
			// With one chain, what is left over hangs off a lost parent, and the next entry may have followed it.
			// A chain that itself ends at a lost parent is accepted: the reader stops there and flags the session.
			const chain = chainFrom(joined, parent.id);
			const over = chain.held < joined.size;
			if (over && !chain.gap) {
				return refuse("the link would be a guess that leaves entries out, because an earlier one is missing from every file");
			}
			mayLose = over;
		}
		return { path: file.path, child, parent, confirmedBy, mayLose };
	});
	const parents = statedParents(all, links);
	return {
		session,
		found: { branches: branchesIn(parents), orphans: orphans.size, gap: chainFrom(parents, live.entries.at(-1)?.id).gap },
		lost: lost.length,
		archives: files,
		verdicts,
	};
}

interface Failure {
	why: string;
	/** A file may hold part of a line, or the disk is failing: nothing more may be written. */
	stop: boolean;
}

/** Cut `path` back to `size` bytes and put that on disk. `undefined` when both worked. */
function cutBack(io: Io, fd: number, path: string, size: number): { cut: boolean; why: string } | undefined {
	try {
		io.truncate(fd, size);
	} catch (error) {
		return { cut: false, why: `${path} could NOT be cut back to ${size} bytes (${reason(error)})` };
	}
	try {
		io.sync(fd);
	} catch (error) {
		return { cut: true, why: `${path} was cut back, but the disk did not confirm it (${reason(error)})` };
	}
	return undefined;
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
	const nothing = (why: string): Failure => ({ why: `${why}; nothing written`, stop: false });
	let fd: number;
	try {
		// Every archive: a trim that finished during the read changes a newer one and with it this link.
		for (const other of archives) {
			const now = io.stat(other.path);
			if (!now || !same(now, other.identity)) return nothing("an archive of this session changed after it was read");
		}
		// Never O_CREAT: an archive that has gone must stay gone.
		fd = openSync(file.path, constants.O_WRONLY | constants.O_APPEND);
	} catch (error) {
		return nothing(reason(error));
	}
	try {
		if (!same(identityFrom(fstatSync(fd)), file.identity)) return nothing("it changed after it was read");
		try {
			if (io.write(fd, line) !== line.length) throw new Error("short write");
			io.sync(fd);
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
			const trouble = cutBack(io, fd, file.path, file.identity.size);
			if (trouble) return { why: `${reason(error)}; ${trouble.why}`, stop: true };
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
export function undoLink(io: Io, path: string): "removed" | "none" | (Failure & { removed?: boolean }) {
	const left = (why: string): Failure => ({ why: `${why}; left as it is`, stop: false });
	let read: ReturnType<Io["read"]>;
	try {
		read = io.read(path);
	} catch (error) {
		return left(`${path} cannot be read (${plain(error)})`);
	}
	const { bytes, identity } = read;
	const ended = bytes[bytes.length - 1] === 0x0a;
	const start = bytes.lastIndexOf(0x0a, ended ? bytes.length - 2 : bytes.length - 1) + 1;
	const tail = bytes.subarray(start).toString("utf8");
	if (!ended) {
		// An append the power cut off. A person repairs it: the script removes whole lines only.
		const torn = tail !== "" && (tail.startsWith(LINK_START) || LINK_START.startsWith(tail));
		return torn ? left(`${path} ends in a half-written added line`) : "none";
	}
	let last: { customType?: string; data?: { source?: string } } | null;
	try {
		last = JSON.parse(tail);
	} catch {
		return "none";
	}
	if (last?.customType !== TRIM_LINK || last.data?.source !== "backfill") return "none";
	let fd: number;
	try {
		fd = openSync(path, "r+");
	} catch (error) {
		return left(`${path} cannot be opened for writing (${plain(error)})`);
	}
	try {
		if (!same(identityFrom(fstatSync(fd)), identity)) return left(`${path} changed after it was read`);
		const trouble = cutBack(io, fd, path, start);
		if (trouble) return { why: trouble.why, stop: true, removed: trouble.cut };
	} finally {
		closeSync(fd);
	}
	return "removed";
}

export interface Found {
	/** Session files with archives beside them, and those without. */
	archived: string[];
	bare: string[];
	/** Folders whose sessions could not be found. */
	unlisted: { folder: string; why: string }[];
}

export function sessionsUnder(root: string): Found {
	const archived = new Set<string>();
	const sessions: string[] = [];
	const unlisted: Found["unlisted"] = [];
	const folders = [root];
	// One folder at a time: a recursive listing ends at the first one it may not read.
	for (const folder of folders) {
		try {
			for (const name of readdirSync(folder)) {
				const path = join(folder, name);
				const match = /^(.*\.jsonl)\.history\d+$/.exec(path);
				if (match) archived.add(match[1]!);
				else if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) folders.push(path);
				else if (name.endsWith(".jsonl")) sessions.push(path);
			}
		} catch (error) {
			unlisted.push({ folder, why: plain(error) });
		}
	}
	const bare = sessions.filter((each) => !archived.has(each)).sort();
	return { archived: [...archived].sort(), bare, unlisted };
}

/** Whether `lines`, whole lines of a session file, hold a trim's note. */
function holdsNote(lines: Buffer): boolean {
	for (let at = lines.indexOf(NOTE), end = 0; at >= 0; at = lines.indexOf(NOTE, end)) {
		const start = lines.lastIndexOf(0x0a, at) + 1;
		end = lines.indexOf(0x0a, at);
		if (end < 0) end = lines.length;
		const raw = JSON.parse(lines.toString("utf8", start, end));
		if (raw.type === "custom" && raw.customType === TRIM_MARKER) return true;
	}
	return false;
}

/** Whether `path` says a trim ran. Reads as far as the first note and parses only lines that spell one. */
function saysTrim(io: Io, path: string): boolean {
	let begun: Buffer[] = [];
	for (const piece of io.chunks(path)) {
		const end = piece.lastIndexOf(0x0a) + 1;
		if (end > 0) {
			if (holdsNote(Buffer.concat([...begun, piece.subarray(0, end)]))) return true;
			begun = [];
		}
		if (end < piece.length) begun.push(Buffer.from(piece.subarray(end)));
	}
	return holdsNote(Buffer.concat(begun));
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

const many = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
const accepted = (v: Verdict): boolean => !v.refused && !v.failed;
const worthALook = (v: Verdict): boolean =>
	accepted(v) && v.confirmedBy === undefined && (v.child!.kind !== "assistant" || v.mayLose === true);
const sides = (v: Verdict): string =>
	`before: ${said(v.parent!.kind)}, after: ${said(v.child!.kind)}, ${apart(v.parent!.time, v.child!.time)}`;
/** A trim's archive is gone, or the chain meets a parent no file holds: nothing the script writes mends either. */
const beyondWriting = (plan: SessionPlan): boolean => plan.lost > 0 || plan.found?.gap === true;
/** An archive left without a line. */
const leftUnlinked = (plan: SessionPlan): boolean =>
	plan.verdicts.some((v) => v.failed !== undefined || (v.refused !== undefined && v.refused !== LINKED));
const verdictsOf = (plans: readonly SessionPlan[]): Verdict[] => plans.flatMap((plan) => plan.verdicts);

/** The counts, which `--write` also prints before it writes. */
function summary(plans: readonly SessionPlan[], unlisted: Found["unlisted"], wrote: boolean): string[] {
	const looked = plans.filter((plan) => !plan.unread);
	const unread = plans.length - looked.length;
	const archived = looked.filter((plan) => plan.verdicts.length > 0);
	const gone = looked.length - archived.length;
	const verdicts = verdictsOf(archived);
	const linked = verdicts.filter((v) => v.refused === LINKED).length;
	const wrong = verdicts.filter((v) => v.disprovedBy).length;
	const refused = verdicts.filter((v) => v.refused).length - linked;
	const failed = verdicts.filter((v) => v.failed).length;
	const added = verdicts.filter(accepted);
	const confirmed = added.filter((v) => v.confirmedBy !== undefined).length;
	const inferred = added.length - confirmed;
	const look = added.filter(worthALook).length;
	const risky = added.filter((v) => v.mayLose).length;
	const beyond = looked.filter(beyondWriting).length;
	const unlinked = looked.filter((plan) => !beyondWriting(plan) && leftUnlinked(plan)).length;
	return [
		"Summary",
		`  Archives found: ${verdicts.length}, in ${many(archived.length, "session")}.`,
		wrote ? `  Added one line to: ${added.length}.` : `  To get one line added: ${added.length}.`,
		`    Confirmed: ${confirmed}. A later archive shows the link.`,
		`    Inferred: ${inferred} of ${added.length}. Nothing shows the link; the script takes the archive's last entry.`,
		`      Followed by a reply, so very likely right: ${inferred - look}.`,
		`      Worth a look: ${look}.`,
		...(risky > 0 ? [`        Of these, a wrong one could also leave real messages out of memory: ${risky}.`] : []),
		...(wrote ? [`  Writes that failed: ${failed}.`] : []),
		`  Refused and left as they are: ${refused}.`,
		`  Already linked: ${linked}.`,
		...(wrong > 0
			? [`  Of those, a later file shows the added line is wrong: ${wrong}. \`--undo\` takes out every added line; a later \`--write\` does not put these back.`]
			: []),
		...(gone > 0
			? [`  Sessions that say a trim ran and have no archive (deleted, or copied from a trimmed session): ${gone}.`]
			: []),
		...(unread > 0 ? [`  Sessions that could not be looked at: ${unread}.`] : []),
		...(unlisted.length > 0
			? [`  Folders that could not be listed, so their sessions were not looked at: ${unlisted.length}.`]
			: []),
		`  Trimmed sessions that already ${wrote ? "lacked" : "lack"} part of their history${wrote ? "" : " today"}, which no write can mend: ${beyond} of ${looked.length}. The write ${wrote ? "lost" : "loses"} nothing.`,
		"    (A trim's archive is missing or does not match its note, or an earlier entry is missing from every file.)",
		...(unlinked > 0
			? [`  Others where an archive was refused${wrote ? " or its write failed" : ""}, so its history stays unlinked: ${unlinked}.`]
			: []),
		"  If an inferred link is wrong, replies you rewound away from stay in that conversation's memory, as they do today.",
		"  The script does not guess where the history before the cut branches or starts twice, or where an earlier entry is missing from every file and the guess would leave entries out: it refuses the archive.",
	];
}

export function report(
	plans: readonly SessionPlan[],
	unlisted: Found["unlisted"],
	root: string,
	wrote: boolean,
): string {
	const name = (path: string) => relative(root, path) || path;
	const out = [
		wrote ? "Trim archive links: write run." : "Trim archive links: dry run. Nothing was written.",
		"",
		...summary(plans, unlisted, wrote),
	];
	const added = verdictsOf(plans).filter(accepted);
	if (!wrote) {
		const one = added.length === 1;
		out.push(
			added.length === 0
				? "  There is nothing to add."
				: `  If you agree, run with \`--write\`: ${one ? "1 line is" : `${added.length} lines are`} added and no existing byte changes (the files' modification times do). \`--undo\` takes ${one ? "it" : "them"} out again.`,
		);
	}
	const doubtful = added.filter(worthALook);
	if (doubtful.length > 0) {
		out.push("", "Worth a look (inferred, and not followed by a reply or able to leave out real messages; local time)");
		const list = (means: string, links: readonly Verdict[]) => {
			if (links.length === 0) return;
			out.push(`  ${means}`);
			for (const v of links) {
				out.push(`    ${name(v.path)}`, `      last entry before the cut at ${when(v.parent!.time)}; ${sides(v)}`);
			}
		};
		list(
			"If you had rewound just before the cut, the replies you rewound away from stay in memory:",
			doubtful.filter((v) => !v.mayLose),
		);
		list(
			"An earlier entry is missing from every file here. If the link is wrong, replies you rewound away from stay in memory and real messages from before the cut can be left out of it:",
			doubtful.filter((v) => v.mayLose),
		);
	}
	const archived = plans.filter((plan) => plan.verdicts.length > 0);
	if (archived.length > 0) out.push("", "All archives, by session");
	for (const plan of archived) {
		out.push(`  ${name(plan.session)}`);
		if (plan.found) {
			out.push(
				`    places where the history branches or starts again: ${plan.found.branches}, trims whose archive is missing or does not match: ${plan.lost}, entries that follow one missing from every file: ${plan.found.orphans}`,
			);
		}
		for (const v of plan.verdicts) {
			const file = `history${numberOf(v.path)}`;
			if (v.disprovedBy) out.push(`    ${file}  already linked, but ${v.disprovedBy} shows another parent for the next entry`);
			else if (v.refused) out.push(`    ${file}  ${v.refused === LINKED ? "already linked" : `refused: ${v.refused}`}`);
			else if (v.failed) out.push(`    ${file}  write failed: ${v.failed}`);
			else {
				const how = v.confirmedBy === undefined ? "inferred" : `confirmed by history${v.confirmedBy}`;
				const risk = v.mayLose ? ", and a wrong link could leave real messages out" : "";
				out.push(`    ${file}  ${how}${risk}; ${sides(v)}; links ${v.child!.id} to ${v.parent!.id}`);
			}
		}
	}
	const unread = plans.filter((plan) => plan.unread);
	if (unread.length > 0 || unlisted.length > 0) {
		out.push("", "Could not be looked at");
		for (const plan of unread) out.push(`  ${name(plan.session)}: ${plan.unread}`);
		for (const { folder, why } of unlisted) out.push(`  ${name(folder)}: the folder cannot be listed (${why})`);
	}
	return out.join("\n");
}

/** `--undo`: every added line under `root`, going on past a file that resists. */
function undoAll(root: string, io: Io, print: (text: string) => void): number {
	let removed = 0;
	const problems: string[] = [];
	const found = sessionsUnder(root);
	for (const { folder, why } of found.unlisted) problems.push(`${folder} cannot be listed (${why}); left as it is`);
	undoing: for (const session of found.archived) {
		let paths: string[];
		try {
			paths = archivesOf(io, session);
		} catch (error) {
			problems.push(`the folder of ${session} cannot be listed (${plain(error)}); left as it is`);
			continue;
		}
		for (const path of paths) {
			const outcome = undoLink(io, path);
			if (outcome === "removed") removed++;
			else if (outcome !== "none") {
				if (outcome.removed) removed++;
				problems.push(outcome.why);
				if (outcome.stop) break undoing;
			}
		}
	}
	print(`Removed the added line from ${many(removed, "archive")}. Modification times are not restored.`);
	for (const why of problems) print(`Problem: ${why}`);
	return problems.length > 0 ? 1 : 0;
}

/** Plan each trimmed session, and hand it to `act` while its bytes are in memory, one session at a time. */
function survey(io: Io, found: Found, act: (plan: SessionPlan) => void): SessionPlan[] {
	const plans: SessionPlan[] = [];
	const take = (session: string) => {
		const plan = planSession(io, session);
		act(plan);
		plan.archives = [];
		plans.push(plan);
	};
	for (const session of found.archived) take(session);
	// A trimmed session whose archives have all gone has no file beside it to find it by.
	for (const session of found.bare) {
		let trimmed: boolean;
		try {
			trimmed = saysTrim(io, session);
		} catch (error) {
			plans.push({ session, unread: unreadable("it", error), lost: 0, archives: [], verdicts: [] });
			continue;
		}
		// Its first archive may have appeared since the listing, so it gets what any session gets.
		if (trimmed) take(session);
	}
	return plans;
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
	if (mode === "--undo") return undoAll(root, io, print);

	const found = sessionsUnder(root);
	if (mode === "--write") {
		// The counts it is about to act on, to hold against the ones the person approved.
		const planned = summary(survey(io, found, () => {}), found.unlisted, false);
		print(["Trim archive links: about to write. A dry run now counts:", "", ...planned, ""].join("\n"));
	}
	let stopped = false;
	const plans = survey(io, found, (plan) => {
		if (mode === "--write") stopped = writeLinks(io, plan, stopped);
	});
	print(report(plans, found.unlisted, root, mode === "--write"));
	return found.unlisted.length > 0 || plans.some((plan) => plan.unread || plan.verdicts.some((v) => v.failed)) ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2), disk, console.log));
