/**
 * apply_patch: one edit tool in Codex's patch format, for the Jerry trial
 * (work-orders/WO-astra-tooling.md, stage 2). Opt-in: load with `pi -e <path>`.
 *
 * Format and context matching are ported from openai/codex
 * codex-rs/apply-patch at commit ad154261c00d36014c6224c2ccedfca0832681e0:
 * src/parser.rs and src/streaming_parser.rs (format, lenient heredoc
 * boundaries), src/file_update.rs (compute_replacements, which keeps the
 * file's own context lines), src/seek_sequence.rs (four match passes).
 * Not ported: the Environment ID preamble. A CRLF file stays CRLF; a file mixing CRLF and LF is refused.
 *
 * Path resolution follows pi's edit tool. resolveToCwd (pi
 * dist/core/tools/path-utils.js:42) is not exported from the package index,
 * so its steps are reproduced from dist/utils/paths.js:100-128 (normalizePath,
 * resolvePath). No path is refused for lying outside the cwd (owner 2026-12-17).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";

const BEGIN = "*** Begin Patch";
const END = "*** End Patch";
const ADD = "*** Add File: ";
const DELETE = "*** Delete File: ";
const UPDATE = "*** Update File: ";
const MOVE_TO = "*** Move to: ";
const EOF_MARK = "*** End of File";
const CTX = "@@ ";
const EMPTY_CTX = "@@";

export type Op = { kind: " " | "-" | "+"; text: string };
export type Chunk = { changeContext?: string; ops: Op[]; isEndOfFile: boolean };
export type Hunk =
	| { kind: "add"; path: string; contents: string }
	| { kind: "delete"; path: string }
	| { kind: "update"; path: string; moveTo?: string; chunks: Chunk[] };

export class PatchError extends Error {}

const invalidPatch = (message: string): never => {
	throw new PatchError(`invalid patch: ${message}`);
};
const invalidHunk = (line: number, message: string): never => {
	throw new PatchError(`invalid hunk at line ${line}, ${message}`);
};
const unexpectedLine = (raw: string) =>
	`Unexpected line found in update hunk: '${raw}'. Every line should start with ' ' (context line), '+' (added line), or '-' (removed line)`;

function strictBoundaries(lines: string[]): string[] {
	const first = lines[0]?.trim();
	const last = lines.at(-1)?.trim();
	if (first === BEGIN && last === END) return lines;
	if (first !== undefined && first !== BEGIN) {
		return invalidPatch("The first line of the patch must be '*** Begin Patch'");
	}
	return invalidPatch("The last line of the patch must be '*** End Patch'");
}

/** Accepts the patch bare, or wrapped in a `<<'EOF'` heredoc (codex lenient mode). */
function patchBody(lines: string[]): string[] {
	try {
		return strictBoundaries(lines);
	} catch (original) {
		const first = lines[0];
		const last = lines.at(-1);
		if (
			lines.length >= 4 &&
			(first === "<<EOF" || first === "<<'EOF'" || first === '<<"EOF"') &&
			last?.endsWith("EOF")
		) {
			return strictBoundaries(lines.slice(1, -1));
		}
		throw original;
	}
}

export function parsePatch(patch: string): Hunk[] {
	const lines = patchBody(
		patch
			.trim()
			.split("\n")
			.map((l) => l.replace(/\r$/, "")),
	);
	const hunks: Hunk[] = [];
	// Assigned inside header(), which TypeScript does not track through closures.
	let mode = "between" as "between" | "add" | "delete" | "update";
	let hunkLine = 0;
	let ended = false as boolean;

	// Before a new header or the end marker, an update hunk must hold a line.
	const checkLast = (text: string, lineNo: number) => {
		const last = hunks.at(-1);
		if (last?.kind !== "update") return;
		if (mode === "update" && last.chunks.length === 0) {
			invalidHunk(hunkLine, `Update file hunk for path '${last.path}' is empty`);
		}
		const lastChunk = last.chunks.at(-1);
		if (lastChunk && lastChunk.ops.length === 0) {
			if (text === END) invalidHunk(lineNo, "Update hunk does not contain any lines");
			invalidHunk(lineNo, unexpectedLine(text));
		}
	};

	const header = (text: string, lineNo: number): boolean => {
		if (text === END) {
			checkLast(text, lineNo);
			ended = true;
			return true;
		}
		for (const [marker, kind] of [
			[ADD, "add"],
			[DELETE, "delete"],
			[UPDATE, "update"],
		] as const) {
			if (!text.startsWith(marker)) continue;
			checkLast(text, lineNo);
			const path = text.slice(marker.length);
			if (kind === "add") hunks.push({ kind, path, contents: "" });
			else if (kind === "delete") hunks.push({ kind, path });
			else {
				hunks.push({ kind, path, chunks: [] });
				hunkLine = lineNo;
			}
			mode = kind;
			return true;
		}
		return false;
	};

	for (let i = 1; i < lines.length; i++) {
		const lineNo = i + 1;
		const raw = lines[i];
		if (ended) {
			if (raw.trim() !== "") invalidPatch(`Unexpected content after '${END}'`);
			continue;
		}
		if (mode !== "update") {
			const trimmed = raw.trim();
			if (header(trimmed, lineNo)) continue;
			const add = hunks.at(-1);
			if (mode === "add" && add?.kind === "add" && raw.startsWith("+")) {
				add.contents += `${raw.slice(1)}\n`;
				continue;
			}
			invalidHunk(
				lineNo,
				`'${trimmed}' is not a valid hunk header. Valid hunk headers: '*** Add File: {path}', '*** Delete File: {path}', '*** Update File: {path}'`,
			);
		}

		const u = raw.trimEnd();
		if (header(u, lineNo)) continue;
		const last = hunks.at(-1);
		if (last?.kind !== "update") throw new Error("unreachable: update mode without an update hunk");
		const chunks = last.chunks;
		const lastChunk = chunks.at(-1);
		const chunk = (): Chunk => {
			if (chunks.length === 0) chunks.push({ ops: [], isEndOfFile: false });
			return chunks.at(-1) as Chunk;
		};

		if (lastChunk?.isEndOfFile) {
			if (u === "") continue;
			if (u !== EMPTY_CTX && !u.startsWith(CTX)) {
				invalidHunk(lineNo, `Expected update hunk to start with a @@ context marker, got: '${raw}'`);
			}
		}
		if (chunks.length === 0 && last.moveTo === undefined && u.startsWith(MOVE_TO)) {
			last.moveTo = u.slice(MOVE_TO.length);
			continue;
		}
		if ((u === EMPTY_CTX || u.startsWith(CTX)) && lastChunk && lastChunk.ops.length === 0) {
			invalidHunk(lineNo, unexpectedLine(raw));
		}
		if (u === EMPTY_CTX) {
			chunks.push({ ops: [], isEndOfFile: false });
			continue;
		}
		if (u.startsWith(CTX)) {
			chunks.push({ changeContext: u.slice(CTX.length), ops: [], isEndOfFile: false });
			continue;
		}
		if (u === EOF_MARK) {
			if (lastChunk && lastChunk.ops.length === 0) {
				invalidHunk(lineNo, "Update hunk does not contain any lines");
			}
			if (lastChunk) lastChunk.isEndOfFile = true;
			continue;
		}
		if (raw === "") chunk().ops.push({ kind: " ", text: "" });
		else if (raw.startsWith(" ")) chunk().ops.push({ kind: " ", text: raw.slice(1) });
		else if (raw.startsWith("+")) chunk().ops.push({ kind: "+", text: raw.slice(1) });
		else if (raw.startsWith("-")) chunk().ops.push({ kind: "-", text: raw.slice(1) });
		else invalidHunk(lineNo, unexpectedLine(raw));
	}
	if (!ended) invalidPatch("The last line of the patch must be '*** End Patch'");
	return hunks;
}

/** Codex seek_sequence.rs: exact, then trailing-trimmed, then trimmed, then punctuation-normalised. */
const normalise = (s: string) =>
	s
		.trim()
		.replace(/[‐-―−]/g, "-")
		.replace(/[‘-‛]/g, "'")
		.replace(/[“-‟]/g, '"')
		.replace(/[  -   　]/g, " ");

const MATCH_PASSES: Array<(a: string, b: string) => boolean> = [
	(a, b) => a === b,
	(a, b) => a.trimEnd() === b.trimEnd(),
	(a, b) => a.trim() === b.trim(),
	(a, b) => normalise(a) === normalise(b),
];

export function seekSequence(lines: string[], pattern: string[], start: number, eof: boolean): number | undefined {
	if (pattern.length === 0) return start;
	if (pattern.length > lines.length) return undefined;
	const last = lines.length - pattern.length;
	const searchStart = eof ? Math.max(last, start) : start;
	for (const same of MATCH_PASSES) {
		for (let i = searchStart; i <= last; i++) {
			if (pattern.every((p, j) => same(lines[i + j], p))) return i;
		}
	}
	return undefined;
}

/**
 * Applies update chunks to `original`. Context lines come from the file, not the
 * patch. A chunk with no old lines appends at end of file, as codex does.
 */
export function deriveNewContents(original: string, path: string, chunks: Chunk[]): string {
	const crlf = original.includes("\r\n");
	if (crlf && /(^|[^\r])\n/.test(original)) {
		throw new PatchError(`${path} mixes CRLF and LF line endings; normalise it before patching`);
	}
	const text = crlf ? applyChunks(original.replace(/\r\n/g, "\n"), path, chunks) : applyChunks(original, path, chunks);
	return crlf ? text.replace(/\n/g, "\r\n") : text;
}

function applyChunks(original: string, path: string, chunks: Chunk[]): string {
	const trailingNewline = original === "" || original.endsWith("\n");
	const lines = original === "" ? [] : original.replace(/\n$/, "").split("\n");
	const replacements: Array<{ start: number; oldLen: number; newLines: string[] }> = [];
	let lineIndex = 0;

	for (const chunk of chunks) {
		if (chunk.changeContext !== undefined) {
			const idx = seekSequence(lines, [chunk.changeContext], lineIndex, false);
			if (idx === undefined) throw new PatchError(`Failed to find context '${chunk.changeContext}' in ${path}`);
			lineIndex = idx + 1;
		}

		const oldOps = chunk.ops.filter((o) => o.kind !== "+");
		if (oldOps.length === 0) {
			replacements.push({ start: lines.length, oldLen: 0, newLines: chunk.ops.map((o) => o.text) });
			continue;
		}
		const newOps = chunk.ops.filter((o) => o.kind !== "-");
		let oldKeep = oldOps.length;
		let newKeep = newOps.length;
		let found = seekSequence(lines, oldOps.map((o) => o.text), lineIndex, chunk.isEndOfFile);
		if (found === undefined && oldOps[oldKeep - 1].text === "") {
			// The trailing empty line stands for the file's final newline; retry without it.
			oldKeep -= 1;
			if (newKeep > 0 && newOps[newKeep - 1].text === "") newKeep -= 1;
			found = seekSequence(lines, oldOps.slice(0, oldKeep).map((o) => o.text), lineIndex, chunk.isEndOfFile);
		}
		if (found === undefined) {
			throw new PatchError(`Failed to find expected lines in ${path}:\n${oldOps.map((o) => o.text).join("\n")}`);
		}

		const newLines: string[] = [];
		let oi = 0;
		let ni = 0;
		for (const op of chunk.ops) {
			if (op.kind === "+") {
				if (ni < newKeep) newLines.push(op.text);
				ni++;
			} else if (op.kind === " ") {
				if (ni < newKeep) newLines.push(oi < oldKeep ? (lines[found + oi] as string) : op.text);
				ni++;
				oi++;
			} else {
				oi++;
			}
		}
		replacements.push({ start: found, oldLen: oldKeep, newLines });
		lineIndex = found + oldKeep;
	}

	replacements.sort((a, b) => a.start - b.start);
	const out: string[] = [];
	let pos = 0;
	for (const r of replacements) {
		if (r.start < pos) throw new Error(`internal: overlapping replacements in ${path}`);
		out.push(...lines.slice(pos, r.start), ...r.newLines);
		pos = r.start + r.oldLen;
	}
	out.push(...lines.slice(pos));
	if (out.length === 0) return "";
	return out.join("\n") + (trailingNewline ? "\n" : "");
}

const UNICODE_SPACES = /[  -   　]/g;

function expandHome(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/")) return join(homedir(), p.slice(2));
	if (/^file:\/\//.test(p)) return fileURLToPath(p);
	return p;
}

/** pi's resolveToCwd (utils/paths.js:100-128): relative to cwd, absolute as given. */
export function resolveToCwd(filePath: string, cwd: string): string {
	const p = expandHome(filePath.replace(UNICODE_SPACES, " ").replace(/^@/, ""));
	return isAbsolute(p) ? resolve(p) : resolve(expandHome(cwd), p);
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Key pi's mutation queue uses (realpath), so two aliases of one file share a lock. */
async function queueKey(abs: string): Promise<string> {
	try {
		return await realpath(abs);
	} catch (e) {
		if (isMissing(e)) return abs;
		throw e;
	}
}

/** Holds each file's mutation queue, nested in key order so two patches cannot lock in opposite orders. */
async function withFileMutationQueues<T>(absPaths: string[], fn: () => Promise<T>): Promise<T> {
	const keys = [...new Set(await Promise.all(absPaths.map(queueKey)))].sort();
	const run = (i: number): Promise<T> =>
		i === keys.length ? fn() : withFileMutationQueue(keys[i], () => run(i + 1));
	return run(0);
}

/** Post-patch state per path: file text, or null when the file is removed. */
type Plan = Map<string, string | null>;

async function currentText(abs: string, plan: Plan): Promise<string | undefined> {
	if (plan.has(abs)) return plan.get(abs) ?? undefined;
	try {
		return await readFile(abs, "utf8");
	} catch (e) {
		if (isMissing(e)) return undefined;
		throw e;
	}
}

async function planHunk(hunk: Hunk, plan: Plan, cwd: string): Promise<void> {
	const abs = resolveToCwd(hunk.path, cwd);
	if (hunk.kind === "add") {
		plan.set(abs, hunk.contents);
		return;
	}
	if (hunk.kind === "delete") {
		if ((await currentText(abs, plan)) === undefined) throw new PatchError(`Failed to delete ${hunk.path}: no such file`);
		plan.set(abs, null);
		return;
	}
	const original = await currentText(abs, plan);
	if (original === undefined) throw new PatchError(`Failed to read file to update ${hunk.path}`);
	const text = deriveNewContents(original, hunk.path, hunk.chunks);
	if (hunk.moveTo === undefined) {
		plan.set(abs, text);
		return;
	}
	plan.set(abs, null);
	plan.set(resolveToCwd(hunk.moveTo, cwd), text);
}

async function commitPlan(plan: Plan): Promise<void> {
	for (const [abs, text] of plan) {
		if (text === null) {
			await unlink(abs).catch((e) => {
				if (!isMissing(e)) throw e;
			});
		} else {
			await mkdir(dirname(abs), { recursive: true });
			await writeFile(abs, text, "utf8");
		}
	}
}

function describeHunk(hunk: Hunk): string {
	if (hunk.kind === "add") return `${ADD}${hunk.path}`;
	if (hunk.kind === "delete") return `${DELETE}${hunk.path}`;
	return `${UPDATE}${hunk.path}`;
}

function summarise(hunk: Hunk): string {
	if (hunk.kind === "add") return `A ${hunk.path}`;
	if (hunk.kind === "delete") return `D ${hunk.path}`;
	return hunk.moveTo === undefined ? `M ${hunk.path}` : `R ${hunk.path} -> ${hunk.moveTo}`;
}

export default function applyPatch(pi: ExtensionAPI) {
	pi.registerTool({
		name: "apply_patch",
		label: "Apply Patch",
		description:
			"Edit files with a patch: '*** Begin Patch', then any of '*** Add File: path' (following '+' lines), '*** Delete File: path', or '*** Update File: path' (optional '*** Move to: path', then '@@' hunks of ' ', '-' and '+' lines), then '*** End Patch'. Relative paths resolve against the session cwd. All hunks must apply, or no file changes.",
		promptSnippet: "Edit files with a Codex-format patch",
		parameters: Type.Object({
			input: Type.String({ description: "The whole patch, from '*** Begin Patch' to '*** End Patch'." }),
		}),
		executionMode: "sequential",

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const cwd = ctx.cwd;
			const hunks = parsePatch(params.input);
			const touched = hunks.flatMap((h) =>
				h.kind === "update" && h.moveTo !== undefined ? [h.path, h.moveTo] : [h.path],
			);
			return withFileMutationQueues(
				touched.map((p) => resolveToCwd(p, cwd)),
				async () => {
					const plan: Plan = new Map();
					for (const [i, hunk] of hunks.entries()) {
						try {
							await planHunk(hunk, plan, cwd);
						} catch (e) {
							throw new PatchError(
								`hunk ${i + 1} of ${hunks.length} (${describeHunk(hunk)}) failed: ${errorMessage(e)}`,
							);
						}
					}
					await commitPlan(plan);
					return {
						content: [{ type: "text", text: `Applied ${hunks.length} hunk(s):\n${hunks.map(summarise).join("\n")}` }],
						details: { hunks: hunks.map(summarise) },
					};
				},
			);
		},
	});
}
