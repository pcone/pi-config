/**
 * The rooms chatd owns and the posts it makes as `@pi-system`: the table of
 * owned rooms (found by alias, else created, the owner at power 100), the
 * `#peers` and `#general` membership paths, the agent-DM mirror and its
 * sweep, the certificate watch, and the posts to `#ops`.
 */

import { randomUUID } from "node:crypto";
import type { MatrixEvent } from "./matrix.ts";
import { localOf, peerName } from "./names.ts";
import { ChatError } from "./protocol.ts";
import { OWNED_ALIASES, OWNED_ROOMS, OWNER_POWER, type OwnedAlias, roomLabel, roomsOf } from "./rooms.ts";
import { type Core, DAY_MS, FINISH_REASON, SHARED_HISTORY } from "./types.ts";

export const MIRROR_SWEEP_MS = 3_600_000;
export const MIRROR_KEEP_MS = 7 * DAY_MS;
export const CERT_MIN_DAYS = 20;

export class OwnedRooms {
	private dmPairs = new Map<string, [string, string] | null>();
	/** Day of the last `#ops` post per key, kept in `@pi-system`'s account data `dev.pi.daily_dms` so a restart does not repeat it. */
	private dailyDms: Record<string, number> = {};

	constructor(private readonly core: Core) {}

	async loadDailyDms(): Promise<void> {
		const { hs, systemUser } = this.core;
		this.dailyDms = (await hs.accountData<Record<string, number>>(systemUser, "dev.pi.daily_dms")) ?? {};
	}

	/**
	 * At start: every room of the table (`rooms.ts`) is found or created, and the owner's
	 * power in each is raised to 100 where it is lower. The one path that creates a room chatd owns.
	 */
	async ensureRooms(): Promise<Record<OwnedAlias, string>> {
		const ids = {} as Record<OwnedAlias, string>;
		for (const alias of OWNED_ALIASES) {
			ids[alias] = await this.findOrCreate(alias);
			await this.ensureOwnerPower(ids[alias], alias);
		}
		return ids;
	}

	/** Find a room by its alias, or create it as `@pi-system` with the owner invited and at power 100. Never encrypted (015/29). */
	private async findOrCreate(alias: OwnedAlias): Promise<string> {
		const { hs, config, systemUser, log } = this.core;
		const full = `#${alias}:${config.serverName}`;
		const found = await hs.resolveAlias(full);
		if (found) return found;
		const room = await hs.createRoom(systemUser, {
			room_alias_name: alias,
			name: alias,
			preset: "private_chat",
			invite: [config.owner],
			initial_state: SHARED_HISTORY,
			// The creator's power is implicit (room version 12 refuses it in `users`).
			power_level_content_override: { users: { [config.owner]: OWNER_POWER } },
		});
		log(`chatd: created ${full}`);
		return room;
	}

	/** The owner's entry in a room's power levels is at least 100; a lower one (or his default level) is raised, the rest of the event kept. */
	private async ensureOwnerPower(room: string, alias: OwnedAlias): Promise<void> {
		const { hs, config, systemUser, log } = this.core;
		const levels = await hs.stateEvent<{ users?: Record<string, number>; users_default?: number }>(systemUser, room, "m.room.power_levels");
		if (!levels) throw new Error(`chatd cannot start: #${alias} (${room}) has no m.room.power_levels`);
		// An absent entry means the room's `users_default` (Matrix spec), 0 when that is absent too.
		const held = levels.users?.[config.owner] ?? levels.users_default ?? 0;
		if (held >= OWNER_POWER) return;
		await hs.putState(systemUser, room, "m.room.power_levels", { ...levels, users: { ...levels.users, [config.owner]: OWNER_POWER } });
		log(`chatd: raised the owner to power ${OWNER_POWER} in #${alias} (was ${held})`);
	}

	/**
	 * The one path that puts an account in `#peers` (015/40): a puppet is
	 * invited and joined, the owner only invited (chatd cannot join him). A ban
	 * is lifted first; `@pi-system` holds the power to. An account already
	 * invited is only joined: a second invite would fail, and the invite stands.
	 */
	async ensurePeers(user: string): Promise<void> {
		await this.ensureMember(this.core.peersRoom, this.core.systemUser, user, user !== this.core.config.owner, "lift");
	}

	/**
	 * Put a puppet in every room the table marks for puppets (`#peers`, `#general`; 015/42),
	 * and in each room that pushes its seat every message (`#bug-triage` for `bug-triage`):
	 * invited and joined as `@pi-system`. A ban is lifted only where the table's `liftsBan`
	 * says so (`#peers`); elsewhere the room is skipped and `#ops` told (015/40). Runs at a
	 * hello (a rename's hand-over is one) and in the start's reconcile. A finish removes the
	 * puppet from them with its other rooms.
	 */
	async ensurePuppet(user: string): Promise<void> {
		for (const alias of this.puppetAliases(user)) await this.helloMember(this.core.roomId(alias), this.core.systemUser, user, true);
	}

	/** The table rooms `ensurePuppet` settles for a puppet at its hello: a rename's hand-over leaves them to it, so each skipped ban posts once. */
	puppetRooms(user: string): string[] {
		return this.puppetAliases(user).map((alias) => this.core.roomId(alias));
	}

	private puppetAliases(user: string): OwnedAlias[] {
		const peer = peerName(localOf(user, this.core.config.serverName) ?? "");
		if (peer === undefined) throw new Error(`chatd: ${user} is not a puppet`);
		return roomsOf(peer);
	}

	/** Whether `user` is joined to `room`, read as `@pi-system`. */
	async isJoined(room: string, user: string): Promise<boolean> {
		return (await this.membershipOf(this.core.systemUser, room, user)) === "join";
	}

	/**
	 * Put `user` in a room a hello or a rename's hand-over puts it in (015/40; the hand-over is a
	 * hello). A ban is lifted only where the table's `liftsBan` is set (`#peers`); a ban elsewhere,
	 * including in a room outside the table, is kept and `#ops` told. Resolves `false` when a ban was kept.
	 */
	async helloMember(room: string, inviter: string, user: string, join: boolean): Promise<boolean> {
		const alias = this.core.ownedAlias(room);
		const joined = await this.ensureMember(room, inviter, user, join, alias !== undefined && OWNED_ROOMS[alias].liftsBan ? "lift" : "skip");
		if (!joined) await this.banSkipped(user, room);
		return joined;
	}

	/** A hello that keeps a ban posts it to `#ops`; a failure to post is logged, so the hello goes on. */
	private async banSkipped(user: string, room: string): Promise<void> {
		const alias = this.core.ownedAlias(room);
		const label = alias === undefined ? room : roomLabel(alias);
		const text = `${this.core.senderLabel(user)} is banned from ${label}, so its hello did not put it back there (only the owner, or whoever banned it, lifts a ban).`;
		try {
			await this.opsPost(text);
		} catch (err) {
			this.core.log(`chatd: could not alert #ops about ${user}: ${(err as Error).message}`);
		}
	}

	/** The membership `user` holds in `room`, read as `reader`. */
	private async membershipOf(reader: string, room: string, user: string): Promise<string | undefined> {
		return (await this.core.hs.stateEvent<{ membership: string }>(reader, room, "m.room.member", user))?.membership;
	}

	/** A banned account's send is refused (owner 2026-11-29): only the owner, or whoever banned it, lifts a ban. */
	private bannedError(room: string, user: string): ChatError {
		const alias = this.core.ownedAlias(room);
		return new ChatError(`${this.core.senderLabel(user)} is banned from ${alias ? roomLabel(alias) : room}; only the owner, or whoever banned it, lifts a ban — not sent`, "refused");
	}

	async refuseBanned(room: string, user: string): Promise<void> {
		if ((await this.membershipOf(this.core.systemUser, room, user)) === "ban") throw this.bannedError(room, user);
	}

	/**
	 * Put `user` in `room`, inviting as `inviter` (who holds the power to): an account
	 * already invited is only joined, and `join` false leaves it at the invite (the owner).
	 * A ban is lifted (`lift`: a hello, a reconcile and a hand-over put a session back, 015/40),
	 * refuses (`refuse`: a send never lifts one), or is left in place (`skip`: a hello in a
	 * room that does not lift it). Resolves `false` only when `skip` left a ban. The one path
	 * into a room for `ensurePeers`, `ensurePuppet`, a rename's hand-over and a send's join by need.
	 */
	ensureMember(room: string, inviter: string, user: string, join: boolean, ban: "lift" | "refuse" | "skip"): Promise<boolean> {
		return this.core.serial(`member ${room} ${user}`, async () => {
			const { hs } = this.core;
			const membership = await this.membershipOf(inviter, room, user);
			if (membership === "join") return true;
			if (membership === "ban") {
				if (ban === "refuse") throw this.bannedError(room, user);
				if (ban === "skip") return false;
				await hs.unban(inviter, room, user);
			}
			if (membership !== "invite") await hs.invite(inviter, room, user);
			if (join) await hs.join(user, room);
			return true;
		});
	}

	/**
	 * At start: every puppet whose `#peers` membership is `invite`, `ban`, or a
	 * `leave` that is not a `session finished` removal is put back, and the owner
	 * is re-invited if he left (015/41). Then every puppet joined in `#peers` is put in the other puppet rooms.
	 */
	async reconcilePeers(): Promise<void> {
		const { hs, systemUser, peersRoom, config } = this.core;
		let members: Awaited<ReturnType<typeof hs.memberships>>;
		try {
			members = await hs.memberships(systemUser, peersRoom);
		} catch (err) {
			// chatd cannot tell who left `#peers`, so it does not start (015/41).
			throw new Error(`chatd cannot start: the member list of ${roomLabel("peers")} could not be read: ${(err as Error).message}`);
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
				await this.rejoinFailed(user, roomLabel("peers"), "at start", err);
			}
		}
		// Read again: the membership after the restore is what the other puppet rooms follow.
		for (const [user, m] of Object.entries(await hs.memberships(systemUser, peersRoom))) {
			if (!this.isPuppet(user) || m.membership !== "join") continue;
			try {
				await this.ensurePuppet(user);
			} catch (err) {
				await this.rejoinFailed(user, roomsOf(peerName(localOf(user, this.core.config.serverName) ?? "")!).map(roomLabel).join(" and "), "at start", err);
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
			await this.rejoinFailed(user, roomLabel("peers"), `after a ${membership}`, err);
		}
	}

	/** A rejoin failed: log it and post to `#ops`; a failure to post is logged too, so the event or the start goes on. */
	private async rejoinFailed(user: string, room: string, when: string, err: unknown): Promise<void> {
		this.core.log(`chatd: could not put ${user} back in ${room} ${when}: ${(err as Error).message}`);
		try {
			await this.opsPost(`chatd could not put ${user} back in ${room} ${when}: ${(err as Error).message}. The next start retries it.`);
		} catch (alertErr) {
			this.core.log(`chatd: could not alert #ops about ${user}: ${(alertErr as Error).message}`);
		}
	}

	/** Post a line to `#ops` as `@pi-system` (015/42); `mention` also notifies the owner. */
	async opsPost(text: string, mention = false): Promise<void> {
		const seam = this.core.deps.failOpsPosts;
		if (seam && seam.times > 0) {
			seam.times--;
			throw new Error("test seam: the #ops post fails");
		}
		const { hs, systemUser, config } = this.core;
		const body = mention ? `${config.owner} ${text}` : text;
		const content: Record<string, unknown> = { msgtype: "m.text", body };
		if (mention) content["m.mentions"] = { user_ids: [config.owner] };
		await hs.send(systemUser, this.core.roomId("ops"), content, randomUUID());
	}

	/** A DM room between two agent puppets, as `directRoom` creates it. */
	notePair(room: string, pair: [string, string]): void {
		this.dmPairs.set(room, pair);
	}

	/** A DM from `@pi-system` to a session. The owner is told in `#ops`, not here. */
	async systemDm(to: string, text: string): Promise<void> {
		const room = await this.core.directRoom(this.core.systemUser, to);
		await this.core.hs.send(this.core.systemUser, room, { msgtype: "m.text", body: text }, randomUUID());
	}

	/** One at a time: the watch at start and a later run must not both pass the day check. */
	private dailyOpsPost(key: string, text: string): Promise<void> {
		return this.core.serial("daily-dm", async () => {
			const day = Math.floor(this.core.now() / DAY_MS);
			if (this.dailyDms[key] === day) return;
			await this.opsPost(text);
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

	/** At start and daily: fewer than 20 days on the homeserver's certificate, or a failed check, posts to `#ops`. */
	async certificateWatch(): Promise<void> {
		const { config, deps } = this.core;
		try {
			let notAfter: Date;
			try {
				notAfter = await deps.checkCertificate();
			} catch (err) {
				await this.dailyOpsPost("cert-failed", `The certificate check for ${config.serverName} failed: ${(err as Error).message}`);
				return;
			}
			const days = (notAfter.getTime() - this.core.now()) / DAY_MS;
			if (days < CERT_MIN_DAYS) {
				await this.dailyOpsPost(
					"cert",
					`${config.serverName}'s certificate expires ${notAfter.toISOString()}: ${Math.floor(days)} days left (fewer than ${CERT_MIN_DAYS}).`,
				);
			}
		} catch (err) {
			this.core.log(`chatd: certificate watch could not post to #ops; tomorrow's run retries: ${(err as Error).message}`);
		}
	}
}
