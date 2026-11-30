/**
 * The socket protocol between chatd and its local clients (docs/design/chat.md
 * § Socket protocol): JSON lines. A request is `{id, verb, ...params}`; its
 * answer is `{id, ok: true, result}` or `{id, ok: false, error, code?}`.
 * chatd also sends `{push: Pushed}` to a pi or subagent connection.
 */

export type ClientKind = "pi" | "claude" | "subagent";

export interface Hello {
	/** The peer name. With `register: false`, optional when `session` finds the registration. */
	peer?: string;
	kind: ClientKind;
	/**
	 * The session id: the presence status and `dev.pi.session`. With `register:
	 * false` and no `peer`, it finds a Claude registration (the session-end and
	 * notification hooks do not know the session's name).
	 */
	session?: string;
	/** A pi session's log file, when it has one: `dev.pi.session_file`. */
	sessionFile?: string;
	cwd: string;
	model?: string;
	claudePid?: number;
	/** A scripted or RPC pi session's own pid (015/41): an unnamed one is finished when this process has exited. */
	pid?: number;
	/**
	 * False: attach to an existing registration only, found by `peer`, else by
	 * `session` (every CLI subcommand but the registering hooks). A `register`
	 * hello for a Claude session already registered under another name ends that
	 * registration (`/rename`).
	 */
	register?: boolean;
}

/** A pushed event as a client renders it. */
export interface Pushed {
	event_id: string;
	room_id: string;
	/** `#alias`, the room's name, or its id. */
	room: string;
	direct: boolean;
	/** A peer name, `owner`, `system`, or a foreign user id. */
	sender: string;
	what: "message" | "invite";
	body: string;
	expectReply: boolean;
	delivery: "steer" | "followUp";
	replyTo?: string;
	/** The root's event id, when the message is a reply inside a thread. */
	thread?: string;
	/** Set on a broadcast push (a thread reply to its participants, or an `@room`): the thread's size when chatd released it to the session (015/46). */
	broadcast?: { replies: number; sessions: number };
	ts: number;
}

/** What `read` shows of a thread in place of its replies (015/43). */
export interface ThreadSummary {
	replies: number;
	/** Distinct senders of the root and its replies. */
	participants: number;
	/** The newest reply's time. */
	last: number;
}

export interface ReadResult {
	room: string;
	/** The room's messages with thread replies left out, or a thread's root followed by its replies. */
	events: Pushed[];
	/** A thread's summary by its root's event id, for each thread root in `events` of a room read; empty when one thread was expanded. */
	threads: Record<string, ThreadSummary>;
}

export interface HelloResult {
	peer: string;
	userId: string;
	displayName: string;
	/** The registration's session id: a client that attached by name needs it to register again. */
	session: string;
	/** `dev.pi.last_correspondent` on the puppet: the model-error mail's recipient (decision external-tools/008). */
	lastCorrespondent?: string;
	/** `dev.pi.autoreply` on the puppet; on unless the session turned it off. */
	autoreply: boolean;
	/** The name this hello's Claude session was registered under until now (`/rename`). */
	renamedFrom?: string;
}

export interface PeerEntry {
	name: string;
	kind: string;
	online: boolean;
	displayName: string;
	/** The session id (the presence status). */
	session: string;
	/** The session's log, when it has one. */
	sessionFile?: string;
	cwd: string;
	/** pi and subagent sessions: whether reply requests are answered automatically. */
	autoreply?: boolean;
}

/** Where a peer's work can be read: its session log, else its cwd. */
export function whereToRead(p: { sessionFile?: string; cwd?: string; session?: string }): string {
	return p.sessionFile || p.cwd || p.session || "";
}

/**
 * How a pushed event is labelled for a session, one rule for the pi injection
 * and the CLI's output: `[owner, $event]` in a DM, `[peer:<name> in #room,
 * $event]` in a room, `, thread $root` after the event id inside a thread, and
 * `, broadcast, <n> replies from <m> sessions` last on a broadcast (015/46).
 * The event id is what a reply names (`send --thread`). An invite has none a
 * reply could use, so it reads `[who]`.
 */
export function mailLabel(p: Pushed): string {
	const who = p.sender === "owner" ? "owner" : `peer:${p.sender}`;
	if (p.what === "invite") return `[${who}]`;
	const parts = [p.direct ? who : `${who} in ${p.room}`, p.event_id];
	if (p.thread !== undefined) parts.push(`thread ${p.thread}`);
	if (p.broadcast) parts.push(`broadcast, ${count(p.broadcast.replies, "reply", "replies")} from ${count(p.broadcast.sessions, "session", "sessions")}`);
	return `[${parts.join(", ")}]`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Pushed events grouped for delivery, in order of each group's first event: the broadcasts of
 * one thread (or one room, outside threads) form one group, and every other event is its own.
 * A direct push, and a broadcast that asks for a reply (its answer is matched to its own text),
 * keep their place: they close every open group, so nothing moves across them.
 */
export function deliveryGroups(events: Pushed[]): Pushed[][] {
	const groups: Pushed[][] = [];
	let open = new Map<string, Pushed[]>();
	for (const p of events) {
		if (!p.broadcast || p.expectReply) {
			groups.push([p]);
			open = new Map();
			continue;
		}
		const key = `${p.room_id} ${p.thread ?? ""}`;
		const group = open.get(key);
		if (group) group.push(p);
		else {
			const fresh = [p];
			open.set(key, fresh);
			groups.push(fresh);
		}
	}
	return groups;
}

/** The lines `read` prints, one rule for the CLI and the pi tool: a transcript line per event, and under a thread root its summary. */
export function readLines(r: ReadResult): string[] {
	const n = count;
	const lines: string[] = [];
	for (const e of r.events) {
		lines.push(`${new Date(e.ts).toISOString()} ${e.sender}: ${e.body} [${e.event_id}]`);
		const t = r.threads[e.event_id];
		if (t) lines.push(`  thread: ${n(t.replies, "reply", "replies")}, ${n(t.participants, "participant", "participants")}, last ${new Date(t.last).toISOString()}`);
	}
	return lines;
}

export type WaitResult =
	| { outcome: "reply"; reply: Pushed; events: Pushed[] }
	| { outcome: "offline"; target: string }
	| { outcome: "checkin"; target: string; status: string };

export interface AckResult {
	acked: string[];
	/** Ids not pending: acked before (a retried batch, a lost answer) or never pushed. */
	already: string[];
}

/** Error codes a client branches on. */
export type ErrorCode = "offline" | "unknown-peer" | "watch-live" | "gone" | "refused" | "invalid" | "homeserver";

export class ChatError extends Error {
	constructor(
		message: string,
		readonly code: ErrorCode = "invalid",
	) {
		super(message);
	}
}

/** Waiting notification types a Notification hook forwards (015/34). `idle_prompt` is not one (owner 2026-12-01): it fires after every turn. */
export const WAITING_TYPES = ["permission_prompt", "elicitation_dialog"] as const;

/** What `send` answers. `thread` is the root of the thread the message was posted in, when it was. */
export interface SendResult {
	event_id: string;
	room: string;
	to: string;
	online?: boolean;
	thread?: string;
	/** The "replied in" DM to a DM question answered in a room (015/47). */
	pointer?: string;
}
