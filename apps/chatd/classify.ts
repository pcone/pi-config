/**
 * The push rule: one producer for "does this event reach this recipient now"
 * (docs/design/chat.md § classify). Every delivery path, live and backlog,
 * calls it; nothing queues an event `classify` did not push.
 */

import { type MatrixEvent, threadRootOf } from "./matrix.ts";

/**
 * What `classify` decides: a push is `direct`, or a broadcast the session takes as a follow-up
 * (docs/design/chat.md § Group discussion): `thread` (arm 8), which chatd holds, or `room`
 * (arm 9, `@room`), which its wake chain releases.
 */
export type Verdict = "direct" | "thread" | "room" | "digest" | "none";
/** The verdicts that push; a pushed event is rendered, queued and delivered with one. */
export type PushKind = Extract<Verdict, "direct" | "thread" | "room">;

/** The push kind a verdict carries; undefined for a verdict that pushes nothing. */
export function pushKindOf(v: Verdict): PushKind | undefined {
	return v === "direct" || v === "thread" || v === "room" ? v : undefined;
}

/** Arms 8 and 9: a push that never steers and whose label counts its thread (015/46). */
export function isBroadcast(kind: PushKind): boolean {
	return kind !== "direct";
}
export type PeerKind = "pi" | "claude" | "subagent" | "system";
export type Level = "all" | "mentions";

export interface Recipient {
	userId: string;
	/** The peer name, for the body-mention fallback. */
	peer: string;
	kind: PeerKind;
	/** The recipient's membership of the room now. */
	membership(room: string): "join" | "invite" | undefined;
	/** Whether the room is in the recipient's `m.direct`. */
	isDirect(room: string): boolean;
	/** The recipient's notification level for the room. */
	level(room: string): Level;
}

/** What `classify` needs of an event beyond the recipient: resolved by the caller, once per event, because `classify` is synchronous. */
export interface PushContext {
	/** The seats (peer names) the event's room pushes every message to: `pushAll` in `rooms.ts`. */
	pushAll: readonly string[];
	/** What arm 8 needs of a thread reply's thread; empty for an event that is no thread reply. */
	thread: ThreadContext;
}

export interface ThreadContext {
	/** The user ids of the root's sender and everyone who replied. */
	participants: ReadonlySet<string>;
	/** A ledger is newer than the newest restart as of the event: arm 8 pushes nothing (015/46). */
	paused: boolean;
}

/** An event in no room with a list and outside any thread. */
export const NO_PUSH_CONTEXT: PushContext = { pushAll: [], thread: { participants: new Set(), paused: false } };

function mentions(event: MatrixEvent): { userIds: string[]; room: boolean } {
	const m = event.content["m.mentions"] as { user_ids?: unknown; room?: unknown } | undefined;
	const userIds = Array.isArray(m?.user_ids) ? m.user_ids.filter((u): u is string => typeof u === "string") : [];
	return { userIds, room: m?.room === true };
}

export function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `@name` as a token: not inside a longer name or address. */
export function bodyMentions(body: string, token: string): boolean {
	// A trailing `.` ends a sentence, not the name: `@foo.` mentions foo.
	return new RegExp(`(^|[^A-Za-z0-9._@-])${escapeRegExp(token)}(?![A-Za-z0-9_-])(?!\\.[A-Za-z0-9_-])`).test(body);
}

/** The user ids `m.mentions` names; empty when it names none, and then a body's `@name` counts (`mentionedIn`). */
export function mentionedIds(event: MatrixEvent): string[] {
	return mentions(event).userIds;
}

/** Arm 6's rule, for the session `userId`, named `peer`: `m.mentions.user_ids` when it lists any, else its user id or `@<peer>` as a token in the body. */
export function mentionedIn(event: MatrixEvent, userId: string, peer: string): boolean {
	const ids = mentionedIds(event);
	if (ids.length > 0) return ids.includes(userId);
	const body = typeof event.content.body === "string" ? event.content.body : "";
	return body.includes(userId) || bodyMentions(body, `@${peer}`);
}

function mentioned(event: MatrixEvent, r: Recipient): boolean {
	return mentionedIn(event, r.userId, r.peer);
}

/**
 * The arms before the thread arm. A verdict ends it; `thread` means the event is a thread
 * reply that only its thread's participants can push; `later` leaves the later arms to decide.
 */
function early(event: MatrixEvent, room: string, r: Recipient, pushAll: readonly string[]): "direct" | "none" | "thread" | "later" {
	if (event.sender === r.userId) return "none";
	if (event.type === "m.room.encrypted") return "none";
	// An invite pushes while the recipient still holds it: one chatd joined on its
	// behalf (a DM, a subagent's) is no news, and the room's messages push instead.
	if (event.type === "m.room.member") {
		const invite = event.state_key === r.userId && event.content.membership === "invite";
		return invite && r.membership(room) === "invite" ? "direct" : "none";
	}
	// Room state and other non-message events carry no text for a session.
	if (event.type !== "m.room.message") return "none";
	if (r.isDirect(room)) return "direct";
	if (mentioned(event, r)) return "direct";
	// Before the subagent arm: a seat a room pushes everything to, and a thread's participants, are pushed whatever their kind.
	if (pushAll.includes(r.peer)) return "direct";
	return threadRootOf(event.content) !== undefined ? "thread" : "later";
}

/** Whether `classify` needs the thread's participants for this recipient: the caller reads them only then (a lookup costs two homeserver calls). */
export function reachesThreadArm(event: MatrixEvent, room: string, r: Recipient, pushAll: readonly string[]): boolean {
	return early(event, room, r, pushAll) === "thread";
}

export function classify(event: MatrixEvent, room: string, r: Recipient, ctx: PushContext): Verdict {
	const verdict = early(event, room, r, ctx.pushAll);
	if (verdict === "thread") {
		if (ctx.thread.participants.size === 0) throw new Error(`classify: thread reply ${event.event_id} has no resolved participants`);
		// A paused thread pushes nothing by this arm: the later arms decide.
		if (ctx.thread.participants.has(r.userId) && !ctx.thread.paused) return "thread";
	} else if (verdict !== "later") return verdict;
	if (mentions(event).room && r.kind !== "subagent") return "room";
	if (r.kind === "subagent") return "none";
	return r.level(room) === "all" ? "digest" : "none";
}
