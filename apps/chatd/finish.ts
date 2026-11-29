/**
 * A finished session's account leaves (015/41): the puppet is removed from
 * every room with the reason `session finished`, its `dev.pi.*` profile fields
 * are emptied and its account data dropped. The bare user id and the messages
 * it sent remain. A finished session that resumes rejoins `#peers` at its hello.
 *
 * Only chatd finishes a session, by its own rules: the sweeps (`sweepExits`,
 * `sweepStale`) for a subagent or an unnamed scripted session whose process
 * has exited and an unnamed owner-started session 3 days out of contact, and
 * `finish` itself for a rename's old account and an unnamed Claude session's
 * quit. There is no manual finish and no socket verb.
 */

import { type OwnerProbe, defaultOwnerProbe } from "../../extensions/lib/subagent-state.ts";
import { HomeserverError } from "./matrix.ts";
import { SESSION_ID } from "./names.ts";
import { type Core, DAY_MS, FINISH_REASON } from "./types.ts";

/** An unnamed owner-started session is finished after this long out of contact. */
export const STALE_MS = 3 * DAY_MS;
/** How often the 3-day mark is checked; process exits are checked in every presence pass. */
export const STALE_SWEEP_MS = 3_600_000;

/** Profile fields a finish empties before the puppet leaves `#peers`. */
const PROFILE_FIELDS = ["dev.pi.kind", "dev.pi.session", "dev.pi.session_file", "dev.pi.cwd", "dev.pi.model"];
/**
 * The fields the sweeps decide on. A finish empties them after the puppet has left
 * `#peers`, the one room the sweeps enumerate: a finish that stops part way leaves
 * the puppet in `#peers` with its markers, and the next sweep finishes it.
 */
const MARKER_FIELDS = ["dev.pi.last_seen", "dev.pi.pid", "dev.pi.pid_start"];
/** Every account-data type chatd writes on a puppet. */
const ACCOUNT_DATA = ["m.direct", "dev.pi.pushed", "dev.pi.invites_pushed", "dev.pi.last_correspondent", "dev.pi.autoreply"];

/** The name a session gets when nothing names it: `<kind>-<session id>`. */
export function isUnnamed(peer: string): boolean {
	return new RegExp(`^(pi|claude)-${SESSION_ID}$`).test(peer);
}

/** A subagent's name is its session id. */
export function isSubagentName(peer: string): boolean {
	return /^subagent-[0-9a-f-]+$/.test(peer);
}

/** Whether a session of this name and kind records its process in its profile: a subagent and an unnamed pi session (finished when it exits), and a Claude session (restored from it at chatd's start). */
export function recordsProcess(peer: string, kind: string): boolean {
	return kind === "subagent" || kind === "claude" || (kind === "pi" && isUnnamed(peer));
}

export class Finisher {
	/** A pass that is still running makes the next one skip, so a slow homeserver cannot stack them. */
	private running = new Set<string>();

	constructor(
		private readonly core: Core,
		private readonly probe: OwnerProbe = defaultOwnerProbe,
	) {}

	/** Run `fn` with the puppet's finish key held: `register` and `finish` never overlap, so one cannot see the other half done. */
	async exclusive<T>(user: string, fn: () => Promise<T>): Promise<T> {
		return this.core.serial(`finish ${user}`, async () => {
			const hold = this.core.deps.keyHoldMs;
			if (hold) {
				// Test seam: lets a row put a hello and a finish on the key at once.
				this.core.log(`chatd: holding the finish key of ${user} for ${hold} ms`);
				await new Promise((resolve) => setTimeout(resolve, hold));
			}
			return fn();
		});
	}

	/**
	 * Record a watched session's process in its profile: the start token first, then
	 * the pid, because a sweep keys on the pid and must never see one without its token.
	 */
	async recordProcess(user: string, watched: { pid: string; start: string } | null): Promise<void> {
		await this.core.hs.setProfileField(user, "dev.pi.pid_start", watched?.start ?? "");
		await this.core.hs.setProfileField(user, "dev.pi.pid", watched?.pid ?? "");
	}

	/**
	 * Finish the puppet: out of every room, profile fields empty, account data
	 * empty. Safe to repeat. Under the finish key it re-reads what the caller saw:
	 * no session may hold the account, and `due` must still hold on the profile as
	 * it is now. Returns false, doing nothing, otherwise. `#peers` is left last
	 * (see `MARKER_FIELDS`).
	 */
	finish(user: string, due: (profile: Record<string, unknown>) => boolean | Promise<boolean>): Promise<boolean> {
		return this.exclusive(user, async () => {
			if (this.core.regByUser(user)) return false;
			const { hs, peersRoom } = this.core;
			if (!(await due((await hs.profile(user, this.core.systemUser)) ?? {}))) return false;
			const rooms = new Set([...(await hs.joinedRooms(user)), ...Object.keys((await hs.sync(user)).rooms?.invite ?? {})]);
			// A puppet cannot write a room's account data after it has left the room.
			for (const room of rooms) await hs.putAccountData(user, "dev.pi.pushed", {}, room);
			for (const room of rooms) if (room !== peersRoom) await this.remove(user, room);
			this.seamStop("rooms");
			for (const type of ACCOUNT_DATA) await hs.putAccountData(user, type, {});
			for (const field of PROFILE_FIELDS) await hs.setProfileField(user, field, "");
			this.seamStop("profile");
			if (rooms.has(peersRoom)) await this.remove(user, peersRoom);
			for (const field of MARKER_FIELDS) await hs.setProfileField(user, field, "");
			return true;
		});
	}

	/** Test seam: stop a finish part way, so a row can see the state a failed finish leaves and what finishes it. */
	private seamStop(after: "rooms" | "profile"): void {
		const seam = this.core.deps.failFinishAt;
		if (seam && seam.after === after && seam.times > 0) {
			seam.times--;
			throw new Error(`test seam: the finish stops after ${after}`);
		}
	}

	/** `@pi-system` kicks the puppet where it holds the power to; the puppet leaves the rooms it does not. */
	private async remove(user: string, room: string): Promise<void> {
		try {
			await this.core.hs.kick(this.core.systemUser, room, user, FINISH_REASON);
		} catch (err) {
			if (!(err instanceof HomeserverError) || err.status !== 403) throw err;
			await this.core.hs.leave(user, room, FINISH_REASON);
		}
	}

	/** Finish each watched session whose process (the pid and start token its hello carried) has exited. */
	sweepExits(): Promise<void> {
		return this.sweep("exits", (name) => isSubagentName(name) || isUnnamed(name), (user, p) => this.exitDue(user, p));
	}

	/** Finish each unnamed session, without a watched process, that has been out of contact for 3 days. */
	sweepStale(): Promise<void> {
		return this.sweep("stale", isUnnamed, (user, p) => this.staleDue(user, p));
	}

	/** The pid a profile records, or undefined when it records none. */
	private recordedPid(p: Record<string, unknown>): number | undefined {
		const pid = p["dev.pi.pid"];
		return typeof pid === "string" && pid !== "" ? Number(pid) : undefined;
	}

	/** The pid of the process a profile records while that process runs; undefined when none is recorded or it has exited. */
	liveProcess(user: string, p: Record<string, unknown>): number | undefined {
		const pid = this.recordedPid(p);
		return pid !== undefined && this.processAlive(user, p, pid) ? pid : undefined;
	}

	/** The pid whose exit finishes the session. A Claude session's record only serves the restore at chatd's start: the 3-day mark finishes it (015/41). */
	private watchedPid(p: Record<string, unknown>): number | undefined {
		return p["dev.pi.kind"] === "claude" ? undefined : this.recordedPid(p);
	}

	private async exitDue(user: string, p: Record<string, unknown>): Promise<boolean> {
		const pid = this.watchedPid(p);
		return pid !== undefined && !this.processAlive(user, p, pid);
	}

	private async staleDue(user: string, p: Record<string, unknown>): Promise<boolean> {
		if (this.watchedPid(p) !== undefined) return false;
		const seen = p["dev.pi.last_seen"];
		// A puppet from before the field existed: its clock starts now.
		if (typeof seen !== "string" || seen === "") {
			await this.core.stamp(user);
			return false;
		}
		if (!/^\d+$/.test(seen)) throw new Error(`dev.pi.last_seen is not a number: ${JSON.stringify(seen)}`);
		return this.core.now() - Number(seen) > STALE_MS;
	}

	/** Both passes, for the test entry point. */
	async sweepAll(): Promise<void> {
		await this.sweepExits();
		await this.sweepStale();
	}

	/**
	 * Whether the recorded process still runs: its pid exists and its start token
	 * is the one the hello recorded. A token that cannot be read, or was never
	 * recorded, is an error for that puppet: neither alive nor dead.
	 */
	private processAlive(user: string, p: Record<string, unknown>, pid: number): boolean {
		const recorded = p["dev.pi.pid_start"];
		if (typeof recorded !== "string" || recorded === "") throw new Error(`${user} has a pid but no recorded start token`);
		if (!this.probe.exists(pid) || this.probe.isZombie(pid)) return false;
		const current = this.probe.startToken(pid);
		if (current === null) throw new Error(`the start token of live pid ${pid} cannot be read`);
		return current === recorded;
	}

	/** One pass over the `#peers` members `include` names. One puppet's failure is logged and the pass goes on. */
	private async sweep(pass: string, include: (name: string) => boolean, due: (user: string, profile: Record<string, unknown>) => Promise<boolean>): Promise<void> {
		if (this.running.has(pass)) return;
		this.running.add(pass);
		try {
			for (const [name, user] of await this.core.peerNames()) {
				if (!include(name)) continue;
				try {
					if (await due(user, (await this.core.hs.profile(user, this.core.systemUser)) ?? {})) await this.finish(user, (p) => due(user, p));
				} catch (err) {
					this.core.log(`chatd: finish sweep (${pass}) of ${user} failed; the next pass retries: ${(err as Error).message}`);
				}
			}
		} finally {
			this.running.delete(pass);
		}
	}
}
