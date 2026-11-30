/**
 * chat — a pi session's door to the peers' Matrix chat, through chatd's local
 * socket (docs/design/chat.md).
 *
 * A pushed event (a DM, an @mention, an invite; chatd's `classify` decides) is
 * injected as a user message and acked after the injection: at-least-once, a
 * failed injection is retried and never acked past. A reply request pivots via
 * `followUp`, and the turn's final text is sent back once (auto-reply) unless
 * the session already answered. An unanswered reply request is a derived wait
 * (decision checkpoint/003) until it ends per 015/33. A model HTTP error mails
 * the last correspondent through `@pi-system` (decision external-tools/008).
 *
 * Identity: `peerNameFor` (docs/design/chat.md § Names). A subagent connects
 * as kind `subagent`, named by the `PI_PEER_NAME` its launcher sets.
 */

import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ChatClient, reconnectWindowMs, reconnectWithin } from "../../apps/chatd/client.ts";
import { socketPath } from "../../apps/chatd/config.ts";
import { peerNameFor } from "../../apps/chatd/names.ts";
import { type AckResult, ChatError, type HelloResult, type PeerEntry, type Pushed, type ReadResult, type SendResult, type WaitResult, deliveryGroups, mailLabel, readLines, whereToRead } from "../../apps/chatd/protocol.ts";
import { registerWaitSource } from "../lib/waits.ts";
import { subagentDepth } from "../lib/subagent-depth.ts";
import { createModelErrorMail } from "./model-error-mail.ts";

const RETRY_MS = 2_000;
const PENDING_TTL_MS = 10 * 60 * 1000;

/** How a pushed event reads in the session: the shared label and the whole body (015/38). */
export function injectionText(p: Pushed): string {
	return `${mailLabel(p)} ${p.body}`;
}

/** One injection: a group's messages in order, each with its own label. */
export function groupText(group: Pushed[]): string {
	return group.map(injectionText).join("\n\n");
}

/** The custom entry a session's file gets for each broadcast it was shown: whether it answered (015/46). */
export const BROADCAST_ENTRY = "chat-broadcast";

function firstLine(text: string): string {
	const line = text.split("\n", 1)[0].trim();
	return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

interface Delivery {
	pushed: Pushed;
	delivered: boolean;
}

export default function (pi: ExtensionAPI) {
	const state = {
		peer: "",
		kind: "pi" as "pi" | "subagent",
		/** Not the TUI: a scripted or RPC session, whose unnamed puppet is finished when its process exits (015/41). */
		scripted: false,
		sessionFile: undefined as string | undefined,
		sessionId: "",
		cwd: "",
		model: undefined as string | undefined,
		autoreply: true,
		lastCorrespondent: undefined as string | undefined,
		/** Resolved once at session_start, so a reconnect dials the same chatd. */
		socket: "",
		reconnectMs: 30_000,
	};
	let client: ChatClient | undefined;
	let shuttingDown = false;
	let notify: (message: string, level: "info" | "warning" | "error") => void = (m) => console.warn(m);
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	/** Pushed events not yet acked, in arrival order. */
	const deliveries: Delivery[] = [];
	const seen = new Set<string>();
	/** A run is under way: broadcasts wait for its end, then arrive as one injection per thread (015/46). */
	let busy = false;
	/** Broadcast groups injected in the run now under way: logged when it settles. */
	const shown: Array<{ room_id: string; thread?: string; events: string[]; replied: boolean }> = [];
	/** Reply requests injected and not yet answered: event id → what was injected. */
	const pendingReplies = new Map<string, { pushed: Pushed; text: string; queuedAt: number }>();
	const replied = new Set<string>();
	/** This session's unanswered reply requests (derived waits). */
	const awaitingReply = new Map<string, { to: string; text: string; sentAt: number; room: string }>();

	registerWaitSource({
		id: "chat",
		collect: () =>
			[...awaitingReply.entries()].map(([id, sent]) => ({
				id: `peer:${id}`,
				kind: "peer" as const,
				reason: `reply from ${sent.to} "${firstLine(sent.text)}"`,
				since: sent.sentAt,
				source: "derived" as const,
			})),
	});

	const modelErrorMail = createModelErrorMail({
		peerName: () => state.peer,
		sessionId: () => state.sessionId,
		cwd: () => state.cwd,
		peers: async () => (await request<PeerEntry[]>("who")).map((p) => ({ name: p.name, online: p.online, kind: p.kind })),
		persistedCorrespondent: () => state.lastCorrespondent,
		send: async (to, text) => {
			await request("system_mail", { to, text });
		},
		warn: (message) => notify(message, "warning"),
	});

	function request<T>(verb: string, params: Record<string, unknown> = {}): Promise<T> {
		if (!client || client.closed) return Promise.reject(new Error("chat: not connected to chatd"));
		return client.request<T>(verb, params);
	}

	// ── connection ───────────────────────────────────────────────────────

	async function connect(): Promise<void> {
		if (shuttingDown) return;
		const c = await ChatClient.connect(state.socket);
		c.onPush((p) => onPush(p));
		let hello: HelloResult;
		try {
			hello = await c.request<HelloResult>("hello", {
				peer: state.peer,
				kind: state.kind,
				session: state.sessionId,
				sessionFile: state.sessionFile,
				cwd: state.cwd,
				model: state.model,
				pid: state.scripted || state.kind === "subagent" ? process.pid : undefined,
			});
		} catch (err) {
			c.close();
			throw err;
		}
		state.lastCorrespondent = hello.lastCorrespondent;
		state.autoreply = hello.autoreply;
		c.onClose(() => {
			if (client === c && !shuttingDown) void reconnect();
		});
		client = c;
		for (const [id, sent] of awaitingReply) void watchReply(id, sent.room);
		// Delivered before the drop and not yet acked: the replay is in `seen`, so ack it now.
		void deliver();
	}

	/** chatd went away: one reconnect window per drop (at most 30 s), then re-register the waits. */
	async function reconnect(): Promise<void> {
		client = undefined;
		try {
			await reconnectWithin(connect, state.reconnectMs);
		} catch (err) {
			if (shuttingDown) return;
			notify(`chat: lost chatd: ${(err as Error).message}. Peer messages are not delivered until the session restarts.`, "error");
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		try {
			shuttingDown = false;
			state.sessionId = ctx.sessionManager.getSessionId();
			state.socket = socketPath();
			state.reconnectMs = reconnectWindowMs();
			state.kind = subagentDepth(process.env) > 0 ? "subagent" : "pi";
			state.peer = peerNameFor({
				kind: state.kind,
				sessionId: state.sessionId,
				sessionName: ctx.sessionManager.getSessionName() ?? undefined,
				env: process.env,
			});
			state.scripted = state.kind === "pi" && ctx.mode !== "tui";
			state.sessionFile = ctx.sessionManager.getSessionFile() ?? undefined;
			state.cwd = ctx.cwd;
			state.model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
			notify = (message, level) => ctx.ui.notify(message, level);
			await connect();
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			ctx.ui.notify(`chat init failed: ${message}`, "error");
			throw new Error(`chat init failed: ${message}`, { cause: err });
		}
	});

	pi.on("session_shutdown", async () => {
		shuttingDown = true;
		if (retryTimer) clearTimeout(retryTimer);
		retryTimer = undefined;
		client?.close();
		client = undefined;
	});

	// ── inbound ──────────────────────────────────────────────────────────

	function onPush(p: Pushed): void {
		if (seen.has(p.event_id)) return;
		seen.add(p.event_id);
		deliveries.push({ pushed: p, delivered: false });
		void deliver();
	}

	let delivering = false;
	let again = false;
	async function deliver(): Promise<void> {
		if (delivering) {
			again = true;
			return;
		}
		delivering = true;
		again = false;
		try {
			let failed = false;
			const waiting = new Map(deliveries.filter((d) => !d.delivered).map((d) => [d.pushed.event_id, d]));
			for (const group of deliveryGroups([...waiting.values()].map((d) => d.pushed))) {
				// A broadcast waits out the run under way; a direct push does not.
				if (busy && group[0].broadcast) continue;
				const text = groupText(group);
				for (const p of group) {
					if (p.expectReply && !replied.has(p.event_id)) pendingReplies.set(p.event_id, { pushed: p, text, queuedAt: Date.now() });
				}
				try {
					pi.sendUserMessage(text, { deliverAs: group[0].delivery });
					for (const p of group) {
						waiting.get(p.event_id)!.delivered = true;
						if (p.sender !== "system") modelErrorMail.recordCorrespondent(p.sender);
					}
					if (group[0].broadcast) shown.push({ room_id: group[0].room_id, thread: group[0].thread, events: group.map((p) => p.event_id), replied: false });
				} catch {
					for (const p of group) pendingReplies.delete(p.event_id);
					failed = true;
				}
			}
			await ackDelivered();
			if (failed && !shuttingDown) {
				if (retryTimer) clearTimeout(retryTimer);
				retryTimer = setTimeout(() => {
					retryTimer = undefined;
					void deliver();
				}, RETRY_MS);
				retryTimer.unref?.();
			}
		} finally {
			delivering = false;
		}
		if (again) void deliver();
		const now = Date.now();
		for (const [id, p] of pendingReplies) if (now - p.queuedAt > PENDING_TTL_MS) pendingReplies.delete(id);
	}

	/** Ack, per room, the delivered prefix: acks come in delivery order, so an undelivered event holds back its room. */
	async function ackDelivered(): Promise<void> {
		const blocked = new Set<string>();
		const ack: Delivery[] = [];
		for (const d of deliveries) {
			if (blocked.has(d.pushed.room_id)) continue;
			if (!d.delivered) blocked.add(d.pushed.room_id);
			else ack.push(d);
		}
		if (ack.length === 0 || !client || client.closed) return;
		try {
			const r = await request<AckResult>("ack", { event_ids: ack.map((d) => d.pushed.event_id) });
			// `already`: acked by an earlier batch whose answer was lost.
			const done = new Set([...r.acked, ...r.already]);
			for (const d of ack) if (done.has(d.pushed.event_id)) deliveries.splice(deliveries.indexOf(d), 1);
		} catch (err) {
			// A dropped connection resends on reconnect; anything else is chatd refusing.
			if (!(err instanceof ChatError && err.code === "refused")) notifyOnce(`chat: an ack failed, so delivered messages may be injected again: ${(err as Error).message}`);
		}
	}

	const notified = new Set<string>();
	function notifyOnce(message: string): void {
		if (notified.has(message)) return;
		notified.add(message);
		notify(message, "warning");
	}

	// ── outbound ─────────────────────────────────────────────────────────

	/**
	 * The one outbound path. A send to a peer that asked is its reply
	 * (decision checkpoint/003): it answers the oldest open request from that
	 * peer, so no auto-reply follows.
	 */
	/** Where an answer to `pushed` goes: the room it was posted in, a DM's being its sender (owner 2026-11-30). */
	function answerPlace(pushed: Pushed): string {
		return pushed.direct ? pushed.sender : pushed.room;
	}

	async function send(params: {
		to: string;
		text: string;
		expectReply?: boolean;
		followUp?: boolean;
		requireOnline?: boolean;
		replyTo?: string;
		thread?: string;
		ledger?: boolean;
	}): Promise<SendResult> {
		let replyTo = params.replyTo;
		// A send answers a reply request that it names, or, naming none, every one asked where it goes.
		for (const [id, p] of pendingReplies) {
			if (params.replyTo !== undefined ? params.replyTo !== id : answerPlace(p.pushed) !== params.to) continue;
			pendingReplies.delete(id);
			replied.add(id);
			// A thread reply already quotes its parent: chatd refuses both.
			if (params.thread === undefined) replyTo ??= id;
		}
		const sent = await request<SendResult>("send", {
			to: params.to,
			text: params.text,
			expectReply: params.expectReply === true,
			whenIdle: params.followUp === true,
			requireOnline: params.requireOnline === true,
			replyTo,
			thread: params.thread,
			ledger: params.ledger,
		});
		// A post into the thread of a broadcast it was shown is its answer. An `@room` outside any thread is answered by a post to its room: top level, or in the thread it starts.
		for (const s of shown) {
			if (s.room_id !== sent.room) continue;
			if (s.thread !== undefined ? sent.thread === s.thread : sent.thread === undefined || s.events.includes(sent.thread)) s.replied = true;
		}
		if (params.expectReply) {
			awaitingReply.set(sent.event_id, { to: sent.to, text: params.text, sentAt: Date.now(), room: sent.room });
			void watchReply(sent.event_id, sent.room);
		}
		return sent;
	}

	/** Hold the wait at chatd until its reply (015/33). A dropped connection re-registers it on reconnect. */
	async function watchReply(id: string, room: string): Promise<void> {
		try {
			const r = await request<WaitResult>("wait", { event_id: id, room });
			if (r.outcome === "reply") awaitingReply.delete(id);
		} catch (err) {
			// The connection went: `connect` re-registers every open wait.
			if (err instanceof ChatError && err.code === "refused") return;
			if (!client || client.closed) return;
			// chatd refused it: no wait is held there, so none is held here.
			awaitingReply.delete(id);
			notify(`chat: the reply wait for ${id} could not be held, so it is dropped: ${(err as Error).message}`, "warning");
		}
	}

	// ── model errors ─────────────────────────────────────────────────────

	pi.on("message_end", async (event) => {
		const message = event.message;
		if (message.role !== "assistant") return;
		await modelErrorMail.onAssistantMessage(message);
	});

	// ── automatic replies ────────────────────────────────────────────────

	pi.on("agent_start", async () => {
		busy = true;
	});

	// The turn boundary: log what the run did with the broadcasts it was shown, report the turn end, then let the waiting ones in.
	pi.on("agent_settled", async () => {
		busy = false;
		for (const s of shown.splice(0)) {
			pi.appendEntry(BROADCAST_ENTRY, { room_id: s.room_id, thread: s.thread, events: s.events, decision: s.replied ? "replied" : "silent" });
		}
		// Before the acks of what this boundary lets in: chatd counts a turn end only after the broadcast it released was acked.
		try {
			await request("turn_end");
		} catch (err) {
			// A dropped connection reports itself on reconnect; the chain's wait covers the lost report.
			if (client && !client.closed) notifyOnce(`chat: the turn-end report failed: ${(err as Error).message}`);
		}
		void deliver();
	});

	pi.on("agent_settled", async (_event, ctx) => {
		if (pendingReplies.size === 0 || !state.autoreply) return;
		const branch = ctx.sessionManager.getBranch();
		const pending = [...pendingReplies.values()];
		const positions: Array<{ pushed: Pushed; idx: number }> = [];
		let searchFrom = 0;
		for (const p of pending) {
			const idx = findInjected(branch, p.text, searchFrom);
			if (idx >= 0) {
				positions.push({ pushed: p.pushed, idx });
				searchFrom = idx + 1;
			}
		}
		for (let i = 0; i < positions.length; i++) {
			const { pushed, idx } = positions[i];
			pendingReplies.delete(pushed.event_id);
			if (replied.has(pushed.event_id)) continue;
			const end = i + 1 < positions.length ? positions[i + 1].idx : branch.length;
			const replyText = assistantText(branch.slice(idx + 1, end));
			if (!replyText) continue;
			replied.add(pushed.event_id);
			try {
				// A thread reply is answered in its thread; chatd resolves the root and quotes the message.
				await send({ to: answerPlace(pushed), text: replyText, ...(pushed.thread === undefined ? { replyTo: pushed.event_id } : { thread: pushed.event_id }) });
			} catch (err) {
				ctx.ui.notify(`chat: auto-reply to "${answerPlace(pushed)}" not sent: ${(err as Error).message}`, "warning");
			}
		}
	});

	function messageText(message: { content?: unknown }): string {
		const content = message.content;
		if (typeof content === "string") return content;
		if (Array.isArray(content)) {
			return content
				.filter((b): b is { type: "text"; text: string } => b.type === "text" && typeof b.text === "string")
				.map((b) => b.text)
				.join("\n");
		}
		return "";
	}

	function findInjected(branch: SessionEntry[], text: string, from: number): number {
		for (let i = from; i < branch.length; i++) {
			const entry = branch[i];
			if (entry.type === "message" && entry.message.role === "user" && messageText(entry.message) === text) return i;
		}
		return -1;
	}

	function assistantText(entries: SessionEntry[]): string {
		return entries
			.filter((e) => e.type === "message" && e.message.role === "assistant")
			.map((e) => messageText((e as { message: { content?: unknown } }).message).trim())
			.filter(Boolean)
			.join("\n\n");
	}

	// ── tools ────────────────────────────────────────────────────────────

	pi.registerTool({
		name: "chat_send",
		label: "Chat Send",
		description:
			"Send a chat message: a DM to a peer (a pi or Claude Code session, by name or UUID tail), to `owner` (the human), or to a `#room` you are in. " +
			"`@name` in the text mentions a peer (in a room, a non-member is invited); `@room` mentions every member. " +
			"Set expectReply to have the answer come back to this session. Use chat_who for names.",
		promptSnippet: "Message another session, the owner, or a chat room",
		promptGuidelines: [
			"Use chat_send to coordinate with another session or to answer the owner when his message came through chat ([owner] …).",
			"Set expectReply: true when this session needs the answer; it arrives as a user message prefixed with the sender.",
			"Write messages information-dense: lead with the ask, include the context the reader needs, skip salutations and recap.",
			"Keep a message to about 1,500 characters: verdict, shas, what changed, and any question with its recommendation. Every message is injected into the recipient's prompt.",
			"Put detail — tables, measurements, derivations, logs — in the record (seat file, investigation doc, notes file) and name the path in the message.",
			"Send one message per event; do not restate an earlier message.",
			"An owner question keeps its options and its recommendation — that part is not trimmed.",
		],
		parameters: Type.Object({
			to: Type.String({ description: "Peer name or UUID tail, `owner`, or `#room`. A name matching no peer fails, listing the peers." }),
			message: Type.String({ description: "Message text. Lead with the request; no salutations or filler." }),
			expectReply: Type.Optional(Type.Boolean({ description: "Have the answer sent back to this session (default false)." })),
			followUp: Type.Optional(
				Type.Boolean({ description: "Deliver when the peer is idle instead of at its next turn boundary (default false). Reply requests always wait for idle." }),
			),
			requireOnline: Type.Optional(Type.Boolean({ description: "Fail when the peer is offline instead of leaving it for its next connection. For a DM to a peer only: with a #room or owner it fails." })),
			replyTo: Type.Optional(Type.String({ description: "The event id this message answers, in `to`'s room; a DM question may be answered in a room, and chatd then DMs the asker a pointer to the answer." })),
			thread: Type.Optional(
				Type.String({
					description:
						"Reply in a thread: the event id of any message in it (a pushed message's label names it), which must be in `to`'s room. Not with replyTo: a thread reply already quotes its parent.",
				}),
			),
			ledger: Type.Optional(
				Type.Boolean({
					description:
						"The thread's scribe posts its ledger (settled, open with options and a recommendation each, claims in progress): needs thread. It @mentions the owner, is accepted past the post budget, and pauses the thread's pushes until the owner or the thread's author posts. Only the scribe may.",
				}),
			),
		}),
		async execute(_id, params) {
			let sent;
			try {
				sent = await send({
					to: params.to,
					text: params.message,
					expectReply: params.expectReply,
					followUp: params.followUp,
					requireOnline: params.requireOnline,
					replyTo: params.replyTo,
					thread: params.thread,
					ledger: params.ledger,
				});
			} catch (err) {
				throw new Error(`chat_send: ${(err as Error).message}`);
			}
			const status = sent.online === undefined ? "" : sent.online ? " (online)" : " (offline: it reads this when it next connects)";
			return {
				content: [{ type: "text", text: `Message sent to "${sent.to}"${status}.` }],
				details: { ...sent, expectReply: params.expectReply ?? false },
			};
		},
	});

	pi.registerTool({
		name: "chat_who",
		label: "Chat Who",
		description: "List the peers in #peers: name, kind, online, display name and session.",
		promptSnippet: "List peer sessions on the chat",
		parameters: Type.Object({}),
		async execute() {
			const peers = await request<PeerEntry[]>("who");
			const lines = peers.map((p) => {
				const auto = p.autoreply === undefined ? "" : `, auto-reply ${p.autoreply ? "on" : "off"}`;
				const where = whereToRead(p);
				return `${p.online ? "●" : "○"} ${p.name} (${p.online ? "online" : "offline"}, ${p.kind}${auto}) "${p.displayName}" session ${p.session || "?"}${where ? ` — ${where}` : ""}`;
			});
			return {
				content: [{ type: "text", text: `self: ${state.peer}\n${lines.join("\n") || "no peers"}` }],
				details: { self: state.peer, peers },
			};
		},
	});

	pi.registerTool({
		name: "chat_read",
		label: "Chat Read",
		description:
			"Read recent messages of a room (`#room`), or of the DM with a peer or `owner`. Moves the read marker. " +
			"A thread shows as its root with its reply count, participants and last activity; `thread` expands one.",
		promptSnippet: "Read a chat room's recent messages",
		parameters: Type.Object({
			room: Type.String({ description: "`#room`, a peer name, or `owner`." }),
			since: Type.Optional(Type.String({ description: "Only messages after this event id." })),
			limit: Type.Optional(Type.Number({ description: "At most this many messages (default 20)." })),
			thread: Type.Optional(Type.String({ description: "A thread's root event id: list the root and its replies, whole. Not with since or limit." })),
		}),
		async execute(_id, params) {
			const r = await request<ReadResult>("read", params);
			return { content: [{ type: "text", text: `${r.room} (${r.events.length}):\n${readLines(r).join("\n")}` }], details: r };
		},
	});

	pi.registerTool({
		name: "chat_rooms",
		label: "Chat Rooms",
		description:
			"Chat rooms: `list` (joined rooms with topic, level and unread count; pending invites), `create` (name, topic, invite), `join`, `leave`, " +
			"or `level` (`all` messages, or `mentions` only) for a room you are in.",
		promptSnippet: "List, create, join, leave chat rooms, or set a room's notification level",
		parameters: Type.Object({
			action: Type.Union([Type.Literal("list"), Type.Literal("create"), Type.Literal("join"), Type.Literal("leave"), Type.Literal("level")]),
			name: Type.Optional(Type.String({ description: "create: the room name, e.g. feat-chatd (015/19)." })),
			topic: Type.Optional(Type.String()),
			invite: Type.Optional(Type.Array(Type.String())),
			room: Type.Optional(Type.String({ description: "join, leave, level: `#room`." })),
			level: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("mentions")])),
		}),
		async execute(_id, params) {
			const r = await request<unknown>("rooms", params);
			return { content: [{ type: "text", text: JSON.stringify(r, null, 2) }], details: r };
		},
	});

	// ── commands ─────────────────────────────────────────────────────────

	pi.registerCommand("chat-send", {
		description: "Send a chat message: /chat-send [--reply] [--followup] <to> <text>",
		handler: async (args, ctx) => {
			let expectReply = false;
			let followUp = false;
			let rest = args.trim();
			for (;;) {
				const head = rest.split(/\s+/, 1)[0];
				if (head === "--reply") expectReply = true;
				else if (head === "--followup") followUp = true;
				else break;
				rest = rest.slice(head.length).trim();
			}
			const match = rest.match(/^(\S+)\s+([\s\S]+)$/);
			if (!match) {
				ctx.ui.notify("Usage: /chat-send [--reply] [--followup] <to> <text>", "warning");
				return;
			}
			try {
				const sent = await send({ to: match[1], text: match[2].trim(), expectReply, followUp });
				ctx.ui.notify(`Sent to ${sent.to}${expectReply ? " (reply)" : ""}${followUp ? " (follow-up)" : ""}`, "info");
			} catch (err) {
				ctx.ui.notify((err as Error).message, "error");
			}
		},
	});

	pi.registerCommand("chat-autoreply", {
		description: "Toggle automatic replies to chat reply requests: /chat-autoreply [on|off]",
		handler: async (args, ctx: ExtensionContext) => {
			const value = args.trim().toLowerCase();
			let on: boolean;
			if (value === "on") on = true;
			else if (value === "off") on = false;
			else if (value === "") on = !state.autoreply;
			else {
				ctx.ui.notify("Usage: /chat-autoreply [on|off]", "warning");
				return;
			}
			// Kept on the puppet (`dev.pi.autoreply`), so a restarted session keeps it.
			try {
				await request("autoreply", { on });
			} catch (err) {
				ctx.ui.notify(`chat: auto-reply not changed: ${(err as Error).message}`, "error");
				return;
			}
			state.autoreply = on;
			ctx.ui.notify(`Auto-reply ${state.autoreply ? "ON" : "OFF"}`, "info");
		},
	});
}
