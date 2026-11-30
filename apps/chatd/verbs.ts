/**
 * The socket verbs that act on rooms and messages: `send`, `read`, `rooms`,
 * `system_mail` and `notify` (docs/design/chat.md § Socket protocol). The
 * connection layer and the dispatch switch stay in `daemon.ts`.
 */

import { randomUUID } from "node:crypto";
import { bodyMentions } from "./classify.ts";
import { POST_BUDGET, isScribe, postsSinceRestart } from "./discussion.ts";
import { HomeserverError, type MatrixEvent, threadRootOf } from "./matrix.ts";
import { validatePeerName } from "./names.ts";
import type { OwnedRooms } from "./owned.ts";
import { ChatError, type Pushed, type ReadResult, type SendResult, type ThreadSummary, WAITING_TYPES } from "./protocol.ts";
import { OWNED_ROOMS, joinsByNeed, roomLabel } from "./rooms.ts";
import { type Core, type Registration, SHARED_HISTORY, enterRoom } from "./types.ts";

export class Verbs {
	constructor(
		private readonly core: Core,
		private readonly owned: OwnedRooms,
	) {}

	private async roomOf(reg: Registration, room: string): Promise<string> {
		const { hs, config } = this.core;
		if (room === "owner") return this.core.directRoom(reg.userId, config.owner);
		if (room.startsWith("!")) return room;
		if (room.startsWith("#")) {
			const full = room.includes(":") ? room : `${room}:${config.serverName}`;
			const id = await hs.resolveAlias(full);
			if (!id) throw new ChatError(`no room ${room}`);
			return id;
		}
		const target = await this.core.resolvePeer(validatePeerName(room));
		return this.core.directRoom(reg.userId, target.userId);
	}

	/** An event-id parameter (`thread` of `send` and `read`, `replyTo` of `send`): an event id, or absent. */
	private eventParam(verb: string, name: "thread" | "replyTo", p: Record<string, unknown>): string | undefined {
		const v = p[name];
		if (v === undefined) return undefined;
		if (typeof v !== "string" || !v) throw new ChatError(`${verb}: ${name} is an event id, got ${JSON.stringify(v)}`);
		return v;
	}

	/** `id` as the room's event, else an error naming both: the homeserver answers 404 for an event of another room. */
	private async eventIn(reg: Registration, room: string, roomName: string, id: string): Promise<MatrixEvent> {
		const notThere = () => new ChatError(`event ${id} is not in ${roomName}`);
		let e: MatrixEvent;
		try {
			e = await this.core.hs.event(reg.userId, room, id);
		} catch (err) {
			if (err instanceof HomeserverError && err.status === 404) throw notThere();
			throw err;
		}
		if (e.room_id !== room) throw notThere();
		return e;
	}

	/** The root of the thread `id` is in, or `id`'s event as the root of a thread it would start: one rule for `send` and `read`. */
	private async threadRoot(reg: Registration, room: string, roomName: string, id: string): Promise<MatrixEvent> {
		const e = await this.eventIn(reg, room, roomName, id);
		const root = threadRootOf(e.content);
		return root === undefined ? e : this.eventIn(reg, room, roomName, root);
	}

	/** The `ledger` parameter of `send`: a thread post only. */
	private ledgerParam(p: Record<string, unknown>, thread: string | undefined): boolean {
		if (p.ledger === undefined) return false;
		if (typeof p.ledger !== "boolean") throw new ChatError(`send: ledger is true or false, got ${JSON.stringify(p.ledger)}`);
		if (p.ledger && thread === undefined) throw new ChatError("send: a ledger is a thread post: pass thread");
		return p.ledger;
	}

	/**
	 * The post budget (015/46): a session posts at most `POST_BUDGET` messages to a thread between
	 * restarts. A ledger is the scribe's, and counts against no budget. Read from the thread's own events.
	 */
	private async checkBudget(reg: Registration, room: string, root: string, ledger: boolean): Promise<void> {
		const t = await this.core.hs.thread(reg.userId, room, root);
		if (ledger) {
			if (!isScribe(t, { userId: reg.userId, peer: reg.peer }, this.core.config.owner)) throw new ChatError(`send: ${reg.peer} is not this thread's scribe (the session the question was addressed to, else the first replier that said "scribing"), so it posts no ledger — not sent`, "refused");
			return;
		}
		if (postsSinceRestart(t, reg.userId, this.core.config.owner) >= POST_BUDGET) {
			throw new ChatError(
				`send: ${reg.peer} has posted ${POST_BUDGET} messages to this thread since its last restart (015/46). An owner message, or one from the thread's author, lets it post again; the scribe posts the ledger meanwhile — not sent`,
				"refused",
			);
		}
	}

	async send(reg: Registration, p: Record<string, unknown>): Promise<SendResult> {
		const { hs, config } = this.core;
		const to = String(p.to ?? "");
		const text = String(p.text ?? "");
		if (!text) throw new ChatError("send: empty message");
		const thread = this.eventParam("send", "thread", p);
		const replyTo = this.eventParam("send", "replyTo", p);
		if (thread !== undefined && replyTo !== undefined) throw new ChatError("send: thread and replyTo are exclusive: a thread reply already quotes its parent");
		// An online check names the one peer a DM goes to: a room or the owner has no such peer.
		if (p.requireOnline === true && (to === "owner" || to.startsWith("#"))) throw new ChatError(`send: requireOnline applies to a DM to a peer, not to ${to} — not sent`);
		let room: string;
		let label: string;
		let online: boolean | undefined;
		if (to === "owner") {
			room = await this.core.directRoom(reg.userId, config.owner);
			label = "owner";
		} else if (to.startsWith("#")) {
			room = await this.roomOf(reg, to);
			const owned = this.core.ownedAlias(room);
			if (owned !== undefined && OWNED_ROOMS[owned].posters === "system") throw new ChatError(`${roomLabel(owned)} is posted by @pi-system only — not sent`, "refused");
			if (!(await hs.joinedRooms(reg.userId)).includes(room)) {
				if (owned === undefined) throw new ChatError(`${reg.peer} is not in ${to} — not sent`, "refused");
				// Join by need is for a room no hello puts a session in. A session missing from one that has it is a broken invariant, unless it was banned: a ban refuses the send (owner 2026-11-29).
				if (!joinsByNeed(owned)) {
					await this.owned.refuseBanned(room, reg.userId);
					throw new Error(`chatd: ${reg.peer} is not in ${roomLabel(owned)}, which every puppet is in from its hello (015/40, 015/42): a broken invariant, not sent`);
				}
				// `refuse`: a ban stays; only the owner, or whoever banned, lifts it.
				await this.owned.ensureMember(room, this.core.systemUser, reg.userId, true, "refuse");
				enterRoom(reg, room);
			}
			label = to;
		} else {
			const target = await this.core.resolvePeer(validatePeerName(to));
			online = this.core.online(this.core.regByName(target.name));
			if (p.requireOnline === true && !online) {
				throw new ChatError(`peer "${target.name}" is offline and requireOnline is set — not sent`, "offline");
			}
			room = await this.core.directRoom(reg.userId, target.userId);
			label = target.name;
		}
		const ledger = this.ledgerParam(p, thread);
		const inRoom = to.startsWith("#");
		if (ledger && !inRoom) throw new ChatError("send: a ledger is a room thread post, not a DM", "refused");
		const root = thread === undefined ? undefined : (await this.threadRoot(reg, room, to, thread)).event_id;
		const reply = replyTo === undefined ? undefined : { event: replyTo, room: await this.questionRoom(reg, room, to, inRoom, replyTo) };
		const sent = { to, room, label, online, thread, root, reply, ledger };
		// The budget and the pause are for threads in rooms, never in a DM (owner 2026-11-29). Check and post run
		// one at a time per session and thread, so parallel sends cannot all pass the check.
		if (root === undefined || !inRoom) return this.post(reg, p, sent);
		return this.core.serial(`thread-post ${reg.userId} ${root}`, async () => {
			await this.checkBudget(reg, room, root, ledger);
			return this.post(reg, p, sent);
		});
	}

	/**
	 * The room of the message a reply answers (015/47): `to`'s room, or for a post to a room, one of the sender's DMs,
	 * whose question then gets a pointer to the answer. Anything else is refused: clients render a quote only in its room.
	 */
	private async questionRoom(reg: Registration, room: string, to: string, inRoom: boolean, id: string): Promise<string> {
		try {
			return (await this.eventIn(reg, room, to, id)).room_id;
		} catch (err) {
			if (!(err instanceof ChatError) || !inRoom) throw err;
			for (const dm of reg.directRooms) {
				if (dm === room) continue;
				try {
					return (await this.eventIn(reg, dm, dm, id)).room_id;
				} catch (dmErr) {
					if (!(dmErr instanceof ChatError)) throw dmErr;
				}
			}
			throw new ChatError(`event ${id} is not in ${to} or in a DM of ${reg.peer}`);
		}
	}

	/** The tail of `send`: mentions, invites, the event. */
	private async post(
		reg: Registration,
		p: Record<string, unknown>,
		{ to, room, label, online, thread, root, reply, ledger }: { to: string; room: string; label: string; online: boolean | undefined; thread: string | undefined; root: string | undefined; reply: { event: string; room: string } | undefined; ledger: boolean },
	): Promise<SendResult> {
		const { hs, config } = this.core;
		const text = String(p.text);
		const names = await this.core.peerNames();
		const userIds = new Set<string>();
		for (const m of text.matchAll(/(?:^|[^A-Za-z0-9._@-])@([A-Za-z0-9][A-Za-z0-9._-]*)/g)) {
			const token = m[1].replace(/[.]+$/, "");
			if (token === "room") continue;
			const id = names.get(token);
			if (id) userIds.add(id);
		}
		// The ledger asks the owner to decide. Build 3 of WO-chat-rooms posts it to `#owner-asks` with a link to the thread instead.
		if (ledger) userIds.add(config.owner);
		const roomMention = bodyMentions(text, "@room");
		// `ensurePeers` is the one path into `#peers` (015/40): a mention there invites no one.
		if (to.startsWith("#") && room !== this.core.peersRoom) {
			const members = await hs.joinedMembers(reg.userId, room);
			for (const id of userIds) if (!members[id]) await hs.invite(reg.userId, room, id);
		}
		const expectReply = p.expectReply === true;
		const content: Record<string, unknown> = {
			msgtype: "m.text",
			body: text,
			"m.mentions": roomMention ? { user_ids: [...userIds], room: true } : { user_ids: [...userIds] },
			"dev.pi.delivery": expectReply || p.whenIdle === true ? "followUp" : "steer",
			"dev.pi.expect_reply": expectReply,
		};
		if (ledger) content["dev.pi.ledger"] = true;
		if (root !== undefined) content["m.relates_to"] = { rel_type: "m.thread", event_id: root, is_falling_back: true, "m.in_reply_to": { event_id: thread } };
		else if (reply?.room === room) content["m.relates_to"] = { "m.in_reply_to": { event_id: reply.event } };
		const event_id = await hs.send(reg.userId, room, content, randomUUID());
		if (reply === undefined || reply.room === room) return { event_id, room, to: label, online, thread: root };
		// A DM question answered in a room: its pointer is the reply that ends the asker's wait (owner 2026-11-30).
		const pointer = await hs.send(
			reg.userId,
			reply.room,
			{
				msgtype: "m.text",
				body: `replied in ${label}: https://matrix.to/#/${encodeURIComponent(room)}/${encodeURIComponent(event_id)}`,
				"m.mentions": { user_ids: [] },
				"dev.pi.delivery": "steer",
				"dev.pi.expect_reply": false,
				"m.relates_to": { "m.in_reply_to": { event_id: reply.event } },
			},
			randomUUID(),
		);
		return { event_id, room, to: label, online, thread: root, pointer };
	}

	async read(reg: Registration, p: Record<string, unknown>): Promise<ReadResult> {
		const { hs } = this.core;
		const roomName = String(p.room ?? "");
		const room = await this.roomOf(reg, roomName);
		const thread = this.eventParam("read", "thread", p);
		if (thread !== undefined) {
			if (p.since !== undefined || p.limit !== undefined) throw new ChatError("read: thread takes no since or limit: it lists the whole thread");
			return { room: await this.core.roomLabel(room, reg.userId), events: await this.threadEvents(reg, room, roomName, thread), threads: {} };
		}
		const limit = Math.min(Number(p.limit ?? 20) || 20, 200);
		const since = typeof p.since === "string" ? p.since : undefined;
		const page = await hs.messages(reg.userId, room, undefined, Math.max(limit * 2, 50));
		const out: MatrixEvent[] = [];
		// A thread's replies stay out of the list; each names the root that stands for the thread (015/43).
		const roots = new Set<string>();
		// The read marker follows the newest message the window holds, a thread reply too: its thread is summarised below.
		let newest: string | undefined;
		for (const e of page.chunk) {
			if (since && e.event_id === since) break;
			if (e.type === "m.room.message") {
				newest ??= e.event_id;
				const root = threadRootOf(e.content);
				if (root === undefined) out.unshift({ ...e, room_id: room });
				else roots.add(root);
			}
			if (out.length >= limit) break;
		}
		// A thread with replies in the window but its root before it still shows, as its root.
		for (const root of roots) if (!out.some((e) => e.event_id === root)) out.push({ ...(await this.eventIn(reg, room, roomName, root)), room_id: room });
		out.sort((a, b) => a.origin_server_ts - b.origin_server_ts);
		const threads: Record<string, ThreadSummary> = {};
		for (const root of roots) {
			const { replies, participants } = await hs.thread(reg.userId, room, out.find((e) => e.event_id === root)!);
			const last = replies.at(-1);
			if (!last) throw new ChatError(`thread ${root} has a reply in ${roomName} but the homeserver lists none`);
			threads[root] = { replies: replies.length, participants: participants.size, last: last.origin_server_ts };
		}
		const events: Pushed[] = [];
		for (const e of out) events.push(await this.core.render(reg, e));
		if (newest) await hs.readMarkers(reg.userId, room, newest);
		return { room: await this.core.roomLabel(room, reg.userId), events, threads };
	}

	private async threadEvents(reg: Registration, room: string, roomName: string, id: string): Promise<Pushed[]> {
		const { root, replies } = await this.core.hs.thread(reg.userId, room, await this.threadRoot(reg, room, roomName, id));
		const events: Pushed[] = [];
		for (const e of [root, ...replies]) events.push(await this.core.render(reg, e));
		return events;
	}

	async rooms(reg: Registration, p: Record<string, unknown>): Promise<unknown> {
		const { hs } = this.core;
		const action = String(p.action ?? "list");
		if (action === "list") {
			const sync = await hs.sync(reg.userId);
			const joined = [];
			for (const [id, r] of Object.entries(sync.rooms?.join ?? {})) {
				const topic = (await hs.stateEvent<{ topic?: string }>(reg.userId, id, "m.room.topic"))?.topic ?? "";
				const level = reg.levels.get(id) ?? "all";
				joined.push({
					room: await this.core.roomLabel(id, reg.userId),
					room_id: id,
					topic,
					level,
					direct: reg.directRooms.has(id),
					unread: level === "all" ? (r.unread_notifications?.notification_count ?? 0) : undefined,
				});
			}
			const invites = Object.entries(sync.rooms?.invite ?? {}).map(([id, r]) => {
				const ev = r.invite_state?.events ?? [];
				const alias = ev.find((x) => x.type === "m.room.canonical_alias")?.content.alias as string | undefined;
				const name = ev.find((x) => x.type === "m.room.name")?.content.name as string | undefined;
				const inviter = ev.find((x) => x.type === "m.room.member" && x.state_key === reg.userId)?.sender;
				return { room: alias?.split(":")[0] ?? name ?? id, room_id: id, inviter: inviter ? this.core.senderLabel(inviter) : undefined };
			});
			return { joined, invites };
		}
		if (action === "create") {
			const name = String(p.name ?? "").replace(/^#/, "");
			if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new ChatError(`rooms create: ${JSON.stringify(name)} is not a room name ([a-z0-9._-])`);
			const invite = [];
			for (const n of (p.invite as string[] | undefined) ?? []) invite.push((await this.core.resolvePeer(validatePeerName(n))).userId);
			const room = await hs.createRoom(reg.userId, {
				room_alias_name: name,
				name,
				topic: typeof p.topic === "string" ? p.topic : undefined,
				preset: "private_chat",
				invite,
				initial_state: SHARED_HISTORY,
			});
			reg.rooms.add(room);
			return { room: `#${name}`, room_id: room };
		}
		const room = await this.roomOf(reg, String(p.room ?? ""));
		if (action === "join") {
			await hs.join(reg.userId, room);
			enterRoom(reg, room);
			return { room_id: room };
		}
		if (action === "leave") {
			if (room === this.core.peersRoom) throw new ChatError("rooms leave: #peers holds every account (015/40); it is not left", "refused");
			await hs.leave(reg.userId, room);
			reg.rooms.delete(room);
			return { room_id: room };
		}
		if (action === "level") {
			const level = p.level;
			// The agent's own request (015/28): chatd sets no level on its own.
			if (level === "all") await hs.deleteRoomRule(reg.userId, room);
			else if (level === "mentions") await hs.putRoomRule(reg.userId, room);
			else throw new ChatError("rooms level: level is all or mentions");
			if (level === "all") reg.levels.delete(room);
			else reg.levels.set(room, "mentions");
			return { room_id: room, level };
		}
		throw new ChatError(`rooms: unknown action ${JSON.stringify(action)}`);
	}

	async systemMail(reg: Registration, p: Record<string, unknown>): Promise<{ sent: string[] }> {
		const text = String(p.text ?? "");
		const to = (p.to as string[] | undefined) ?? [];
		if (!text || to.length === 0) throw new ChatError("system_mail: to and text are required");
		const sent: string[] = [];
		for (const name of to) {
			const user = name === "owner" ? this.core.config.owner : (await this.core.resolvePeer(validatePeerName(name))).userId;
			if (user === reg.userId) throw new ChatError("system_mail: a session never mails itself");
			await this.owned.systemDm(user, text);
			sent.push(name);
		}
		return { sent };
	}

	async notify(reg: Registration, type: string, message: string): Promise<{ sent: boolean }> {
		if (!(WAITING_TYPES as readonly string[]).includes(type)) return { sent: false };
		if (reg.notified.has(type)) return { sent: false };
		const room = await this.core.directRoom(reg.userId, this.core.config.owner);
		await this.core.hs.send(reg.userId, room, { msgtype: "m.text", body: `${reg.displayName} is waiting: ${message}` }, randomUUID());
		reg.notified.add(type);
		return { sent: true };
	}
}
