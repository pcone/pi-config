/**
 * The reply-wait registry (015/33): a `wait` verb holds its request open
 * until the ask's reply arrives, the target DMs, the target goes offline, or
 * the check-in time passes.
 */

import { type Conn, type Core, DEFERRED, type Registration, readyPushed } from "./types.ts";
import type { MatrixEvent } from "./matrix.ts";
import { replyToOf } from "./matrix.ts";
import { ChatError, type WaitResult, whereToRead } from "./protocol.ts";

interface WaitRec {
	conn: Conn;
	id: number;
	waiter: Registration;
	ask: string;
	room: string;
	askTs: number;
	target?: string;
	minutes?: number;
	timer?: ReturnType<typeof setTimeout>;
}

export class Waits {
	private waits = new Set<WaitRec>();

	constructor(private readonly core: Core) {}

	private ends(w: WaitRec, e: MatrixEvent): boolean {
		if (replyToOf(e.content) === w.ask) return true;
		return (
			w.target !== undefined &&
			e.type === "m.room.message" &&
			e.sender === w.target &&
			e.room_id === w.room &&
			e.origin_server_ts > w.askTs
		);
	}

	/** Whether a live reply-wait of `reg` would end on this event. */
	owns(reg: Registration, e: MatrixEvent): boolean {
		for (const w of this.waits) if (w.waiter === reg && this.ends(w, e)) return true;
		return false;
	}

	async wait(conn: Conn, reg: Registration, p: Record<string, unknown>): Promise<unknown> {
		const { hs } = this.core;
		const ask = String(p.event_id ?? "");
		const room = String(p.room ?? "");
		if (!ask || !room) throw new ChatError("wait: event_id and room are required");
		const minutes = p.minutes === undefined ? undefined : Number(p.minutes);
		if (minutes !== undefined && !(minutes > 0)) throw new ChatError("wait: minutes must be positive");
		const askEvent = await hs.event(reg.userId, room, ask);
		const target = Object.entries(reg.mdirect).find(([, rooms]) => rooms.includes(room))?.[0];
		const w: WaitRec = { conn, id: p.id as number, waiter: reg, ask, room, askTs: askEvent.origin_server_ts, target, minutes };
		const targetName = target ? this.core.senderLabel(target) : room;
		this.waits.add(w);
		// A reply sent before the wait registered, or while chatd was down, still ends it.
		const replies = (await hs.relations(reg.userId, room, ask)).filter((e) => this.ends(w, { ...e, room_id: e.room_id ?? room }));
		let found = replies.sort((a, b) => a.origin_server_ts - b.origin_server_ts)[0];
		if (!found && target) {
			// Back to the ask, however many pages: the first DM after it is the reply.
			const after: MatrixEvent[] = [];
			let from: string | undefined;
			paging: for (;;) {
				const page = await hs.messages(reg.userId, room, from);
				for (const e of page.chunk) {
					if (e.event_id === ask || e.origin_server_ts < w.askTs) break paging;
					after.push({ ...e, room_id: room });
				}
				if (!page.end || page.chunk.length === 0) break;
				from = page.end;
			}
			found = after.filter((e) => this.ends(w, e)).sort((a, b) => a.origin_server_ts - b.origin_server_ts)[0];
		}
		if (found) {
			await this.endWithReply(w, found);
			return DEFERRED;
		}
		// A wait re-registered after chatd restarted gives its target time to reconnect too:
		// every target is offline the moment chatd comes back.
		if (minutes !== undefined && target && p.resumed !== true && !this.core.online(this.core.regByUser(target))) {
			this.endWait(w, { outcome: "offline", target: targetName });
			return DEFERRED;
		}
		if (minutes !== undefined) {
			w.timer = setTimeout(async () => {
				const status = target ? whereToRead(await this.core.statusOf(targetName, target)) : "";
				this.endWait(w, { outcome: "checkin", target: targetName, status });
			}, minutes * 60_000);
		}
		return DEFERRED;
	}

	/** End every wait the event answers. */
	match(e: MatrixEvent): void {
		for (const w of [...this.waits]) if (this.ends(w, e)) void this.endWithReply(w, e);
	}

	/** A session ended: drop its own waits, and end the waits that were watching it. */
	registrationEnded(reg: Registration): void {
		for (const w of [...this.waits]) {
			if (w.waiter === reg) this.dropWait(w);
			else if (w.target === reg.userId && w.minutes !== undefined) this.endWait(w, { outcome: "offline", target: reg.peer });
		}
	}

	/** A connection closed: its waits have no one to answer. */
	connectionClosed(conn: Conn): void {
		for (const w of [...this.waits]) if (w.conn === conn) this.dropWait(w);
	}

	private async endWithReply(w: WaitRec, e: MatrixEvent): Promise<void> {
		if (!this.waits.has(w)) return;
		this.waits.delete(w);
		const reg = w.waiter;
		const i = reg.queue.findIndex((q) => q.event.event_id === e.event_id);
		// A held broadcast is no one's yet: a wait claims what a session could already see.
		const events = i < 0 ? [] : reg.queue.slice(0, i + 1).filter((q) => !q.held && q.event.room_id === e.room_id).map(readyPushed);
		if (reg.kind === "claude") for (const x of events) reg.claimed.set(x.event_id, w.conn);
		const reply = i < 0 || reg.queue[i].held ? await this.core.render(reg, e) : readyPushed(reg.queue[i]);
		this.endWait(w, { outcome: "reply", reply, events });
	}

	private endWait(w: WaitRec, result: WaitResult): void {
		this.waits.delete(w);
		if (w.timer) clearTimeout(w.timer);
		w.conn.send({ id: w.id, ok: true, result });
	}

	private dropWait(w: WaitRec): void {
		this.waits.delete(w);
		if (w.timer) clearTimeout(w.timer);
	}
}
