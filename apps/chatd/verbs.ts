/**
 * The socket verbs that act on rooms and messages: `send`, `read`, `rooms`,
 * `system_mail` and `notify` (docs/design/chat.md § Socket protocol). The
 * connection layer and the dispatch switch stay in `daemon.ts`.
 */

import { randomUUID } from "node:crypto";
import { bodyMentions } from "./classify.ts";
import type { MatrixEvent } from "./matrix.ts";
import { validatePeerName } from "./names.ts";
import type { OwnedRooms } from "./owned.ts";
import { ChatError, type Pushed, WAITING_TYPES } from "./protocol.ts";
import { type Core, type Registration, SHARED_HISTORY } from "./types.ts";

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

	async send(reg: Registration, p: Record<string, unknown>): Promise<{ event_id: string; room: string; to: string; online?: boolean }> {
		const { hs, config } = this.core;
		const to = String(p.to ?? "");
		const text = String(p.text ?? "");
		if (!text) throw new ChatError("send: empty message");
		let room: string;
		let label: string;
		let online: boolean | undefined;
		if (to === "owner") {
			room = await this.core.directRoom(reg.userId, config.owner);
			label = "owner";
		} else if (to.startsWith("#")) {
			room = await this.roomOf(reg, to);
			if (!(await hs.joinedRooms(reg.userId)).includes(room)) throw new ChatError(`${reg.peer} is not in ${to} — not sent`, "refused");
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
		const names = await this.core.peerNames();
		const userIds = new Set<string>();
		for (const m of text.matchAll(/(?:^|[^A-Za-z0-9._@-])@([A-Za-z0-9][A-Za-z0-9._-]*)/g)) {
			const token = m[1].replace(/[.]+$/, "");
			if (token === "room") continue;
			const id = names.get(token);
			if (id) userIds.add(id);
		}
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
		if (typeof p.replyTo === "string" && p.replyTo) content["m.relates_to"] = { "m.in_reply_to": { event_id: p.replyTo } };
		const event_id = await hs.send(reg.userId, room, content, randomUUID());
		return { event_id, room, to: label, online };
	}

	async read(reg: Registration, p: Record<string, unknown>): Promise<{ room: string; events: Pushed[] }> {
		const { hs } = this.core;
		const room = await this.roomOf(reg, String(p.room ?? ""));
		const limit = Math.min(Number(p.limit ?? 20) || 20, 200);
		const since = typeof p.since === "string" ? p.since : undefined;
		const page = await hs.messages(reg.userId, room, undefined, Math.max(limit * 2, 50));
		const out: MatrixEvent[] = [];
		for (const e of page.chunk) {
			if (since && e.event_id === since) break;
			if (e.type === "m.room.message") out.unshift({ ...e, room_id: room });
			if (out.length >= limit) break;
		}
		const events: Pushed[] = [];
		for (const e of out) events.push(await this.core.render(reg, e));
		const newest = out.at(-1);
		if (newest) await hs.readMarkers(reg.userId, room, newest.event_id);
		return { room: await this.core.roomLabel(room, reg.userId), events };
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
			reg.rooms.add(room);
			reg.invited.delete(room);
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
