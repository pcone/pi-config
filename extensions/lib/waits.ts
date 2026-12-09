/**
 * Where a session's pending waits live, and what they decide.
 *
 * A wait is state, not prose: a seat holding for the owner's ruling, a restart,
 * a peer's reply or a subagent it must gate records it here, and a checkpoint
 * continues unless a lane wait is pending (decision checkpoint/003, narrowed by
 * sessions/007: an item wait blocks its item, not the lane). The
 * incident this replaces: a seat replied RESTARTABLE, checkpointed with
 * `continue: true`, and its 4 kB `nextSteps` never mentioned the restart, so the
 * follow-up started new work a minute after compaction. Nothing here reads
 * prompt text.
 *
 * Two kinds. Manual waits are persisted as a full snapshot on the session
 * branch, so they survive compaction and a restart; only
 * `wait_for({ clear: true })` drops one, because a waiting seat still answers
 * mail and goes back to waiting. Derived waits are computed by the feature that
 * owns the state (a running child, an unanswered `expectReply`) and clear when
 * that source ends.
 *
 * The continuation rule and the kickoff prompt live here for the same reason:
 * one rule, one assembly site, so an arm cannot be dropped at a second call.
 *
 * Design: docs/design/checkpoint-waits.md.
 */

import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";

/** What a session is holding for. */
export type WaitKind = "owner" | "peer" | "restart" | "subagent" | "other";

export const WAIT_KINDS: readonly WaitKind[] = ["owner", "peer", "restart", "subagent", "other"];

/** What a wait stops: every item of the lane, or the one item it names. */
export type WaitScope = { kind: "lane" } | { kind: "item"; item: string };

export type WaitScopeKind = WaitScope["kind"];

/**
 * The one answer to "may this kind be lane-wide". `allowed` is what a manual
 * wait may carry; `unscoped` is what a derived wait, or a snapshot written
 * before scopes, takes. `owner` is item-only because an owner question suspends
 * its item and nothing else (decision sessions/006); `restart` and `subagent`
 * change or gate the whole session. A running child and an unanswered
 * `expectReply` stay lane waits (decision checkpoint/003).
 */
export const WAIT_SCOPES: Record<WaitKind, { allowed: readonly WaitScopeKind[]; unscoped: WaitScopeKind }> = {
	owner: { allowed: ["item"], unscoped: "item" },
	restart: { allowed: ["lane"], unscoped: "lane" },
	subagent: { allowed: ["lane"], unscoped: "lane" },
	peer: { allowed: ["lane", "item"], unscoped: "lane" },
	other: { allowed: ["lane", "item"], unscoped: "lane" },
};

/** The `customType` of the snapshot entry and of the injected kickoff message. */
export const WAIT_ENTRY_TYPE = "checkpoint-wait";

/** The wait sentence the checkpoint tools and `wait_for` share. */
export const WAIT_USE_HINT =
	"A wait you are holding for is carried into that prompt; record it with `wait_for` when nothing else can see it. " +
	"Held requests wait in the gate, so a hold is not a wait: `spend-pace status` says whether one is on. " +
	"Name the item a wait blocks (`blocks`); use `lane` only when nothing can start.";

/**
 * A pending wait. `manual` waits are persisted and cleared only through
 * `wait_for({ clear: true })`; `derived` ones are computed from their source
 * and clear when it ends.
 */
export interface Wait {
	/** Stable within a session: manual waits carry a uuid, derived ones `<source>:<key>`. */
	id: string;
	kind: WaitKind;
	/** One line the model reads at kickoff: who or what the session holds for. */
	reason: string;
	/** Epoch ms the wait started; null when its source recorded no start time. */
	since: number | null;
	source: "manual" | "derived";
	/** What the wait stops; its kind's `WAIT_SCOPES` row says which scopes are allowed. */
	scope: WaitScope;
}

/** What a derived source returns: the scope is the kind's `unscoped` one, stamped by `pendingWaits`. */
export type DerivedWait = Omit<Wait, "scope">;

// ---------------------------------------------------------------------------
// Persistence (manual waits)
// ---------------------------------------------------------------------------

/** The snapshot entry's payload. */
interface WaitSnapshot {
	waits: Wait[];
}

/** Where the manual waits live: the session's own branch. */
export interface WaitHost {
	/** The active branch — branch-aware, so an abandoned branch's snapshot is not read. */
	branch(): readonly unknown[];
	/** Append the full manual-wait snapshot (invisible to the model). */
	persist(waits: readonly Wait[]): void;
}

/** A wait as stored: a snapshot written before scopes has none. */
type StoredWait = Omit<Wait, "scope"> & { scope?: WaitScope };

/** The table check, shared by `addManualWait` and snapshot replay. Throws naming the problem. */
function assertScopeAllowed(kind: WaitKind, scope: WaitScope): void {
	if (!WAIT_SCOPES[kind].allowed.includes(scope.kind)) {
		throw new Error(
			`the ${kind} kind cannot be ${scope.kind === "lane" ? "lane-wide" : "item-scoped"} ` +
				`(allowed: ${WAIT_SCOPES[kind].allowed.join(", ")})`,
		);
	}
	if (scope.kind === "item" && scope.item.trim().length === 0) throw new Error(`an item wait needs an item label`);
}

function isScope(value: unknown): value is WaitScope {
	if (typeof value !== "object" || value === null) return false;
	const s = value as Record<string, unknown>;
	return s.kind === "lane" || (s.kind === "item" && typeof s.item === "string");
}

function isStoredWait(value: unknown): value is StoredWait {
	if (typeof value !== "object" || value === null) return false;
	const w = value as Record<string, unknown>;
	if (
		!(
			typeof w.id === "string" &&
			w.id.length > 0 &&
			typeof w.kind === "string" &&
			(WAIT_KINDS as readonly string[]).includes(w.kind) &&
			typeof w.reason === "string" &&
			(w.since === null || typeof w.since === "number") &&
			(w.source === "manual" || w.source === "derived")
		)
	) {
		return false;
	}
	return w.scope === undefined || isScope(w.scope);
}

/**
 * The scope a wait takes when its source states none: the kind's `unscoped` row.
 * An item scope takes the wait's own reason as its label, the only label a wait
 * from before scopes (or a derived one) carried.
 */
function unscopedScope(kind: WaitKind, reason: string): WaitScope {
	if (WAIT_SCOPES[kind].unscoped === "lane") return { kind: "lane" };
	if (reason.trim().length === 0) throw new Error(`the ${kind} kind is item-scoped by default and has no reason to label its item`);
	return { kind: "item", item: reason };
}

/**
 * Manual waits from the last snapshot on the branch.
 *
 * Full snapshots rather than deltas: replay takes the last one, so an
 * overwritten or lost entry costs nothing. A malformed snapshot is our own
 * write going wrong, so it throws naming the entry instead of reading as
 * "nothing is pending" — the one answer that starts work.
 */
export function manualWaits(branch: readonly unknown[]): Wait[] {
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i] as { type?: unknown; customType?: unknown; id?: unknown; data?: unknown };
		if (entry?.type !== "custom" || entry.customType !== WAIT_ENTRY_TYPE) continue;
		const waits = (entry.data as Partial<WaitSnapshot> | undefined)?.waits;
		const malformed = (why: string) =>
			new Error(`Malformed ${WAIT_ENTRY_TYPE} snapshot (entry ${String(entry.id)}): ${why}`);
		if (!Array.isArray(waits) || !waits.every(isStoredWait)) throw malformed("expected { waits: Wait[] }");
		return waits.map((wait) => {
			try {
				if (wait.scope === undefined) return { ...wait, scope: unscopedScope(wait.kind, wait.reason) };
				assertScopeAllowed(wait.kind, wait.scope);
				return { ...wait, scope: wait.scope };
			} catch (err) {
				throw malformed(`wait ${wait.id}: ${err instanceof Error ? err.message : String(err)}`);
			}
		});
	}
	return [];
}

/**
 * Add a manual wait. The snapshot is the only copy: callers read the pending
 * set back through `pendingWaits`, so there is no second in-process truth.
 */
export function addManualWait(
	host: WaitHost,
	input: { reason: string; scope: WaitScope; kind?: WaitKind; now?: number },
): void {
	const reason = input.reason.trim();
	if (reason.length === 0) {
		throw new Error("wait_for: `reason` must say what the session is waiting for");
	}
	const kind = input.kind ?? "other";
	try {
		assertScopeAllowed(kind, input.scope);
	} catch (err) {
		throw new Error(`wait_for: ${err instanceof Error ? err.message : String(err)}`);
	}
	const wait: Wait = {
		id: randomUUID(),
		kind,
		reason,
		since: input.now ?? Date.now(),
		source: "manual",
		scope: input.scope.kind === "item" ? { kind: "item", item: input.scope.item.trim() } : input.scope,
	};
	host.persist([...manualWaits(host.branch()), wait]);
}

/** The scope a `wait_for` call asks for: exactly one of `blocks` (an item label) and `lane: true`. */
export function scopeFromParams(params: { blocks?: string; lane?: boolean }): WaitScope {
	const item = params.blocks;
	if (item !== undefined && params.lane) {
		throw new Error("wait_for: pass `blocks` or `lane: true`, not both");
	}
	if (item !== undefined) return { kind: "item", item };
	if (params.lane) return { kind: "lane" };
	throw new Error("wait_for: pass `blocks` (the item the wait blocks) or `lane: true` (nothing can start)");
}

/** Drop one manual wait by id, or all of them. */
export function clearManualWaits(host: WaitHost, id?: string): void {
	const waits = manualWaits(host.branch());
	if (id === undefined) {
		if (waits.length > 0) host.persist([]);
		return;
	}
	const kept = waits.filter((wait) => wait.id !== id);
	if (kept.length === waits.length) {
		const pending = waits.map((wait) => wait.id).join(", ") || "none";
		throw new Error(`wait_for: no manual wait with id ${id} (manual waits pending: ${pending})`);
	}
	host.persist(kept);
}

// ---------------------------------------------------------------------------
// Derived waits
// ---------------------------------------------------------------------------

/** What a source may need to scope its answer. */
export interface WaitCollection {
	/** This session's id, for a source whose state is keyed by session. */
	sessionId?: string;
}

/**
 * A feature that derives waits from its own state. Registered by the feature
 * that owns the state, so nothing here imports across features.
 */
export interface WaitSource {
	/** Stable id. Re-registering under the same id replaces the source (reload, second instance). */
	id: string;
	/** The waits this source currently implies. Called on demand; must not persist anything. */
	collect(input: WaitCollection): DerivedWait[];
}

// The registry lives on globalThis so two extension entry points that load
// this module through different specifiers (and a reload that re-evaluates
// them) still see one set of sources. Module-level state would fork it.
const REGISTRY_KEY = "__pi_wait_sources_v1__";
const globals = globalThis as Record<string, unknown>;
const sources = (globals[REGISTRY_KEY] ??= new Map<string, WaitSource>()) as Map<string, WaitSource>;

/** Register a derived-wait source. */
export function registerWaitSource(source: WaitSource): void {
	sources.set(source.id, source);
}

/** @internal test hook — forget every registered source. */
export function _testClearWaitSources(): void {
	sources.clear();
}

/** Manual waits plus every derived wait, in registration order. */
export function pendingWaits(host: WaitHost, input: WaitCollection = {}): Wait[] {
	const waits = [...manualWaits(host.branch())];
	for (const source of sources.values()) {
		for (const wait of source.collect(input)) waits.push({ ...wait, scope: unscopedScope(wait.kind, wait.reason) });
	}
	return waits;
}

// ---------------------------------------------------------------------------
// Continuation
// ---------------------------------------------------------------------------

export type ContinuationOutcome = "explicit-continue" | "explicit-stop" | "no-wait" | "wait-pending";

/** What the checkpoint will do next, and which arm decided it. */
export interface Continuation {
	doContinue: boolean;
	outcome: ContinuationOutcome;
}

type ItemWait = Wait & { scope: { kind: "item"; item: string } };

function isLaneWait(wait: Wait): boolean {
	return wait.scope.kind === "lane";
}

/**
 * The continuation rule, in one place. `continue` left unset continues unless
 * a lane wait is pending; an item wait blocks its item and never the lane. An
 * explicit `true` or `false` overrides. Prompt text is never consulted — the
 * wait is state or it does not exist.
 */
export function resolveContinuation(requested: boolean | undefined, waits: readonly Wait[]): Continuation {
	if (requested !== undefined) {
		return { doContinue: requested, outcome: requested ? "explicit-continue" : "explicit-stop" };
	}
	return waits.some(isLaneWait)
		? { doContinue: false, outcome: "wait-pending" }
		: { doContinue: true, outcome: "no-wait" };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** `kind — reason`, the shape every surface uses. */
export function waitLine(wait: Wait): string {
	return `${wait.kind} — ${wait.reason}`;
}

/** The labels of the items the pending item waits block, in order, each once. */
function blockedItems(waits: readonly Wait[]): string[] {
	return [...new Set(waits.flatMap((wait) => (wait.scope.kind === "item" ? [wait.scope.item] : [])))];
}

/**
 * The resolved outcome, as the checkpoint tool result states it. An item wait
 * does not stop the checkpoint, so a continuing outcome names the items it blocks.
 */
export function outcomeLabel(continuation: Continuation, waits: readonly Wait[]): string {
	const items = blockedItems(waits);
	const blocked = items.length > 0 ? `blocked items: ${items.join(", ")}` : "";
	switch (continuation.outcome) {
		case "explicit-continue":
			if (waits.some(isLaneWait)) return "continuing anyway (continue: true overrides the wait)";
			return blocked ? `continuing (continue: true; ${blocked})` : "continuing (continue: true)";
		case "explicit-stop":
			return "not continuing (continue: false)";
		case "wait-pending":
			return "not continuing";
		case "no-wait":
			return blocked ? `continuing (${blocked})` : "continuing";
	}
}

/**
 * `1 wait pending: peer — reply from bug-triage → not continuing`. A pending
 * item wait does not stop the checkpoint, so its outcome names the blocked items.
 */
export function describePending(waits: readonly Wait[], continuation: Continuation): string {
	const count = waits.length;
	const head = count === 0 ? "No wait pending" : count === 1 ? "1 wait pending" : `${count} waits pending`;
	const list = count === 0 ? "" : `: ${waits.map(waitLine).join("; ")}`;
	return `${head}${list} → ${outcomeLabel(continuation, waits)}`;
}

/** The `wait_for` tool result: every pending wait, with the ids that clear it. */
export function renderWaitList(waits: readonly Wait[]): string {
	if (waits.length === 0) {
		return "No waits pending. The next checkpoint continues unless you pass `continue: false`.";
	}
	const lines = [`${waits.length} wait${waits.length === 1 ? "" : "s"} pending:`];
	for (const wait of waits) {
		const since = wait.since === null ? "" : `, since ${new Date(wait.since).toISOString()}`;
		const scope = wait.scope.kind === "lane" ? "lane" : `item ${wait.scope.item}`;
		lines.push(`  - ${waitLine(wait)} (${wait.source}, ${scope}${since}) [id ${wait.id}]`);
	}
	lines.push(
		(waits.some(isLaneWait)
			? "Leaving `continue` unset stops the next checkpoint: a lane wait is pending. "
			: "Leaving `continue` unset continues: item waits block their items, not the lane. ") +
			`Clear a manual wait with wait_for({ clear: true${waits.some((w) => w.source === "manual") ? ', id: "<id>"' : ""} }); ` +
			"a derived wait clears when its source ends. An inbound message does not clear a manual wait; " +
			"a peer wait ends on a reply to the asking message, or on a DM from that peer sent after it.",
	);
	return lines.join("\n");
}

/**
 * The kickoff's wait section, which opens the prompt. A seat that restarted or
 * resumed with a wait still pending reads it before its own next steps.
 */
export function waitKickoff(waits: readonly Wait[]): string {
	if (waits.length === 0) return "";
	const lane = waits.filter(isLaneWait);
	const items = waits.filter((wait): wait is ItemWait => wait.scope.kind === "item");
	const lines: string[] = [];
	lane.forEach((wait, i) => lines.push(`${i === 0 ? "WAITING ON" : "ALSO WAITING ON"}: ${waitLine(wait)}`));
	for (const wait of items) lines.push(`BLOCKED ITEM ${wait.scope.item}: ${waitLine(wait)}`);
	const rules: string[] = [];
	if (lane.length > 0) rules.push("Start nothing else. Answer what arrives.");
	if (items.length > 0) {
		rules.push(
			"Start nothing that depends on a blocked item. " +
				"Take the next unblocked item from your seat file and queue.",
		);
	}
	rules.push("A manual wait clears only through wait_for({ clear: true }); a derived wait clears when its source ends.");
	lines.push(rules.join(" "));
	if (waits.some((wait) => wait.source === "manual")) {
		lines.push("If what you waited for has already happened, clear the wait with wait_for({ clear: true }) and carry on.");
	}
	return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Surface
// ---------------------------------------------------------------------------

/** The wait store's host: this session's branch, written as an invisible snapshot entry. */
export function waitHost(pi: ExtensionAPI, ctx: ExtensionContext): WaitHost {
	return {
		branch: () => ctx.sessionManager.getBranch(),
		persist: (waits) => pi.appendEntry(WAIT_ENTRY_TYPE, { waits }),
	};
}

/** What the sources need to scope their answer to this session. */
export function waitCollection(ctx: ExtensionContext): WaitCollection {
	return { sessionId: ctx.sessionManager.getSessionId() };
}

/** Waits to announce at the first agent start of this session. */
let kickoffPending: Wait[] | null = null;

/**
 * The `wait_for` kind enum, derived from the one list of kinds so the schema
 * and the snapshot validator cannot drift apart.
 */
const KIND_SCHEMA = Type.Union(
	WAIT_KINDS.map((kind) => Type.Literal(kind)) as TSchema[],
	{ description: "Who or what the wait is on. Default: other." },
);

/**
 * The scope each kind may take, as the `wait_for` description states it. Read
 * from `WAIT_SCOPES` at registration, so the text cannot drift from the table.
 */
export function scopeRules(): string {
	const rules = WAIT_KINDS.map((kind) => {
		const params = WAIT_SCOPES[kind].allowed.map((scope) => (scope === "lane" ? "`lane: true`" : "`blocks`"));
		return `${kind}: ${params.join(" or ")}`;
	});
	return `Allowed scope by kind: ${rules.join("; ")}.`;
}

/**
 * Register the wait surface: the `wait_for` tool, and the announcement a
 * restart owes a seat that is still holding.
 *
 * The tool rather than a `wait: true` checkpoint flag (decision checkpoint/003)
 * because a wait has to exist before the checkpoint that carries it: a seat
 * told "hold, I'll restart you" has not necessarily checkpointed yet.
 *
 * `wait_for` rather than `wait`: pi already ships a `wait` tool that collects
 * subagent results, and two tools with one name is a trap for the model.
 */
export function registerWaitSurface(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "wait_for",
		label: "Wait For",
		description:
			"Record what this session is waiting for. Say what it stops: `blocks` names the one item, and the checkpoint still " +
			"continues on the rest; `lane: true` stops the whole lane, so the next checkpoint does not continue on its own " +
			"(`continue` left unset there). An explicit `continue: true` still overrides a lane wait. " +
			`${scopeRules()} ` +
			"Running subagents and unanswered expectReply sends are already waits, so record what nothing else can see: " +
			"the owner's ruling, a restart, a handoff. " +
			"Clear it with `{ clear: true }` once the thing you waited for has happened. An inbound message does not clear a " +
			"manual wait (a peer wait ends on a reply to the asking message, or on a DM from that peer sent after it), so answer what arrives and go back to waiting. " +
			WAIT_USE_HINT,
		parameters: Type.Object({
			reason: Type.Optional(
				Type.String({
					description:
						"What the session is waiting for, in one line: \"the owner's ruling on the retry policy\", " +
						"\"restart to pick up the new extension\", \"reply from bug-triage\".",
				}),
			),
			kind: Type.Optional(KIND_SCHEMA),
			blocks: Type.Optional(
				Type.String({
					description:
						"The item this wait blocks, as your seat file or the registry names it (a row id or work-order stem). " +
						"Work on every other item goes on. Pass this or `lane`, not both.",
				}),
			),
			lane: Type.Optional(
				Type.Boolean({
					description: "The wait stops the whole lane: nothing can start. Pass this or `blocks`, not both.",
				}),
			),
			clear: Type.Optional(
				Type.Boolean({
					description:
						"Drop manual waits instead of adding one. Clearing is the only way a manual wait ends; mail does not.",
				}),
			),
			id: Type.Optional(
				Type.String({
					description: "With clear: drop only the manual wait with this id. Omit to drop all of them.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const host = waitHost(pi, ctx);
			try {
				if (params.clear) clearManualWaits(host, params.id);
				else {
					addManualWait(host, {
						reason: params.reason ?? "",
						kind: params.kind as WaitKind | undefined,
						scope: scopeFromParams(params),
					});
				}
			} catch (err) {
				return {
					content: [
						{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` },
					],
					isError: true,
				};
			}
			return {
				content: [
					{ type: "text" as const, text: renderWaitList(pendingWaits(host, waitCollection(ctx))) },
				],
			};
		},
	});

	// A restart or /resume starts with no memory of what this seat held for, and
	// compaction is not the only thing that discards that. The snapshot comes
	// back from the branch, and the first turn of the session opens with it, so
	// the seat learns it is holding before it works.
	pi.on("session_start", (_event, ctx) => {
		const waits = pendingWaits(waitHost(pi, ctx), waitCollection(ctx));
		kickoffPending = waits.length > 0 ? waits : null;
	});

	// Injected before the first turn's model call as a hidden custom message:
	// nothing here starts a turn of its own (mail is not held; decision
	// checkpoint/003, owner 2026-11-02).
	pi.on("before_agent_start", () => {
		if (!kickoffPending) return;
		const content = waitKickoff(kickoffPending);
		kickoffPending = null;
		return { message: { customType: WAIT_ENTRY_TYPE, content, display: false } };
	});
}

// ---------------------------------------------------------------------------
// Kickoff
// ---------------------------------------------------------------------------

/** The pieces of a kickoff prompt, in the order the next window reads them. */
export interface KickoffParts {
	/** Context carried forward ahead of the prompt (a file snapshot, a fork's injection). */
	context?: string;
	/** The prompt itself: `nextSteps`, or the default. */
	next: string;
	/** Trailing lines, e.g. the archive path. */
	trailing?: readonly string[];
}

/** Assemble the kickoff prompt: the one assembly site both callers use. */
export function composeKickoff(parts: KickoffParts, waits: readonly Wait[]): string {
	return [waitKickoff(waits), parts.context, parts.next, ...(parts.trailing ?? [])]
		.filter((part): part is string => typeof part === "string" && part.length > 0)
		.join("\n\n");
}

/**
 * Send the kickoff prompt. The caller owns delivery (`deliverAs` for a
 * compaction follow-up, the new session's own sender for a fork); this owns
 * composition, so the two paths cannot drift apart.
 */
export async function sendKickoff(input: {
	parts: KickoffParts;
	waits: readonly Wait[];
	send: (text: string) => void | Promise<void>;
}): Promise<string> {
	const text = composeKickoff(input.parts, input.waits);
	await input.send(text);
	return text;
}
