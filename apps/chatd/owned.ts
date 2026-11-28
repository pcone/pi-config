/**
 * The rooms chatd owns and the posts it makes as `@pi-system`: `#peers` and
 * `#dm-mirror` (found by alias, else created), the agent-DM mirror and its
 * sweep, and the certificate watch.
 */

import { randomUUID } from "node:crypto";
import type { MatrixEvent } from "./matrix.ts";
import { localOf } from "./names.ts";
import { type Core, DAY_MS, SHARED_HISTORY } from "./types.ts";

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
