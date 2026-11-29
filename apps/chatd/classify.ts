/**
 * The push rule: one producer for "does this event reach this recipient now"
 * (docs/design/chat.md § classify). Every delivery path, live and backlog,
 * calls it; nothing queues an event `classify` did not push.
 */

import { type MatrixEvent, threadRootOf } from "./matrix.ts";

export type Verdict = "push" | "digest" | "none";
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
	/** The user ids of a thread reply's thread: the root's sender and everyone who replied. Empty for an event that is no thread reply. */
	threadParticipants: ReadonlySet<string>;
}

/** An event in no room with a list and outside any thread. */
export const NO_PUSH_CONTEXT: PushContext = { pushAll: [], threadParticipants: new Set() };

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

function mentioned(event: MatrixEvent, r: Recipient): boolean {
	const { userIds } = mentions(event);
	if (userIds.length > 0) return userIds.includes(r.userId);
	const body = typeof event.content.body === "string" ? event.content.body : "";
	return body.includes(r.userId) || bodyMentions(body, `@${r.peer}`);
}

/**
 * The arms before the thread arm. A verdict ends it; `thread` means the event is a thread
 * reply that only its thread's participants can push; `later` leaves the later arms to decide.
 */
function early(event: MatrixEvent, room: string, r: Recipient, pushAll: readonly string[]): Verdict | "thread" | "later" {
	if (event.sender === r.userId) return "none";
	if (event.type === "m.room.encrypted") return "none";
	// An invite pushes while the recipient still holds it: one chatd joined on its
	// behalf (a DM, a subagent's) is no news, and the room's messages push instead.
	if (event.type === "m.room.member") {
		const invite = event.state_key === r.userId && event.content.membership === "invite";
		return invite && r.membership(room) === "invite" ? "push" : "none";
	}
	// Room state and other non-message events carry no text for a session.
	if (event.type !== "m.room.message") return "none";
	if (r.isDirect(room)) return "push";
	if (mentioned(event, r)) return "push";
	// Before the subagent arm: a seat a room pushes everything to, and a thread's participants, are pushed whatever their kind.
	if (pushAll.includes(r.peer)) return "push";
	return threadRootOf(event.content) !== undefined ? "thread" : "later";
}

/** Whether `classify` needs the thread's participants for this recipient: the caller reads them only then (a lookup costs two homeserver calls). */
export function reachesThreadArm(event: MatrixEvent, room: string, r: Recipient, pushAll: readonly string[]): boolean {
	return early(event, room, r, pushAll) === "thread";
}

export function classify(event: MatrixEvent, room: string, r: Recipient, ctx: PushContext): Verdict {
	const verdict = early(event, room, r, ctx.pushAll);
	if (verdict === "thread") {
		if (ctx.threadParticipants.size === 0) throw new Error(`classify: thread reply ${event.event_id} has no resolved participants`);
		if (ctx.threadParticipants.has(r.userId)) return "push";
	} else if (verdict !== "later") return verdict;
	if (mentions(event).room && r.kind !== "subagent") return "push";
	if (r.kind === "subagent") return "none";
	return r.level(room) === "all" ? "digest" : "none";
}
