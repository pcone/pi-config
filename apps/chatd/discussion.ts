/**
 * Group discussion without reply storms (015/46, docs/design/chat.md § Group
 * discussion): the broadcast hold, and the three facts chatd reads from a
 * thread's own events. chatd keeps no state for any of them.
 */

import type { MatrixEvent } from "./matrix.ts";

/** A broadcast reaches each recipient after a random hold in this range. */
export const HOLD_MIN_MS = 5_000;
export const HOLD_MAX_MS = 30_000;

/** The hold of one broadcast for one recipient, uniform in `[HOLD_MIN_MS, HOLD_MAX_MS)`. */
export function drawHold(random: () => number = Math.random): number {
	return HOLD_MIN_MS + Math.floor(random() * (HOLD_MAX_MS - HOLD_MIN_MS));
}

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
 * was addressed to, else the first replier that said "scribing" (015/46).
 */
export function isScribe(t: ThreadEvents, sender: string): boolean {
	const m = t.root.content["m.mentions"] as { user_ids?: unknown } | undefined;
	const addressed = Array.isArray(m?.user_ids) ? m.user_ids.filter((u): u is string => typeof u === "string") : [];
	if (addressed.length > 0) return addressed.includes(sender);
	const first = t.replies.find((e) => /\bscribing\b/i.test(String(e.content.body ?? "")));
	return first?.sender === sender;
}

/** The label's counts: replies in the thread and the distinct senders of the root and its replies. */
export function threadSize(t: ThreadEvents): { replies: number; sessions: number } {
	return { replies: t.replies.length, sessions: new Set([t.root.sender, ...t.replies.map((e) => e.sender)]).size };
}
