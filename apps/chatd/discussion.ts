/**
 * Group discussion without reply storms (015/46, docs/design/chat.md § Group
 * discussion): the broadcast hold, and the three facts chatd reads from a
 * thread's own events. chatd keeps no state for any of them.
 */

import { mentionedIds, mentionedIn } from "./classify.ts";
import type { MatrixEvent } from "./matrix.ts";

/** A broadcast reaches each recipient after a random hold in this range. */
export const HOLD_MIN_MS = 5_000;
export const HOLD_MAX_MS = 30_000;

/** The hold of one broadcast for one recipient, uniform in `[HOLD_MIN_MS, HOLD_MAX_MS)`. */
export function drawHold(random: () => number = Math.random): number {
	return HOLD_MIN_MS + Math.floor(random() * (HOLD_MAX_MS - HOLD_MIN_MS));
}

/** A release that fails is tried again after another hold, this many times in all; then chatd drops the broadcast and says so in `#ops`. */
export const RELEASE_ATTEMPTS = 3;

/** Posts one session may make to a thread between restarts. */
export const POST_BUDGET = 2;

/** A thread as `Homeserver.thread` reads it: the root, then the replies oldest first. */
export interface ThreadEvents {
	root: MatrixEvent;
	replies: MatrixEvent[];
}

const isLedger = (e: MatrixEvent) => e.content["dev.pi.ledger"] === true;

/** An owner message or one from the thread's root author. A ledger is never a restart, even from the author. */
function isRestart(t: ThreadEvents, e: MatrixEvent, owner: string): boolean {
	return !isLedger(e) && (e.sender === owner || e.sender === t.root.sender);
}

/**
 * Whether `at` falls in a pause: the newest ledger at or before it is newer than the
 * newest restart at or before it. Read as of `at`, so a backlog replays the same
 * verdicts the live push gave.
 */
export function pausedAt(t: ThreadEvents, at: MatrixEvent, owner: string): boolean {
	let paused = false;
	for (const e of t.replies) {
		if (e.origin_server_ts > at.origin_server_ts) break;
		if (isLedger(e)) paused = true;
		else if (isRestart(t, e, owner)) paused = false;
	}
	return paused;
}

/** `sender`'s posts to the thread since its newest restart. A ledger is not a post against the budget. */
export function postsSinceRestart(t: ThreadEvents, sender: string, owner: string): number {
	let posts = 0;
	for (const e of t.replies) {
		if (isRestart(t, e, owner)) posts = 0;
		else if (e.sender === sender && !isLedger(e)) posts++;
	}
	return posts;
}

/**
 * The thread's scribe, the only session whose ledger is accepted: the session the root
 * addressed (arm 6's rule, so a bare `@name` counts; the owner is no session), else the
 * first replier that said "scribing" (015/46).
 */
export function isScribe(t: ThreadEvents, who: { userId: string; peer: string }, owner: string): boolean {
	const listed = mentionedIds(t.root);
	const named = listed.filter((u) => u !== owner);
	if (named.length > 0) return named.includes(who.userId);
	if (listed.length === 0 && mentionedIn(t.root, who.userId, who.peer)) return true;
	const first = t.replies.find((e) => /\bscribing\b/i.test(String(e.content.body ?? "")));
	return first?.sender === who.userId;
}

/**
 * The sessions that have answered `at`, the `@room` a wake chain is rooted at: the distinct
 * senders of the thread's replies after it, the asker and the non-sessions (`isSession`, so not
 * the owner) left out. A silent session posts nothing, so it does not count.
 */
export function chainPosters(t: ThreadEvents, at: MatrixEvent, isSession: (user: string) => boolean): number {
	let from = 0;
	if (at.event_id !== t.root.event_id) {
		from = t.replies.findIndex((e) => e.event_id === at.event_id) + 1;
		if (from === 0) throw new Error(`chatd: ${at.event_id} is not in the thread of ${t.root.event_id}`);
	}
	return new Set(t.replies.slice(from).filter((e) => e.sender !== at.sender && isSession(e.sender)).map((e) => e.sender)).size;
}

/** The label's counts: replies in the thread and the distinct senders of the root and its replies. */
export function threadSize(t: ThreadEvents): { replies: number; sessions: number } {
	return { replies: t.replies.length, sessions: new Set([t.root.sender, ...t.replies.map((e) => e.sender)]).size };
}
