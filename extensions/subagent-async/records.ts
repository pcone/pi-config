/**
 * Work-order records (decisions/work-order-records/001) — the spawner's side of
 * `scripts/wo_record.py`: the dispatch at spawn, each reviewer round, and the
 * completion at the implementer's close, then the check that all of it reached
 * the tree that gets committed.
 *
 * The record's cwd is that tree: the isolation worktree when the spawn is
 * isolated, else the spawner's repo root. A record written anywhere else is a
 * change nobody commits, and a lost record is invisible — WO-2026-094.
 *
 * Split out of `index.ts` by WO-2026-095.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { getFinalOutput, type RemovalStage } from "./worktree.ts";
import { readMetaJson, readPersistedSpawns } from "./index.ts";

// ── Work-order records (decisions/work-order-records/001) ───────────────────
// The spawner writes, into the tree that will be committed: the dispatch at
// spawn, then each reviewer round and the completion when the implementer
// closes. `scripts/wo_record.py` owns the format and the departure parsing.

const WO_RECORD_SCRIPT = "scripts/wo_record.py";

/** The absolute record file a tool line names: `appended <kind> to <path>`, or `<kind> already
 *  recorded in <path> (…)` when it wrote nothing. The path is the run up to the line's LAST `.md`,
 *  which is the one that ends a path component: a checkout whose directory holds a space, a
 *  parenthesis or a `.md` of its own (`/x/repo.md/records/WO-1.md`) keeps its whole path, where a
 *  lazy match stopped at the directory's `.md` and named a file the tool never wrote. The tool owns
 *  where a record lives; the harness only needs it to check the entry reached a commit. */
const NAMED_RECORD_FILE = /^(?:appended \S+ to |\S+ already recorded in )(.+\.md)(?=\s|$)/m;

function namedRecordFile(stdout: string): string | null {
	return NAMED_RECORD_FILE.exec(stdout)?.[1] ?? null;
}

/** An entry in a record, keyed the way `summary --json` reports it. */
export interface RecordEntryRef {
	kind: string;
	keys: Record<string, string>;
}

/** What a meta carries for the record. The write lists below are per-run, so a resume starts
 *  a fresh one: only this process's appends are checked at its close. */
export interface PersistedWorkRecord {
	cwd: string; // the tree that will be committed: the isolation worktree, else the spawner's repo root
	woId: string; // WO-YYYY-NNN
}

export interface WorkRecord extends PersistedWorkRecord {
	/** The record files the appends named, absolute, in write order. */
	paths: string[];
	/** The entries this run wrote. */
	entries: RecordEntryRef[];
	/** The entries the record must already hold: a resume re-opens the record its dispatch opened,
	 *  so it checks that entry too and reports a record split across two trees (WO-2026-094 Q-094-a). */
	expected: RecordEntryRef[];
}

/** A record open for a run: the meta's fields, with this run's write list empty. */
export function openRecordContext(persisted: PersistedWorkRecord, expected: RecordEntryRef[] = []): WorkRecord {
	return { cwd: persisted.cwd, woId: persisted.woId, paths: [], entries: [], expected };
}

/** `review(session=subagent-…)` — how a failure names an entry that went missing. */
function recordLabel(entry: RecordEntryRef): string {
	return `${entry.kind}(${Object.entries(entry.keys).map(([k, v]) => `${k}=${v}`).join(",")})`;
}

function failureText(run: { error?: Error; stderr: string; status: number | null }): string {
	return run.error?.message || run.stderr.trim() || `exit ${run.status}`;
}

/** Append one entry through the tool and record where it landed. A tool that names no record
 *  file leaves the entry unverifiable, so that is a failure, not a success. */
function woRecordAppend(record: WorkRecord, args: string[], body: string): string | null {
	const run = spawnSync("python3", [path.join(record.cwd, WO_RECORD_SCRIPT), "append", ...args], {
		cwd: record.cwd, input: body, encoding: "utf8",
	});
	if (run.status !== 0 || run.error) return failureText(run);
	const named = namedRecordFile(run.stdout);
	if (!named) return `append ${args[1]} named no record file: ${run.stdout.trim() || "(no output)"}`;
	if (!record.paths.includes(named)) record.paths.push(named);
	return null;
}

/** A reviewer's task and final output, from its pi session file (JSONL, one entry per line).
 *  A malformed line throws: a record must not quietly lose part of a session. */
export function readSessionExchange(sessionFile: string): { task: string; output: string } | null {
	const messages: any[] = [];
	for (const line of fs.readFileSync(sessionFile, "utf-8").split("\n")) {
		if (line.trim()) {
			const entry = JSON.parse(line);
			if (entry.type === "message") messages.push(entry.message);
		}
	}
	const first = messages.find((m) => m?.role === "user");
	if (!first) return null;
	const task = typeof first.content === "string"
		? first.content
		: first.content.filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n");
	return { task, output: getFinalOutput(messages) };
}

/** The work order as the parent checkout read it: the bytes, the blob git stores for it, and the
 *  two paths that name it. A spawn reads the order once and hands this on, so neither the
 *  dispatch-tree check nor the record's `--wo_blob` re-resolves it against another tree
 *  (pi-config#51). */
export interface ParentWorkOrder {
	/** As the caller passed it; the record's `--work_order`. */
	relativePath: string;
	/** The parent checkout's copy: the file the bytes are read from and the blob is hashed at. */
	absolutePath: string;
	/** Those bytes, for the review-policy parse. */
	text: string;
	/** `git hash-object -- <relativePath>` in the parent checkout: the blob git stores for the
	 *  order, clean filter applied, so `HEAD:<order>` for a committed copy. */
	blob: string;
}

/** `git hash-object -- <relativePath>` run in `cwd`: the blob git would store for that content,
 *  clean filter and eol conversion applied — `HEAD:<order>` when the copy is clean, and no
 *  commit's blob when it is dirty. The path is what both sides of the dispatch-tree check hash,
 *  so each checkout applies its own clean filter and an eol repo (`text eol=crlf`,
 *  `core.autocrlf`) compares its CRLF working copy against the tree's rather than against a blob
 *  the repository holds nowhere (pi-config#51). */
function hashObjectAt(
	cwd: string,
	relativePath: string,
): { ok: true; blob: string } | { ok: false; error: string } {
	const run = spawnSync("git", ["hash-object", "--", relativePath], { cwd, encoding: "utf8" });
	// The failure is read before the output: a git that never ran (no binary on PATH) leaves
	// `stdout` null, and reading it first reports a null dereference instead of git's own words.
	if (run.status !== 0 || run.error) return { ok: false, error: failureText(run) };
	return { ok: true, blob: run.stdout.trim() };
}

/** Read the referenced order from the parent checkout and hash its blob there. An unreadable file
 *  and a hash git cannot compute are both refusals: neither has a fallback. */
export function readParentWorkOrder(
	cwd: string,
	relativePath: string,
): { ok: true; order: ParentWorkOrder } | { ok: false; refusal: string } {
	const absolutePath = path.join(cwd, relativePath);
	let bytes: Buffer;
	try {
		bytes = fs.readFileSync(absolutePath);
	} catch {
		return {
			ok: false,
			refusal:
				`workOrderPath file not found: ${relativePath} (resolved to ${absolutePath}). ` +
				`Spawn aborted — pass a valid repo-relative path or omit workOrderPath.`,
		};
	}
	const hashed = hashObjectAt(cwd, relativePath);
	if (!hashed.ok) {
		return {
			ok: false,
			refusal:
				`workOrderPath ${relativePath}: git hash-object ${hashed.error}. ` +
				`Spawn aborted — the order's blob is what its dispatch tree is checked against.`,
		};
	}
	return { ok: true, order: { relativePath, absolutePath, text: bytes.toString("utf8"), blob: hashed.blob } };
}

/** Why `tree` does not hold the order the parent read, or `null` when it does. Compared by blob,
 *  not by existence: an older committed copy is the same lie as a missing one. The tree's copy is
 *  hashed by path, as the parent's was, so both sides apply the same clean filter and a CRLF
 *  working copy in an `eol=crlf` repo compares equal to the parent's (pi-config#51). */
export function dispatchTreeOrderProblem(order: ParentWorkOrder, tree: string): string | null {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(path.join(tree, order.relativePath));
	} catch {
		return `the tree holds no ${order.relativePath}`;
	}
	if (!stat.isFile()) return `the tree's ${order.relativePath} is not a file`;
	const hashed = hashObjectAt(tree, order.relativePath);
	if (!hashed.ok) return `git hash-object ${order.relativePath} failed there: ${hashed.error}`;
	return hashed.blob === order.blob ? null : `its copy is blob ${hashed.blob}, not the parent's ${order.blob}`;
}

/** The dispatch tree a spawn was refused for: where the child would have run, the commit its
 *  worktree was cut from, and that tree's copy of the order and why it does not match
 *  (decisions/subagents/058). */
export interface RefusedDispatchTree {
	/** The tree the child would have run in. */
	path: string;
	/** The commit the tree was cut from; null when no worktree was cut. */
	base: string | null;
	/** The caller's `baseRef`, when it named one: the base is then not the parent's HEAD. */
	baseRef?: string;
	/** {@link dispatchTreeOrderProblem}'s reason. */
	problem: string;
}

/** What the refusal's discard left behind: the step it failed at, git's account of it, and the
 *  worktree and branch it could not remove. A failed removal always names its stage; success is
 *  the absence of this value, not a stage, so nothing here is optional. */
export interface FailedDiscard {
	stage: RemovalStage;
	detail: string;
	/** The tree the removal left, and the branch that goes with it. */
	worktreePath: string;
	branch: string;
}

/** The text a spawn is refused with (decisions/subagents/058): the order, the tree that does not
 *  hold it and the base it was cut from, the two remedies, and — when the discard of that tree
 *  failed — what it left behind. A refused spawn writes no meta and the reap of stray trees is
 *  meta-driven, so a leftover reaches a caller nowhere else. */
export function dispatchTreeRefusal(
	order: ParentWorkOrder,
	tree: RefusedDispatchTree,
	removal?: FailedDiscard,
): string {
	const where = tree.base
		? `the dispatch tree ${tree.path} (cut from \`${tree.base.slice(0, 8)}\`${tree.baseRef ? `, baseRef \`${tree.baseRef}\`` : " (HEAD)"})`
		: `the dispatch tree ${tree.path} (no worktree was cut: the parent checkout)`;
	// A removal that fails re-locks a tree it unlocked (worktree.ts), so the unlock is the step
	// that has to come first by hand too.
	const leaked = !removal
		? ""
		: removal.stage === "branch"
			? ` The worktree was removed, but branch \`${removal.branch}\` still exists — delete it with \`git branch -D ${removal.branch}\`.`
			: ` The worktree at ${removal.worktreePath} could not be removed (${removal.stage}: ${removal.detail}) — unlock it with \`git worktree unlock ${removal.worktreePath}\`, then remove it and branch \`${removal.branch}\` by hand; nothing else will.`;
	return (
		`workOrderPath ${order.relativePath}: in ${where}, ${tree.problem}. ` +
		`Spawn aborted — the tree must hold the order the parent read: commit it and cut from a base that contains it, ` +
		`or omit baseRef and turn carryUncommitted on so the spawn carries the parent's copy.${leaked}`
	);
}

/** Open a work-order record for a spawn by writing its dispatch. `recordCwd` is the tree that
 *  will be committed — the isolation worktree, else the spawner's repo root — and the script is
 *  resolved there, so the append lands there. `order` is the parent's read: the dispatch names its
 *  blob, so the record cannot describe a copy taken from another tree. Returns the record to
 *  complete at close, plus the writes that failed. A repo without wo_record.py gets neither
 *  record nor failure.
 *  Only a spawn that OWNS the order calls this: a reviewer never owns one, so its spawn writes
 *  nothing (the `reviewerKind` gate at the `subagent` call site). */
export function openWorkRecord(
	recordCwd: string,
	order: ParentWorkOrder,
	implementerId: string,
	task: string,
): { record?: WorkRecord; failures: string[] } {
	if (!fs.existsSync(path.join(recordCwd, WO_RECORD_SCRIPT))) return { failures: [] };
	const fail = (why: string) => ({ failures: [`work-order record not written: ${why}`] });
	try {
		const woId = path.basename(order.relativePath).match(/^WO-\d{4}-\d{3}/)?.[0];
		if (!woId) return fail(`${order.relativePath} has no WO-YYYY-NNN prefix`);
		const record = openRecordContext({ cwd: recordCwd, woId });
		const err = woRecordAppend(record, [
			woId, "dispatch", "--wo_blob", order.blob, "--implementer", implementerId, "--work_order", order.relativePath,
		], task);
		if (err) return fail(err);
		record.entries.push({ kind: "dispatch", keys: { implementer: implementerId } });
		return { record, failures: [] };
	} catch (e) {
		return fail(e instanceof Error ? e.message : String(e));
	}
}

/** The entries a record holds, read through the tool rather than by parsing its text. A record
 *  this harness cannot read — the tool refuses, prints no JSON, or reports a shape that is not an
 *  entry list — is returned as text: it must never be read as an empty record, or the completion
 *  hook appends the reviews it already holds a second time. */
function readRecordEntries(record: WorkRecord): RecordEntryRef[] | string {
	const run = spawnSync("python3", [path.join(record.cwd, WO_RECORD_SCRIPT), "summary", record.woId, "--json"], {
		cwd: record.cwd, encoding: "utf8",
	});
	if (run.status !== 0 || run.error) return failureText(run);
	let parsed: any;
	try {
		parsed = JSON.parse(run.stdout);
	} catch (e) {
		return `summary is not JSON: ${e instanceof Error ? e.message : String(e)}`;
	}
	const entries = parsed?.entries;
	if (!Array.isArray(entries)) return `summary carries no entries array: ${run.stdout.trim().slice(0, 200) || "(no output)"}`;
	for (const [i, entry] of entries.entries()) {
		if (typeof entry?.kind !== "string" || typeof entry?.keys !== "object" || entry.keys === null || Array.isArray(entry.keys)) {
			return `summary entry ${i} is not a record entry: ${JSON.stringify(entry).slice(0, 200)}`;
		}
	}
	return entries as RecordEntryRef[];
}

/** The reviewer sessions a record already holds, and how many reviews. A failure is returned as
 *  text: the caller then writes nothing. */
function recordedReviews(record: WorkRecord): { sessions: Set<string>; count: number } | string {
	const entries = readRecordEntries(record);
	if (typeof entries === "string") return entries;
	const reviews = entries.filter((e) => e.kind === "review");
	return { sessions: new Set(reviews.map((e) => e.keys.session)), count: reviews.length };
}

/** The final text of a recovered run, from its session file (its messages never reached this process). */
export function sessionFinalText(sessionFile: string | undefined): string {
	return sessionFile ? (readSessionExchange(sessionFile)?.output ?? "") : "";
}

/** Write the reviews not yet in the record, then a completion, for a finished implementer. Reviews
 *  already recorded (by session id) are skipped, so a resumed or recovered run appends only what is
 *  new. `implementerKey` is its pi session id, the key its reviewers were registered under; `readFinal`
 *  yields its final report and runs inside the guard. Returns the writes that were skipped (`notes`)
 *  and the ones that failed (`failures` — a failed write loses part of the record). */
export function completeWorkRecord(
	record: WorkRecord,
	implementerKey: string,
	readFinal: () => string,
): { notes: string[]; failures: string[] } {
	const { woId } = record;
	try {
		const recorded = recordedReviews(record);
		if (typeof recorded === "string") {
			return { notes: [], failures: [`work-order record: ${woId} not read, nothing written: ${recorded}`] };
		}
		const notes: string[] = [];
		const failures: string[] = [];
		let round = recorded.count;
		for (const entry of readPersistedSpawns(implementerKey).spawns) {
			if (recorded.sessions.has(entry.childSessionId)) continue;
			const where = `review ${entry.childSessionId}`;
			try {
				// One meta read for both what the entry needs: the session file it quotes and the
				// model the reviewer ran. `wo_record.py` refuses a review without `--model` (tfd R98),
				// and the model it names is the resolved spec the child was spawned with
				// (decisions/subagents/022), never a re-derivation here.
				const meta = readMetaJson(entry.childSessionId);
				const sessionFile = meta?.sessionFile;
				const model = typeof meta?.model === "string" ? meta.model : "";
				const exchange = sessionFile ? readSessionExchange(sessionFile) : null;
				if (!exchange) {
					notes.push(`work-order record: ${where} not written: no session file with a task`);
					continue;
				}
				// A missing model is a state this cannot answer for: naming one would be a false
				// record, and omitting the flag would be a refused append. Say which it was.
				if (!model) {
					failures.push(`work-order record: ${where} not written: the child's meta records no model`);
					continue;
				}
				const err = woRecordAppend(record, [
					woId, "review", "--seat", entry.childAgentName, "--model", model,
					"--round", String(round + 1), "--session", entry.childSessionId,
				], JSON.stringify({ brief: exchange.task, output: exchange.output }));
				if (err) failures.push(`work-order record: ${where} not written: ${err}`);
				else {
					round += 1;
					recorded.sessions.add(entry.childSessionId);
					record.entries.push({ kind: "review", keys: { session: entry.childSessionId } });
				}
			} catch (e) {
				failures.push(`work-order record: ${where} not written: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
		const finalText = readFinal();
		if (!finalText.trim()) {
			notes.push("work-order record: completion not written: implementer has no final report");
			return { notes, failures };
		}
		const err = woRecordAppend(record, [woId, "completion", "--implementer", implementerKey], finalText);
		if (err) failures.push(`work-order record: completion not written: ${err}`);
		else record.entries.push({ kind: "completion", keys: { implementer: implementerKey } });
		return { notes, failures };
	} catch (e) {
		return { notes: [], failures: [`work-order record: completion not written: ${e instanceof Error ? e.message : String(e)}`] };
	}
}

/** Commit the record files a run wrote, and nothing else, in the tree that carries them.
 *  A recovery commits its own record because it never runs the spawn's pre-commit steps, so its
 *  entries would otherwise sit uncommitted in a tree the reap or a later checkout discards (owner
 *  ruling Q-094-a, 2026-11-08: recovery commits the record it appended). Staging and committing by
 *  path keeps the tree's other work — the child's, or the spawner's — out of this commit. A commit
 *  is skipped when the paths hold nothing to commit: already committed is a stated state, so a
 *  second close is not a failure. Returns the commit failures; the caller runs `verifyWorkRecord`
 *  either way, which decides whether the entries actually reached the commit. */
export function commitRecordEntries(record: WorkRecord): string[] {
	const inside: string[] = [];
	for (const file of record.paths) {
		const rel = path.relative(record.cwd, file);
		// A path outside the tree is `verifyWorkRecord`'s failure to name, not something to stage.
		if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
		inside.push(rel);
	}
	if (inside.length === 0) return [];
	const git = (args: string[]) => spawnSync("git", args, { cwd: record.cwd, encoding: "utf8" });
	const staged = (why: string) => `${why} in ${record.cwd} (${inside.join(", ")})`;

	const added = git(["add", "-A", "--", ...inside]);
	if (added.status !== 0 || added.error) return [`record commit ${staged("could not stage")}: ${failureText(added)}`];
	const diff = git(["diff", "--cached", "--quiet", "--", ...inside]);
	if (diff.status === 0) return [];
	if (diff.status !== 1) return [`record commit ${staged("not checked")}: ${failureText(diff)}`];
	const commit = git(["commit", "-m", `work-order record: recovery append (${record.woId})`, "--", ...inside]);
	if (commit.status !== 0 || commit.error) return [`record commit ${staged("failed")}: ${failureText(commit)}`];
	return [];
}

/** The per-caller half of {@link closeWorkRecord}: where a close's writes come from, the one step
 *  it runs between them and the gate, and where its outcome goes. The write order, the gate, the
 *  delivered text and the meta write are this module's, so the spawn close and the recovery close
 *  cannot drift apart (WO-2026-094 round 3: they had, on both counts). */
export interface CloseWorkRecordOptions {
	/** The run's pi session id — the key its reviewers were registered under. */
	implementerKey: string;
	/** The implementer's final report: its session's last text, or the live process's messages. */
	readFinal: () => string;
	/** The caller's commit step, run between the appends and the gate, and the only behavioural
	 *  difference between the two closes: a spawn's is its pre-commit steps, which commit the
	 *  child's work in the tree the gate then reads (they report no record failures); a recovery
	 *  commits the record files it appended (`commitRecordEntries`). Runs even for a run with no
	 *  record: the spawn's git steps are the child's, not the record's. */
	commit: (record: WorkRecord | undefined) => string[] | Promise<string[]>;
	/** Whether each record file must be in the tree's HEAD — true where this process committed the
	 *  tree and is about to remove it, false where the spawner's own later commit carries it. */
	mustBeCommitted: boolean;
	/** Where the outcome reaches a status query once the run has left the running map (M3). Called
	 *  only when something failed: a clean close leaves the meta as it was. */
	persist: (failures: string[]) => void;
	/** The writes this run already reported before its close. A spawn's dispatch append can fail
	 *  with no record left to complete, and the close is the last time its result reaches anyone,
	 *  so those failures are carried through rather than dropped at the close (WO-2026-094 round 3). */
	carried?: { notes: string[]; failures: string[] };
}

/** A close's record outcome: the two lists the status surface reads, and the delivered result's
 *  lines. */
export interface RecordClose {
	notes: string[];
	failures: string[];
	text: string;
}

/** The one close funnel (WO-2026-094 M2/M3): append the reviews and the completion, run the
 *  caller's commit step, run the close-time gate, persist the outcome for a status query, and
 *  build the text the delivered result carries.
 *  `record` is undefined for a run that opened none; its dispatch write may still have failed, so
 *  the carried writes are delivered and persisted here rather than vanishing with the record.
 *  The result follows the commit step: a synchronous one (the recovery's record commit) answers at
 *  once, so the recovery's close still delivers in the socket event that caused it; an
 *  asynchronous one (the spawn's pre-commit steps) answers a promise the close handler awaits. */
export function closeWorkRecord(
	record: WorkRecord | undefined,
	opts: CloseWorkRecordOptions & { commit: (record: WorkRecord | undefined) => string[] },
): RecordClose;
export function closeWorkRecord(
	record: WorkRecord | undefined,
	opts: CloseWorkRecordOptions & { commit: (record: WorkRecord | undefined) => Promise<string[]> },
): Promise<RecordClose>;
export function closeWorkRecord(
	record: WorkRecord | undefined,
	opts: CloseWorkRecordOptions,
): RecordClose | Promise<RecordClose> {
	const notes = [...(opts.carried?.notes ?? [])];
	const failures = [...(opts.carried?.failures ?? [])];
	if (record) {
		const written = completeWorkRecord(record, opts.implementerKey, opts.readFinal);
		notes.push(...written.notes);
		failures.push(...written.failures);
	}
	// Everything after the commit step: its failures, then the gate that decides whether the
	// entries reached the tree being merged, then the one meta write a status query reads.
	const afterCommit = (commitFailures: string[]): RecordClose => {
		failures.push(...commitFailures);
		if (record) failures.push(...verifyWorkRecord(record, opts.mustBeCommitted));
		if (failures.length > 0) opts.persist(failures);
		return { notes, failures, text: recordText(notes, failures) };
	};
	const committing = opts.commit(record);
	return Array.isArray(committing) ? afterCommit(committing) : committing.then(afterCommit);
}

/** The delivered result's record lines: a note as itself, a failure under the `RECORD FAILURE`
 *  prefix the status surface uses, each on its own line. */
function recordText(notes: string[], failures: string[]): string {
	return [...notes, ...failures.map((f) => `RECORD FAILURE: ${f}`)].map((n) => `\n${n}`).join("");
}

/** Close-time gate (WO-2026-094 M2): every entry the record must hold is in the record, and every
 *  file this run wrote is in the tree that will be committed. `mustBeCommitted` is set when this
 *  process committed that tree and is about to remove it (an isolated spawn), so the file has to be
 *  committed there; a non-isolated spawn's tree is committed by the spawner later, so the entry only
 *  has to be in its working file.
 *  Returns the failures — each naming the record and what is missing — and empty when the record is
 *  where it will be committed. A run that wrote nothing and re-opened nothing has nothing to check;
 *  its note says why. Never throws: it runs in an async close handler whose work is already
 *  committed, where a throw would be an unhandled rejection and no delivery at all. */
export function verifyWorkRecord(record: WorkRecord, mustBeCommitted: boolean): string[] {
	const expected = [...record.expected, ...record.entries];
	if (expected.length === 0) return [];
	const where = record.paths.join(", ") || record.cwd;
	try {
		const failures: string[] = [];

		const held = readRecordEntries(record);
		if (typeof held === "string") {
			failures.push(`record ${where} not readable in ${record.cwd}: ${held}`);
		} else {
			const missing = expected.filter((want) =>
				!held.some((got) => got.kind === want.kind
					&& Object.entries(want.keys).every(([k, v]) => got.keys?.[k] === v)));
			if (missing.length > 0) {
				failures.push(`record ${where} is missing ${missing.map(recordLabel).join(", ")}`);
			}
		}

		// The committed leg. `git diff --quiet HEAD` answers 0 for a path that is untracked or
		// ignored — exactly the record nobody commits — so the state is read from `status` instead,
		// which reports `??`, `!!`, and every uncommitted change to a tracked file.
		if (mustBeCommitted) {
			for (const file of record.paths) {
				const rel = path.relative(record.cwd, file);
				if (rel.startsWith("..") || path.isAbsolute(rel)) {
					failures.push(`record file ${file} is outside the committed tree ${record.cwd}`);
					continue;
				}
				const state = spawnSync("git", ["status", "--porcelain", "--ignored", "--", rel], {
					cwd: record.cwd, encoding: "utf8",
				});
				// The failure is read before the output: a git that never ran (no binary on PATH)
				// leaves `stdout` null, and reading it first reports a null dereference instead of
				// the state this arm exists to name.
				if (state.status !== 0 || state.error) {
					failures.push(`record file ${file} not checked: ${failureText(state)}`);
					continue;
				}
				const line = state.stdout.trim().split("\n")[0];
				if (line) failures.push(`record file ${file} is not committed in ${record.cwd}: ${line}`);
			}
		}
		return failures;
	} catch (e) {
		return [`record ${where} not verified: ${e instanceof Error ? e.message : String(e)}`];
	}
}
