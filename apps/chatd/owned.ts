/**
 * The rooms chatd owns and the posts it makes as `@pi-system`: `#peers` and
 * `#dm-mirror` (found by alias, else created), the agent-DM mirror and its
 * sweep, and the certificate watch.
 */

import { randomUUID } from "node:crypto";
import type { MatrixEvent } from "./matrix.ts";
import { localOf } from "./names.ts";
import { type Core, DAY_MS, FINISH_REASON, SHARED_HISTORY } from "./types.ts";

export const MIRROR_SWEEP_MS = 3_600_000;
export const MIRROR_KEEP_MS = 7 * DAY_MS;
export const CERT_MIN_DAYS = 20;

export class OwnedRooms {
	private dmPairs = new Map<string, [string, string] | null>();
	/** Day of the last owner DM per key, kept in `@pi-system`'s account data `dev.pi.daily_dms` so a restart does not repeat it. */
	private dailyDms: Record<string, number> = {};

	constructor(private readonly core: Core) {}

	async loadDailyDms(): Promise<void> {
		const { hs, systemUser } = this.core;
		this.dailyDms = (await hs.accountData<Record<string, number>>(systemUser, "dev.pi.daily_dms")) ?? {};
	}

	/** Find a room chatd owns by its alias, or create it as `@pi-system`. Never encrypted (015/29). */
	async room(alias: string, invite: string[]): Promise<string> {
		const { hs, config, systemUser, log } = this.core;
		const full = `#${alias}:${config.serverName}`;
		const found = await hs.resolveAlias(full);
		if (found) return found;
		const room = await hs.createRoom(systemUser, {
			room_alias_name: alias,
			name: alias,
			preset: "private_chat",
			invite,
			initial_state: SHARED_HISTORY,
		});
		log(`chatd: created ${full}`);
		return room;
	}

	/**
	 * The one path that puts an account in `#peers` (015/40): a puppet is
	 * invited and joined, the owner only invited (chatd cannot join him). A ban
	 * is lifted first; `@pi-system` holds the power to. An account already
	 * invited is only joined: a second invite would fail, and the invite stands.
	 */
	ensurePeers(user: string): Promise<void> {
		return this.ensureMember(this.core.peersRoom, this.core.systemUser, user, user !== this.core.config.owner);
	}

	/**
	 * Put `user` in `room`, inviting as `inviter` (who holds the power to): a ban
	 * is lifted, an account already invited is only joined, and `join` false
	 * leaves it at the invite (the owner). The one path into a room for
	 * `ensurePeers` and a rename's hand-over.
	 */
	ensureMember(room: string, inviter: string, user: string, join: boolean): Promise<void> {
		return this.core.serial(`member ${room} ${user}`, async () => {
			const { hs } = this.core;
			const membership = (await hs.stateEvent<{ membership: string }>(inviter, room, "m.room.member", user))?.membership;
			if (membership === "join") return;
			if (membership === "ban") await hs.unban(inviter, room, user);
			if (membership !== "invite") await hs.invite(inviter, room, user);
			if (join) await hs.join(user, room);
		});
	}

	/**
	 * At start: every puppet whose `#peers` membership is `invite`, `ban`, or a
	 * `leave` that is not a `session finished` removal is put back, and the owner
	 * is re-invited if he left (015/41).
	 */
	async reconcilePeers(): Promise<void> {
		const { hs, systemUser, peersRoom, config } = this.core;
		let members: Awaited<ReturnType<typeof hs.memberships>>;
		try {
			members = await hs.memberships(systemUser, peersRoom);
		} catch (err) {
			// chatd cannot tell who left `#peers`, so it does not start (015/41).
			throw new Error(`chatd cannot start: the member list of #peers could not be read: ${(err as Error).message}`);
		}
		for (const [user, m] of Object.entries(members)) {
			const lapsed =
				user === config.owner
					? m.membership === "leave" || m.membership === "ban"
					: this.isPuppet(user) && m.membership !== "join" && !this.finished(user, m.membership, m.sender, m.reason);
			if (!lapsed) continue;
			// One puppet's failed rejoin is told to the owner and skipped, so chatd starts; the next start retries it.
			try {
				await this.ensurePeers(user);
			} catch (err) {
				await this.rejoinFailed(user, "at start", err);
			}
		}
	}

	private isPuppet(user: string): boolean {
		return user !== this.core.systemUser && !!localOf(user, this.core.config.serverName)?.startsWith("pi-");
	}

	/** Whether a membership is the removal that finishes a session: a leave with its reason, by `@pi-system` or, where the kick was refused, by the puppet itself. */
	private finished(user: string, membership: string, sender: string, reason: string | undefined): boolean {
		return membership === "leave" && (sender === this.core.systemUser || sender === user) && reason === FINISH_REASON;
	}

	/**
	 * A member event of `#peers`: a leave or ban of a puppet, or the owner's
	 * leave, is undone in the same transaction unless it finishes a session. A
	 * rejoin that fails fails that event alone: the owner is told, and the next
	 * start retries it (015/41).
	 */
	async undoRemoval(e: MatrixEvent): Promise<void> {
		const user = e.state_key ?? "";
		const membership = e.content.membership as string;
		if (membership !== "leave" && membership !== "ban") return;
		if (user !== this.core.config.owner && !this.isPuppet(user)) return;
		if (this.finished(user, membership, e.sender, e.content.reason as string | undefined)) return;
		try {
			await this.ensurePeers(user);
		} catch (err) {
			await this.rejoinFailed(user, `after a ${membership}`, err);
		}
	}

	/** A rejoin failed: log it and tell the owner; a failure to tell is logged too, so the event or the start goes on. */
	private async rejoinFailed(user: string, when: string, err: unknown): Promise<void> {
		this.core.log(`chatd: could not put ${user} back in #peers ${when}: ${(err as Error).message}`);
		try {
			await this.alert(`chatd could not put ${user} back in #peers ${when}: ${(err as Error).message}. The next start retries it.`);
		} catch (alertErr) {
			this.core.log(`chatd: could not alert the owner about ${user}: ${(alertErr as Error).message}`);
		}
	}

	/** Tell the owner something needs him. WO-chat-rooms moves this to `#ops`: change this one line. */
	alert(text: string): Promise<void> {
		return this.systemDm(this.core.config.owner, text);
	}

	/** A DM room between two agent puppets, as `directRoom` creates it. */
	notePair(room: string, pair: [string, string]): void {
		this.dmPairs.set(room, pair);
	}

	async systemDm(to: string, text: string): Promise<void> {
		const room = await this.core.directRoom(this.core.systemUser, to);
		await this.core.hs.send(this.core.systemUser, room, { msgtype: "m.text", body: text }, randomUUID());
	}

	/** One at a time: the watch at start and a later run must not both pass the day check. */
	private dailyOwnerDm(key: string, text: string): Promise<void> {
		return this.core.serial("daily-dm", async () => {
			const day = Math.floor(this.core.now() / DAY_MS);
			if (this.dailyDms[key] === day) return;
			await this.systemDm(this.core.config.owner, text);
			this.dailyDms = { ...this.dailyDms, [key]: day };
			await this.core.hs.putAccountData(this.core.systemUser, "dev.pi.daily_dms", this.dailyDms);
		});
	}

	/** Whether the room is a DM between two agent puppets (015/32), with the pair. */
	private async agentPair(room: string, sender: string): Promise<[string, string] | null> {
		const { hs, config, systemUser } = this.core;
		if (this.dmPairs.has(room)) return this.dmPairs.get(room)!;
		let pair: [string, string] | null = null;
		const members = Object.keys(await hs.joinedMembers(sender, room));
		const puppets = members.filter((m) => m !== systemUser && localOf(m, config.serverName)?.startsWith("pi-"));
		if (members.length === 2 && puppets.length === 2) {
			const direct = (await hs.accountData<Record<string, string[]>>(sender, "m.direct")) ?? {};
			const other = puppets.find((p) => p !== sender)!;
			if (direct[other]?.includes(room)) pair = [sender, other];
		}
		// A room with one member so far may still become a DM: decide again later.
		if (members.length >= 2) this.dmPairs.set(room, pair);
		return pair;
	}

	/** Copy an agent-to-agent DM into `#dm-mirror`. */
	async mirror(e: MatrixEvent): Promise<void> {
		const { hs, config, systemUser, mirrorRoom, deps } = this.core;
		if (e.room_id === mirrorRoom || e.sender === systemUser) return;
		if (!localOf(e.sender, config.serverName)?.startsWith("pi-")) return;
		const pair = await this.agentPair(e.room_id, e.sender);
		if (!pair) return;
		const to = pair[0] === e.sender ? pair[1] : pair[0];
		const body = `${this.core.senderLabel(e.sender)} → ${this.core.senderLabel(to)}: ${String(e.content.body ?? "")}\nhttps://matrix.to/#/${e.room_id}/${e.event_id}`;
		await hs.send(systemUser, mirrorRoom, { msgtype: "m.notice", body, "dev.pi.original": e.event_id }, `mirror-${e.event_id}`);
		deps.afterMirrorCopy?.();
	}

	/** Redact `#dm-mirror` copies older than 7 days. Its next hourly run is the retry. */
	async sweepMirror(): Promise<number> {
		const { hs, systemUser, mirrorRoom } = this.core;
		let redacted = 0;
		try {
			const cutoff = this.core.now() - MIRROR_KEEP_MS;
			let from: string | undefined;
			for (;;) {
				const page = await hs.messages(systemUser, mirrorRoom, from);
				for (const e of page.chunk) {
					if (e.type !== "m.room.message" || e.sender !== systemUser) continue;
					if (e.origin_server_ts >= cutoff || Object.keys(e.content).length === 0) continue;
					await hs.redact(systemUser, mirrorRoom, e.event_id, `sweep-${e.event_id}`);
					redacted++;
				}
				if (!page.end || page.chunk.length === 0) break;
				from = page.end;
			}
		} catch (err) {
			this.core.log(`chatd: mirror sweep failed; the next run retries: ${(err as Error).message}`);
		}
		return redacted;
	}

	/** At start and daily: fewer than 20 days on the homeserver's certificate, or a failed check, DMs the owner. */
	async certificateWatch(): Promise<void> {
		const { config, deps } = this.core;
		try {
			let notAfter: Date;
			try {
				notAfter = await deps.checkCertificate();
			} catch (err) {
				await this.dailyOwnerDm("cert-failed", `The certificate check for ${config.serverName} failed: ${(err as Error).message}`);
				return;
			}
			const days = (notAfter.getTime() - this.core.now()) / DAY_MS;
			if (days < CERT_MIN_DAYS) {
				await this.dailyOwnerDm(
					"cert",
					`${config.serverName}'s certificate expires ${notAfter.toISOString()}: ${Math.floor(days)} days left (fewer than ${CERT_MIN_DAYS}).`,
				);
			}
		} catch (err) {
			this.core.log(`chatd: certificate watch could not DM the owner; tomorrow's run retries: ${(err as Error).message}`);
		}
	}
}
