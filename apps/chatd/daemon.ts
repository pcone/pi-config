/**
 * chatd: the homeserver's application service and the local sessions' one
 * door to it (docs/design/chat.md). One puppet per peer; one Unix socket for
 * local clients; one appservice endpoint for the homeserver's transactions.
 *
 * State lives on the homeserver: membership, `m.direct`, notification levels
 * and `dev.pi.pushed` (the pushed-delivery marker). What chatd holds in memory
 * is the registry of live connections, their push queues and the live waits,
 * all rebuilt from the homeserver and the clients after a restart.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, statSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { basename, dirname, join } from "node:path";
import { defaultOwnerProbe } from "../../extensions/lib/subagent-state.ts";
import { CHAIN_WAIT_MS, type ReleaseFailure, WakeChains } from "./chain.ts";
import { NO_PUSH_CONTEXT, type PeerKind, type PushKind, type Recipient, classify, isBroadcast, pushKindOf, reachesThreadArm } from "./classify.ts";
import type { Config } from "./config.ts";
import { RELEASE_ATTEMPTS, chainPosters, drawHold, pausedAt, threadSize } from "./discussion.ts";
import { Homeserver, HomeserverError, type MatrixEvent, replyToOf, threadRootOf } from "./matrix.ts";
import { SYSTEM_LOCALPART, SYSTEM_NAME, localOf, localpart, peerName, userId, validatePeerName } from "./names.ts";
import { Finisher, STALE_SWEEP_MS, isUnnamed, recordsProcess } from "./finish.ts";
import { DISK_PASS_MS, DiskWatch } from "./disk.ts";
import { MIRROR_SWEEP_MS, OwnedRooms } from "./owned.ts";
import { type OwnedAlias, pushAllOf } from "./rooms.ts";
import { type AckResult, ChatError, type Hello, type HelloResult, type PeerEntry, type Pushed } from "./protocol.ts";
import { type Conn, type Core, DAY_MS, DEFERRED, type Deps, type Queued, type Registration, SHARED_HISTORY, type ThreadLookup, type ThreadRead, enterRoom, readyPushed } from "./types.ts";
import { TYPING_TIMEOUT_MS, Typing } from "./typing.ts";
import { Verbs } from "./verbs.ts";
import { Waits } from "./waits.ts";

export type { Deps } from "./types.ts";

export const PRESENCE_PASS_MS = 30_000;
/** Transaction event ids remembered for idempotency; older ones are re-checked against the marker instead. */
const PROCESSED_CAP = 10_000;

function sha(s: string): Buffer {
	return createHash("sha256").update(s).digest();
}

/** The repo a cwd belongs to: the nearest directory holding `.git`, else the cwd itself. */
function repoName(cwd: string): string {
	let dir = cwd;
	for (;;) {
		if (existsSync(join(dir, ".git"))) return basename(dir);
		const up = dirname(dir);
		if (up === dir) return basename(cwd) || "session";
		dir = up;
	}
}

/** The order a puppet's acks and pi turn ends share (`serial`). */
const ackKey = (reg: Registration) => `ack ${reg.userId}`;

export class Chatd implements Core {
	readonly hs: Homeserver;
	readonly now: () => number;
	readonly log: (line: string) => void;
	readonly systemUser: string;
	/** The socket verbs, the reply-wait registry and chatd's own rooms: modules over this `Core`. */
	private readonly verbs: Verbs;
	private readonly waits: Waits;
	private readonly owned: OwnedRooms;
	private readonly disk: DiskWatch;
	private readonly finisher: Finisher;
	/** The `@room` wake chains (015/46 as the owner ruled 2026-11-30): one per root event. */
	private readonly chains: WakeChains;
	/** Typing notices of the sessions handed a push (015/35). */
	private readonly typing: Typing;
	private regs = new Map<string, Registration>();
	private processed = new Set<string>();
	/** Serialized sections, by key: DM creation per pair, `m.direct` writes per user. */
	private locks = new Map<string, Promise<unknown>>();
	/** Registrations being built, by peer: a second hello waits (Claude) or is refused (pi). */
	private building = new Map<string, Promise<Registration>>();
	private kinds = new Map<string, PeerKind>();
	private roomLabels = new Map<string, string>();
	private encryptedNotified = new Set<string>();
	private systemDirect: Record<string, string[]> = {};
	/** Matrix presence chatd wants per puppet, and whether the last write landed. */
	private supersededRunning = false;
	private presence = new Map<string, { want: "online" | "offline"; status: string; written?: string }>();
	private connSeq = 0;
	private conns = new Set<Conn>();
	private roomIds?: Record<OwnedAlias, string>;
	/** `roomIds` inverted, set with it: a room id's table alias. */
	private roomAliases = new Map<string, OwnedAlias>();
	private http?: ReturnType<typeof Bun.serve>;
	private server?: Server;
	private timers: ReturnType<typeof setInterval>[] = [];
	/** The cancels of every one-shot timer `after` armed and has not fired; `stop` runs them. */
	private pending = new Set<() => void>();

	constructor(
		readonly config: Config,
		readonly deps: Deps,
	) {
		this.hs = new Homeserver(config.homeserver, config.asToken);
		this.now = deps.now ?? Date.now;
		this.log = deps.log ?? ((line) => console.error(line));
		this.systemUser = userId(SYSTEM_LOCALPART, config.serverName);
		this.kinds.set(this.systemUser, "system");
		this.owned = new OwnedRooms(this);
		this.disk = new DiskWatch(this, this.owned);
		this.finisher = new Finisher(this);
		this.verbs = new Verbs(this, this.owned);
		this.waits = new Waits(this);
		this.chains = new WakeChains({
			live: ({ reg, q }) => this.regs.get(reg.peer) === reg && reg.queue.includes(q),
			posters: async ({ reg, q }) =>
				chainPosters(await this.hs.thread(reg.userId, q.event.room_id, threadRootOf(q.event.content) ?? q.event), q.event, (u) => u !== this.systemUser && !!localOf(u, this.config.serverName)?.startsWith("pi-")),
			release: ({ reg, q }) => this.release(reg, q),
			withdraw: ({ reg, q }) => {
				const i = reg.queue.indexOf(q);
				if (i < 0) throw new Error(`chatd: withdraw: ${q.event.event_id} is not in ${reg.peer}'s queue`);
				reg.queue.splice(i, 1);
			},
			releaseFailed: ({ reg, q }, failures, err) => this.releaseFailed(reg, q, failures, err),
			retryMs: () => this.holdDraw(),
			after: (ms, fn) => this.after(ms, fn),
			waitMs: () => (this.deps.chainWaitMs ?? (() => CHAIN_WAIT_MS))(),
			random: this.deps.random ?? Math.random,
			log: this.log,
		});
		this.typing = new Typing({
			put: async (user, room, typing) => {
				await this.hs.setTyping(user, room, typing, TYPING_TIMEOUT_MS);
			},
			after: (ms, fn) => this.after(ms, fn),
			log: this.log,
		});
	}

	// ── lifecycle ─────────────────────────────────────────────────────────

	async start(): Promise<void> {
		await this.claimSocket();
		await this.hs.register(SYSTEM_LOCALPART);
		await this.hs.setDisplayName(this.systemUser, "pi-system");
		await this.hs.setProfileField(this.systemUser, "dev.pi.kind", "system");
		this.systemDirect = (await this.hs.accountData<Record<string, string[]>>(this.systemUser, "m.direct")) ?? {};
		await this.owned.loadDailyDms();
		await this.disk.load();
		this.roomIds = await this.owned.ensureRooms();
		this.roomAliases = new Map(Object.entries(this.roomIds).map(([alias, id]) => [id, alias as OwnedAlias]));
		await this.owned.reconcilePeers();
		// A failed post or an unreadable disk path fails the start here, before the socket and the timers exist.
		await this.owned.opsPost(`chatd started, socket ${this.config.socket}, appservice ${this.config.listen.host}:${this.config.listen.port}.`);
		this.logDiskFailures(await this.disk.run(true));
		// Before the socket opens: a client that connects finds its session registered.
		await this.restoreClaudeSessions();
		this.http = Bun.serve({
			hostname: this.config.listen.host,
			port: this.config.listen.port,
			fetch: (req) => this.onHttp(req),
		});
		await this.listenSocket();
		this.timers.push(setInterval(() => void this.presencePass(), this.deps.presencePassMs ?? PRESENCE_PASS_MS));
		this.timers.push(setInterval(() => void this.sweepMirror(), this.deps.sweepMs ?? MIRROR_SWEEP_MS));
		this.timers.push(setInterval(() => void this.certificateWatch(), DAY_MS));
		this.timers.push(setInterval(() => void this.diskWatch(), this.deps.diskPassMs ?? DISK_PASS_MS));
		this.timers.push(setInterval(() => void this.finisher.sweepStale().catch((err) => this.log(`chatd: stale sweep failed; the next pass retries: ${(err as Error).message}`)), this.deps.staleSweepMs ?? STALE_SWEEP_MS));
		void this.certificateWatch();
		this.log(`chatd: listening on ${this.config.socket} and ${this.config.listen.host}:${this.config.listen.port}`);
	}

	roomId(alias: OwnedAlias): string {
		const id = this.roomIds?.[alias];
		if (!id) throw new Error(`chatd: room #${alias} is not set up (the start has not found the owned rooms)`);
		return id;
	}

	get peersRoom(): string {
		return this.roomId("peers");
	}

	get mirrorRoom(): string {
		return this.roomId("dm-mirror");
	}

	/** Test and ops entry points: the mirror sweep and the certificate watch run on their own timers too. */
	sweepMirror(): Promise<number> {
		return this.owned.sweepMirror();
	}

	certificateWatch(): Promise<void> {
		return this.owned.certificateWatch();
	}

	/** The disk pass: on its own timer, and here for a row. A path that fails is logged; the next pass retries it. */
	async diskWatch(): Promise<void> {
		this.logDiskFailures(await this.disk.run(false));
	}

	private logDiskFailures(failed: string[]): void {
		for (const f of failed) this.log(`chatd: disk watch: ${f}; the next pass retries`);
	}

	/** Both finish passes at once (015/41): the test entry point. Process exits run in each presence pass, the 3-day mark hourly. */
	async finishSweep(): Promise<void> {
		await this.finisher.sweepAll();
		await this.sweepSuperseded();
	}

	/** Stamp a puppet that is still in `#peers`: one a finish has removed since is not stamped again. Runs under its finish key. */
	private async stampMember(user: string): Promise<void> {
		const m = await this.hs.stateEvent<{ membership: string }>(this.systemUser, this.peersRoom, "m.room.member", user);
		if (m?.membership === "join") await this.stamp(user);
		else this.log(`chatd: ${user} is not in #peers; its last_seen is not stamped`);
	}

	stamp(user: string): Promise<void> {
		return this.hs.setProfileField(user, "dev.pi.last_seen", String(this.now())).then(() => {});
	}

	async stop(): Promise<void> {
		for (const t of this.timers) clearInterval(t);
		for (const cancel of this.pending) cancel();
		this.pending.clear();
		this.http?.stop(true);
		for (const c of this.conns) c.socket.destroy();
		await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
	}

	private async claimSocket(): Promise<void> {
		const path = this.config.socket;
		if (!existsSync(path)) return;
		const live = await new Promise<boolean>((resolve) => {
			const s = createConnection(path);
			s.once("connect", () => {
				s.destroy();
				resolve(true);
			});
			s.once("error", () => resolve(false));
		});
		if (live) throw new Error(`chatd: something listens on ${path}; another chatd runs`);
		if (!statSync(path).isSocket()) throw new Error(`chatd: ${path} exists and is not a socket`);
		unlinkSync(path);
	}

	private listenSocket(): Promise<void> {
		this.server = createServer((socket) => this.onConnection(socket));
		const old = process.umask(0o177);
		return new Promise((resolve, reject) => {
			this.server!.once("error", reject);
			this.server!.listen(this.config.socket, () => {
				process.umask(old);
				chmodSync(this.config.socket, 0o600);
				resolve();
			});
		});
	}

	// ── the appservice endpoint ──────────────────────────────────────────

	private authorized(req: Request, url: URL): boolean {
		const header = req.headers.get("authorization");
		const given = header?.startsWith("Bearer ") ? header.slice(7) : url.searchParams.get("access_token");
		if (!given) return false;
		return timingSafeEqual(sha(given), sha(this.config.hsToken));
	}

	private async onHttp(req: Request): Promise<Response> {
		const url = new URL(req.url);
		if (!this.authorized(req, url)) {
			this.log(`chatd: refused ${req.method} ${url.pathname}: bad or missing hs_token`);
			return Response.json({ errcode: "M_FORBIDDEN" }, { status: 403 });
		}
		const m = /^\/_matrix\/app\/v1\/transactions\/([^/]+)$/.exec(url.pathname);
		if (req.method === "PUT" && m) {
			const body = (await req.json()) as { events?: MatrixEvent[] };
			try {
				for (const e of body.events ?? []) {
					if (this.processed.has(e.event_id)) continue;
					await this.onEvent(e);
					this.processed.add(e.event_id);
					if (this.processed.size > PROCESSED_CAP) this.processed.delete(this.processed.values().next().value!);
				}
				return Response.json({});
			} catch (err) {
				this.log(`chatd: transaction ${m[1]} failed, homeserver will redeliver: ${(err as Error).message}`);
				return Response.json({ errcode: "M_UNKNOWN" }, { status: 500 });
			}
		}
		if (url.pathname === "/_matrix/app/v1/ping") return Response.json({});
		return Response.json({ errcode: "M_NOT_FOUND" }, { status: 404 });
	}

	/** Every event of a transaction, push or not. A throw answers 500 (redelivery). */
	private async onEvent(e: MatrixEvent): Promise<void> {
		if (e.type === "m.room.member") await this.onMember(e);
		if (e.type === "m.room.encrypted") await this.onEncrypted(e);
		if (e.type === "m.room.message") {
			await this.owned.mirror(e);
			this.typing.posted(e.sender, e.room_id);
		}
		// One pass: one thread read serves every recipient of the event, and only when one of them needs it.
		await this.offerPass(async (offer) => {
			for (const reg of this.regs.values()) {
				if (reg.syncing) {
					reg.buffer.push(e);
					continue;
				}
				const invited = e.type === "m.room.member" && e.state_key === reg.userId;
				if (reg.rooms.has(e.room_id) || invited) await offer(reg, e);
			}
		});
		this.waits.match(e);
	}

	private async onMember(e: MatrixEvent): Promise<void> {
		const target = e.state_key ?? "";
		// 015/41: a puppet that left or was banned from `#peers`, or the owner who left, is put back in this transaction.
		if (e.room_id === this.peersRoom) await this.owned.undoRemoval(e);
		const local = localOf(target, this.config.serverName);
		if (!local || !local.startsWith("pi-") || target === this.systemUser) return;
		const membership = e.content.membership;
		const reg = this.regByUser(target);
		if (membership === "invite") {
			const direct = e.content.is_direct === true;
			const kind = reg?.kind ?? (await this.kindOf(target));
			if (direct || kind === "subagent") {
				await this.hs.register(local);
				await this.hs.join(target, e.room_id);
				reg?.rooms.add(e.room_id);
				if (direct) await this.recordDirect(target, e.sender, e.room_id);
				// Syncing: the backlog's next pass over joined rooms finds this one.
				if (reg && !reg.syncing) await this.catchUp(reg, e.room_id, undefined);
			} else if (reg && !reg.rooms.has(e.room_id)) {
				reg.invited.add(e.room_id);
			}
		} else {
			if (membership === "join") {
				if (reg) enterRoom(reg, e.room_id);
			} else if (reg) {
				reg.rooms.delete(e.room_id);
				reg.invited.delete(e.room_id);
			}
			// The invite, if one was pushed at a hello, is settled.
			await this.forgetInvites(target, (r) => r === e.room_id);
		}
	}

	private async onEncrypted(e: MatrixEvent): Promise<void> {
		this.log(`chatd: encrypted event in ${e.room_id} not delivered (agent rooms are unencrypted, 015/29)`);
		if (this.encryptedNotified.has(e.room_id)) return;
		await this.owned.opsPost(
			`An encrypted message was sent in ${await this.roomLabel(e.room_id)} (${e.room_id}). Agent rooms are unencrypted and agents cannot read encrypted messages, so it was not delivered.`,
		);
		this.encryptedNotified.add(e.room_id);
	}

	// ── classify, queue, deliver, ack ────────────────────────────────────

	private recipient(reg: Registration): Recipient {
		return {
			userId: reg.userId,
			peer: reg.peer,
			kind: reg.kind,
			membership: (room) => (reg.rooms.has(room) ? "join" : reg.invited.has(room) ? "invite" : undefined),
			isDirect: (room) => reg.directRooms.has(room),
			level: (room) => reg.levels.get(room) ?? "all",
		};
	}

	/**
	 * The one way events are offered to `classify`: `fn` offers each, sharing one thread memo, and
	 * when it ends the wake chains it added to start, so one event's recipients are all in the draw.
	 */
	private async offerPass(fn: (offer: (reg: Registration, e: MatrixEvent, deliver?: boolean) => Promise<void>) => Promise<void>): Promise<void> {
		const threads = this.threadLookup(new Map());
		try {
			await fn((reg, e, deliver = true) => this.offer(reg, e, threads, deliver));
		} finally {
			this.chains.startIdle();
		}
	}

	/** Queue `e` for `reg` when `classify` pushes it; deliver to a live pi connection. Called by `offerPass` only. */
	private async offer(reg: Registration, e: MatrixEvent, threads: ThreadLookup, deliver = true): Promise<void> {
		const recipient = this.recipient(reg);
		const pushAll = this.pushAllOf(e.room_id);
		// `classify` is synchronous: the thread is read first, and only for a recipient that reaches the thread arm.
		let thread = NO_PUSH_CONTEXT.thread;
		if (reachesThreadArm(e, e.room_id, recipient, pushAll)) {
			const read = await threads(reg.userId, e);
			thread = { participants: read.participants, paused: pausedAt(read, e, this.config.owner) };
		}
		const kind = pushKindOf(classify(e, e.room_id, recipient, { pushAll, thread }));
		if (kind === undefined) return;
		if (reg.queue.some((q) => q.event.event_id === e.event_id)) return;
		if (this.invitedAlready(reg, e)) return;
		// Acked already: a transaction redelivered after a restart, or a re-read page.
		// A same-millisecond neighbour of the marker is queued: a duplicate beats a loss.
		const m = reg.markers.get(e.room_id);
		if (m && (e.origin_server_ts < m.ts || e.event_id === m.id)) return;
		// A broadcast is rendered when it is released (015/46): a thread reply after its hold, an `@room` by its chain. A direct push never waits.
		if (kind === "thread") {
			const held: Queued = { event: e, kind };
			reg.queue.push(held);
			return this.hold(reg, held, 0);
		}
		if (kind === "room") {
			const held: Queued = { event: e, kind, held: { by: "chain" } };
			reg.queue.push(held);
			return this.chains.add(reg, held);
		}
		const q: Queued = { event: e, kind, pushed: await this.renderPush(reg, e, kind) };
		reg.queue.push(q);
		if (!deliver) return;
		this.deliverTo(reg, q);
	}

	private deliverTo(reg: Registration, q: Queued): void {
		if (reg.conn && !reg.conn.closed) this.pushTo(reg.conn, [q]);
		this.wakeWatch(reg);
	}

	/** A pi or subagent connection's one push path: each entry goes out as `{push}`. The session takes it into a turn at its ack. */
	private pushTo(conn: Conn, queued: Queued[]): void {
		for (const q of queued) conn.send({ push: readyPushed(q) });
	}

	/**
	 * The session now has these pushes (docs/design/chat.md § Typing notices): a pi or subagent
	 * session's ack (it acks what it injected), a Claude watch's answer, the prompt hook's mail.
	 * Its account shows typing in each message's room. An invite starts none (owner 2026-11-30).
	 */
	private handedOut(reg: Registration, pushed: Pushed[]): void {
		for (const p of pushed) if (p.what === "message") this.typing.start(reg.userId, p.room_id);
	}

	/** The one-shot timer of the hold, the wake chain and the typing notices: `fn` runs after `ms` unless the returned cancel runs first, or `stop` does. A reply-wait's check-in keeps its own (`waits.ts`). */
	private after(ms: number, fn: () => void): () => void {
		const timer = setTimeout(() => {
			this.pending.delete(cancel);
			fn();
		}, ms);
		const cancel = () => {
			clearTimeout(timer);
			this.pending.delete(cancel);
		};
		this.pending.add(cancel);
		return cancel;
	}

	/** One hold's length: 5–30 s (`drawHold`), or the test seam. A failed release of either arm waits one before it is tried again. */
	private holdDraw(): number {
		return (this.deps.holdMs ?? drawHold)();
	}

	/** Hold `q` for a fresh draw; a session sees it when the hold ends. `failures` is how many releases of it have failed. */
	private hold(reg: Registration, q: Queued, failures: number): void {
		const cancel = this.after(this.holdDraw(), () => {
			this.release(reg, q).catch((err) => {
				if (this.releaseFailed(reg, q, failures + 1, err as Error) === "again") this.hold(reg, q, failures + 1);
			});
		});
		q.held = { by: "hold", cancel, failures };
	}

	/**
	 * The hold ended: the session gets the broadcast rendered now, with the thread's size as it
	 * stands, so a session woken later sees the replies that came before it. It joins the queue's
	 * end, which is its delivery order: acks follow that order. False when nothing was released:
	 * the registration ended, or a hand-over moved the event to the new one, which holds it again.
	 */
	private async release(reg: Registration, q: Queued): Promise<boolean> {
		if (this.regs.get(reg.peer) !== reg || !reg.queue.includes(q)) return false;
		if (this.deps.failReleases && this.deps.failReleases.times > 0) {
			this.deps.failReleases.times--;
			throw new Error("test seam: the release fails");
		}
		const pushed = await this.renderPush(reg, q.event, q.kind);
		const i = reg.queue.indexOf(q);
		if (this.regs.get(reg.peer) !== reg || i < 0) return false;
		reg.queue.splice(i, 1);
		reg.queue.push(q);
		q.pushed = pushed;
		q.held = undefined;
		// A registration still reading its backlog sends its whole queue when it is done.
		if (!reg.syncing) this.deliverTo(reg, q);
		return true;
	}

	/**
	 * 015/46's rule for the `failures`th failed release, of a hold or a chain: `again` when the caller
	 * tries again after another hold's draw, up to `RELEASE_ATTEMPTS`; then the broadcast is dropped and
	 * `#ops` told (`dropped`); a restart re-offers it from the backlog. `gone`: the registration ended
	 * meanwhile, the next one reads the backlog, and nothing is tried again.
	 */
	private releaseFailed(reg: Registration, q: Queued, failures: number, err: Error): ReleaseFailure {
		if (!reg.queue.includes(q) || this.regs.get(reg.peer) !== reg) return "gone";
		if (failures < RELEASE_ATTEMPTS) {
			this.log(`chatd: releasing ${q.event.event_id} to ${reg.peer} failed (${failures} of ${RELEASE_ATTEMPTS}), held again: ${err.message}`);
			return "again";
		}
		this.dropUnreleased(reg, q, failures, err);
		return "dropped";
	}

	/** A broadcast whose release failed `RELEASE_ATTEMPTS` times leaves the queue; the room's floor keeps the marker behind it, and `#ops` is told. */
	private dropUnreleased(reg: Registration, q: Queued, failures: number, err: Error): void {
		const i = reg.queue.indexOf(q);
		if (i < 0) throw new Error(`chatd: dropUnreleased: ${q.event.event_id} is not in ${reg.peer}'s queue`);
		reg.queue.splice(i, 1);
		reg.floors.set(q.event.room_id, Math.min(q.event.origin_server_ts, reg.floors.get(q.event.room_id) ?? Infinity));
		const what = `${reg.peer} was not shown ${q.event.event_id} in ${q.event.room_id}: its release failed ${failures} times, so chatd dropped it (${err.message}). It comes again when that session reconnects.`;
		this.log(`chatd: ${what}`);
		this.owned.opsPost(what).catch((postErr) => this.log(`chatd: the #ops post about ${q.event.event_id} failed: ${(postErr as Error).message}`));
	}

	/** The table alias of a room id; undefined for a room outside the table. Throws before the start has found the rooms. */
	ownedAlias(room: string): OwnedAlias | undefined {
		if (!this.roomIds) throw new Error("chatd: the owned rooms are not set up (the start has not found them)");
		return this.roomAliases.get(room);
	}

	/** The seats an owned room pushes every message to. A room outside the table has no list and no posters (docs/design/chat.md § Rooms): no seat is pushed it. */
	private pushAllOf(room: string): readonly string[] {
		const alias = this.ownedAlias(room);
		return alias ? pushAllOf(alias) : [];
	}

	/**
	 * Reads a thread reply's thread (`Homeserver.thread`, the one thread read) as `as`,
	 * once per thread in `memo`: every reply of a thread has the same participants and
	 * events, so a live event, a backlog pass and a catch-up pass each read a thread once.
	 */
	private threadLookup(memo: Map<string, Promise<ThreadRead>>): ThreadLookup {
		return (as, e) => {
			const root = threadRootOf(e.content);
			if (root === undefined) throw new Error(`chatd: ${e.event_id} is no thread reply`);
			const key = `${e.room_id} ${root}`;
			let found = memo.get(key);
			if (!found) {
				found = this.hs.thread(as, e.room_id, root);
				memo.set(key, found);
			}
			return found;
		};
	}

	/** An invite to the puppet whose room already has an invite notice queued: the live event and the one read from sync name the same invite. */
	private invitedAlready(reg: Registration, e: MatrixEvent): boolean {
		return e.type === "m.room.member" && e.state_key === reg.userId && reg.queue.some((q) => q.event.type === "m.room.member" && q.event.state_key === reg.userId && q.event.room_id === e.room_id);
	}

	senderLabel(id: string): string {
		if (id === this.config.owner) return "owner";
		if (id === this.systemUser) return SYSTEM_NAME;
		const local = localOf(id, this.config.serverName);
		return (local && peerName(local)) ?? id;
	}

	/** A pushed event: a broadcast never steers, whatever the sender asked, and its label carries the thread's size now (015/46). */
	async renderPush(reg: Registration, e: MatrixEvent, kind: PushKind): Promise<Pushed> {
		const p = await this.render(reg, e);
		switch (kind) {
			case "direct":
				return p;
			case "thread":
			case "room":
				return { ...p, delivery: "followUp", broadcast: threadSize(await this.hs.thread(reg.userId, e.room_id, threadRootOf(e.content) ?? e)) };
			default:
				throw new Error(`chatd: unknown push kind ${JSON.stringify(kind satisfies never)}`);
		}
	}

	async render(reg: Registration, e: MatrixEvent): Promise<Pushed> {
		const c = e.content;
		const expectReply = c["dev.pi.expect_reply"] === true;
		const delivery = expectReply || c["dev.pi.delivery"] === "followUp" ? "followUp" : "steer";
		const replyTo = replyToOf(c);
		const invite = e.type === "m.room.member";
		const direct = reg.directRooms.has(e.room_id) || (invite && c.is_direct === true);
		const room = direct ? "direct" : await this.roomLabel(e.room_id, e.sender, reg.userId);
		return {
			event_id: e.event_id,
			room_id: e.room_id,
			room,
			direct,
			sender: this.senderLabel(e.sender),
			what: invite ? "invite" : "message",
			body: invite ? (direct ? "opened a direct chat with you" : `invited you to ${room}`) : String(c.body ?? ""),
			expectReply,
			delivery,
			replyTo,
			thread: threadRootOf(c),
			ts: e.origin_server_ts,
		};
	}

	/** `#alias`, else the room's name, else its id; read as the first of `readers` that can see the room. */
	async roomLabel(room: string, ...readers: string[]): Promise<string> {
		const cached = this.roomLabels.get(room);
		if (cached) return cached;
		for (const as of [...readers, this.systemUser]) {
			if (!localOf(as, this.config.serverName)?.startsWith("pi-")) continue;
			try {
				const alias = await this.hs.stateEvent<{ alias?: string }>(as, room, "m.room.canonical_alias");
				const name = alias?.alias ? undefined : await this.hs.stateEvent<{ name?: string }>(as, room, "m.room.name");
				const label = alias?.alias?.split(":")[0] ?? name?.name ?? room;
				this.roomLabels.set(room, label);
				return label;
			} catch {
				// Not a member: the next reader.
			}
		}
		return room;
	}

	/** What a prompt or a watch may take now: not claimed by a wait, not owned by a live one. */
	private visible(reg: Registration): Pushed[] {
		return reg.queue.filter((q) => !q.held && !reg.claimed.has(q.event.event_id) && !this.waits.owns(reg, q.event)).map(readyPushed);
	}

	private wakeWatch(reg: Registration): void {
		if (!reg.watch) return;
		const events = this.visible(reg);
		if (events.length === 0) return;
		const { conn, id } = reg.watch;
		reg.watch = undefined;
		conn.send({ id, ok: true, result: { events } });
		this.handedOut(reg, events);
	}

	/**
	 * The pushed-delivery marker's one writer (docs/design/chat.md § Delivery
	 * state). An id not pending is no error: an ack whose answer was lost is
	 * retried, and the event was acked the first time. It is reported back.
	 */
	private async ack(reg: Registration, ids: unknown): Promise<AckResult> {
		if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string" && x.length > 0)) {
			throw new ChatError("ack: event_ids must be a list of event ids");
		}
		// One ack at a time per puppet: two readers acking one event must not both take it.
		return this.serial(ackKey(reg), () => this.ackSerial(reg, ids as string[]));
	}

	private async ackSerial(reg: Registration, ids: string[]): Promise<AckResult> {
		if (this.deps.ackDelayMs) await Bun.sleep(this.deps.ackDelayMs);
		const result: AckResult = { acked: [], already: [] };
		for (const id of ids) {
			const i = reg.queue.findIndex((q) => q.event.event_id === id);
			if (i < 0) {
				result.already.push(id);
				continue;
			}
			const queued = reg.queue[i];
			// A held broadcast was never pushed: no session has it to ack.
			if (queued.held) throw new ChatError(`ack: ${id} is held and was not pushed`);
			const { event } = queued;
			const pushed = readyPushed(queued);
			const room = event.room_id;
			if (id.startsWith("invite:")) {
				// A pending invite read at hello has no event and no server time: it writes no
				// marker. The room is noted as pushed, so a later hello does not push it again.
				await this.invitePushed(reg, room);
				reg.queue.splice(i, 1);
				result.acked.push(id);
				continue;
			}
			// A held broadcast is no head: it has not been delivered.
			const head = reg.queue.find((q) => q.event.room_id === room && !q.held)!;
			if (head.event.event_id !== id) {
				throw new ChatError(`out-of-order ack in ${room}: expected ${head.event.event_id}, got ${id}`);
			}
			const sender = pushed.sender;
			if (sender !== SYSTEM_NAME && sender !== reg.lastCorrespondent && !sender.startsWith("@")) {
				await this.hs.putAccountData(reg.userId, "dev.pi.last_correspondent", { peer: sender });
				reg.lastCorrespondent = sender;
			}
			// The marker never moves back: an older event acked late leaves it where it is. Nor does it pass
			// a broadcast of the room that is still unacked, held or delivered, nor the room's floor (a dropped broadcast), so a restart re-offers that
			// broadcast from the backlog (015/46): a released broadcast joins the queue's end, behind newer events.
			const passesBroadcast = reg.queue.some((q) => q !== queued && isBroadcast(q.kind) && q.event.room_id === room && q.event.origin_server_ts <= event.origin_server_ts);
			const passesFloor = event.origin_server_ts >= (reg.floors.get(room) ?? Infinity);
			if (!passesBroadcast && !passesFloor && event.origin_server_ts >= (reg.markers.get(room)?.ts ?? -1)) {
				await this.hs.putAccountData(reg.userId, "dev.pi.pushed", { event_id: id }, room);
				reg.markers.set(room, { id, ts: event.origin_server_ts });
			}
			reg.queue.splice(i, 1);
			reg.claimed.delete(id);
			// A pi session takes it into its turn now (a Claude session was handed it at its watch or prompt hook).
			// A turn end runs after this ack (`turn_end` shares its order); a registration that ended meanwhile has had its turn end.
			if (this.regs.get(reg.peer) === reg) {
				this.chains.shown(queued);
				if (reg.kind !== "claude") this.handedOut(reg, [pushed]);
			}
			result.acked.push(id);
		}
		return result;
	}

	/**
	 * Backlog on connect: in every joined room, the events since `dev.pi.pushed`,
	 * else since the puppet's membership began; then each pending invite not
	 * pushed before. Rooms joined while it runs get their own pass.
	 */
	private async backlog(reg: Registration): Promise<void> {
		const done = new Set<string>();
		for (;;) {
			const joined = (await this.hs.joinedRooms(reg.userId)).filter((r) => !done.has(r));
			if (joined.length === 0) break;
			for (const room of joined) {
				enterRoom(reg, room);
				let marker = (await this.hs.accountData<{ event_id?: string }>(reg.userId, "dev.pi.pushed", room))?.event_id;
				if (marker) {
					try {
						reg.markers.set(room, { id: marker, ts: (await this.hs.event(reg.userId, room, marker)).origin_server_ts });
					} catch (err) {
						if (!(err instanceof HomeserverError) || (err.status !== 404 && err.status !== 403)) throw err;
						// Redacted, purged or unreadable: page from the start of membership instead.
						this.log(`chatd: ${reg.peer}'s marker ${marker} in ${room} is unreadable (${err.status}); catching up from its membership start`);
						marker = undefined;
					}
				}
				await this.catchUp(reg, room, marker);
				done.add(room);
			}
		}
		await this.pendingInvites(reg);
	}

	/** Note a pending invite as pushed: account data `dev.pi.invites_pushed` on the puppet. */
	private invitePushed(reg: Registration, room: string): Promise<void> {
		return this.serial(`invites ${reg.userId}`, async () => {
			const rooms = (await this.hs.accountData<{ rooms?: string[] }>(reg.userId, "dev.pi.invites_pushed"))?.rooms ?? [];
			if (!rooms.includes(room)) await this.hs.putAccountData(reg.userId, "dev.pi.invites_pushed", { rooms: [...rooms, room] });
		});
	}

	/**
	 * Drop rooms from a puppet's `dev.pi.invites_pushed` that are no longer
	 * pending invites (joined, left, rejected): an invite issued again later is
	 * news and pushes again.
	 */
	private forgetInvites(user: string, drop: (room: string) => boolean): Promise<void> {
		return this.serial(`invites ${user}`, async () => {
			const rooms = (await this.hs.accountData<{ rooms?: string[] }>(user, "dev.pi.invites_pushed"))?.rooms ?? [];
			const kept = rooms.filter((r) => !drop(r));
			if (kept.length !== rooms.length) await this.hs.putAccountData(user, "dev.pi.invites_pushed", { rooms: kept });
		});
	}

	/**
	 * Queue the puppet's pending invites that no earlier push delivered
	 * (WO-2026-107 departure 9). An invite read from sync has no event id, so
	 * its id is `invite:<room>`; acking it writes no `dev.pi.pushed`, only a
	 * note in `dev.pi.invites_pushed`.
	 */
	private async pendingInvites(reg: Registration): Promise<void> {
		const invites = (await this.hs.sync(reg.userId)).rooms?.invite ?? {};
		// Settled while chatd was not watching: forget them before deciding what is news.
		await this.forgetInvites(reg.userId, (r) => !(r in invites));
		const notedRooms = (await this.hs.accountData<{ rooms?: string[] }>(reg.userId, "dev.pi.invites_pushed"))?.rooms ?? [];
		await this.offerPass(async (offer) => {
			for (const [room, r] of Object.entries(invites)) {
				reg.invited.add(room);
				// Pushed before: as a live invite event (its ack wrote the marker), or at an earlier hello.
				if (notedRooms.includes(room) || (await this.hs.accountData(reg.userId, "dev.pi.pushed", room))) continue;
				const state = r.invite_state?.events ?? [];
				const member = state.find((x) => x.type === "m.room.member" && x.state_key === reg.userId);
				if (!member) continue;
				const alias = state.find((x) => x.type === "m.room.canonical_alias")?.content.alias as string | undefined;
				const name = state.find((x) => x.type === "m.room.name")?.content.name as string | undefined;
				if (alias || name) this.roomLabels.set(room, alias?.split(":")[0] ?? name!);
				await offer(reg, {
					event_id: `invite:${room}`,
					room_id: room,
					sender: member.sender,
					type: "m.room.member",
					state_key: reg.userId,
					origin_server_ts: this.now(),
					content: member.content,
				}, false);
			}
		});
	}

	/**
	 * Offer `room`'s events newer than `marker`, else since the puppet's current
	 * membership began: its join, or the invite the join answered (departure 4:
	 * the homeserver sends an invited puppet's rooms nothing, so a message between
	 * invite and join would be lost). A join that only changed the profile (a
	 * new display name) is no start.
	 */
	private async catchUp(reg: Registration, room: string, marker: string | undefined): Promise<void> {
		const events: MatrixEvent[] = [];
		let from: string | undefined;
		let joinFollowedInvite = false;
		paging: for (;;) {
			const page = await this.hs.messages(reg.userId, room, from);
			for (const e of page.chunk) {
				e.room_id = room;
				if (marker && e.event_id === marker) break paging;
				if (!marker && e.type === "m.room.member" && e.state_key === reg.userId) {
					const now = e.content.membership;
					const before = e.unsigned?.prev_content?.membership;
					if (now === "invite" && joinFollowedInvite) break paging;
					if (now === "join" && before !== "join" && !joinFollowedInvite) {
						if (before !== "invite") break paging;
						joinFollowedInvite = true;
					}
				}
				events.unshift(e);
			}
			if (!page.end || page.chunk.length === 0) break;
			from = page.end;
		}
		await this.offerPass(async (offer) => {
			for (const e of events) await offer(reg, e, !reg.syncing);
		});
	}

	// ── registry ─────────────────────────────────────────────────────────

	regByName(peer: string): Registration | undefined {
		return this.regs.get(peer);
	}

	regByUser(id: string): Registration | undefined {
		for (const r of this.regs.values()) if (r.userId === id) return r;
		return undefined;
	}

	online(reg: Registration | undefined): boolean {
		if (!reg) return false;
		if (reg.kind === "claude") {
			const pid = reg.claudePid;
			const same = reg.claudeStart === null || reg.claudeStart === undefined || defaultOwnerProbe.startToken(pid!) === reg.claudeStart;
			if (pid !== undefined && defaultOwnerProbe.exists(pid) && same) return true;
			this.endRegistration(reg, "its Claude Code process is gone");
			return false;
		}
		return !!reg.conn && !reg.conn.closed;
	}

	private async kindOf(user: string): Promise<PeerKind | undefined> {
		const known = this.kinds.get(user);
		if (known) return known;
		const p = await this.hs.profile(user, this.systemUser);
		const kind = p?.["dev.pi.kind"] as PeerKind | undefined;
		if (kind) this.kinds.set(user, kind);
		return kind;
	}

	/** A name a client may act as or name in a verb that acts on a session: valid, and not `@pi-system`'s. */
	private clientPeerName(raw: unknown): string {
		const peer = validatePeerName(String(raw ?? ""));
		if (peer === SYSTEM_NAME) throw new ChatError("system is @pi-system's name; no client speaks as it", "refused");
		return peer;
	}

	/** The pid and start token of a recorded session's process (a Claude session's is `claudePid`), or null for a session that records none. A token that cannot be read refuses the hello. */
	private recordedProcess(peer: string, h: Hello): { pid: string; start: string } | null {
		const pid = h.kind === "claude" ? h.claudePid : h.pid;
		if (!recordsProcess(peer, h.kind) || pid === undefined) return null;
		if (!(Number.isInteger(pid) && pid > 0)) throw new ChatError("hello: pid must be a positive integer");
		const start = defaultOwnerProbe.startToken(pid);
		if (start === null) throw new ChatError(`hello: no start token can be read for pid ${pid}; ${peer} is not registered`, "refused");
		return { pid: String(pid), start };
	}

	/** The name of the registration a `register: false` hello attaches to: `peer`'s, else the Claude session's. */
	private attachPeer(h: Hello): string {
		if (h.peer !== undefined) return this.clientPeerName(h.peer);
		if (h.kind !== "claude" || !h.session) throw new ChatError("hello: register false needs a peer, or a Claude session id");
		const found = [...this.regs.values()].filter((r) => r.kind === "claude" && r.session === h.session);
		if (found.length === 0) throw new ChatError(`no registration for Claude session ${h.session} (did the session-start hook run?)`, "gone");
		if (found.length > 1) throw new ChatError(`Claude session ${h.session} holds ${found.length} registrations: ${found.map((r) => r.peer).join(", ")}`, "refused");
		return found[0].peer;
	}

	private async hello(conn: Conn, h: Hello): Promise<HelloResult> {
		const peer = h.register === false ? this.attachPeer(h) : this.clientPeerName(h.peer);
		if (!["pi", "claude", "subagent"].includes(h.kind)) throw new ChatError(`hello: unknown kind ${JSON.stringify(h.kind)}`);
		if (h.kind === "claude" && !(Number.isInteger(h.claudePid) && (h.claudePid as number) > 0)) {
			throw new ChatError("hello: a claude peer needs claudePid");
		}
		if (h.register !== false && (typeof h.session !== "string" || h.session === "")) throw new ChatError(`hello: ${h.kind} peer ${JSON.stringify(h.peer)} registers without a session id`);
		// A subagent and an unnamed scripted session are watched by their process (015/41): a hello names it, with a start token chatd can read.
		if (h.kind === "subagent" && !(Number.isInteger(h.pid) && (h.pid as number) > 0)) throw new ChatError("hello: a subagent needs pid");
		const recorded = this.recordedProcess(peer, h);
		// A Claude session's hooks may overlap; a second pi session of one name is refused.
		// Re-checked after each wait: a third hello may have started building meanwhile.
		for (let building = this.building.get(peer); building; building = this.building.get(peer)) {
			if (h.kind !== "claude") throw new ChatError(`${peer} is already connecting`, "refused");
			await building.catch(() => {});
		}
		const existing = this.regs.get(peer);
		// A name a live session holds is refused: another kind, another connection, or another Claude session (names are no longer unique per session id).
		const otherClaude = h.kind === "claude" && h.register !== false && existing?.session !== h.session;
		if (existing && this.online(existing) && (existing.kind !== h.kind || (existing.conn && existing.conn !== conn) || otherClaude)) {
			const what = existing.kind !== h.kind ? `a ${existing.kind} session` : existing.conn ? `connection ${existing.conn.id}` : `Claude session ${existing.session}`;
			throw new ChatError(`${peer} is already connected (${what})`, "refused");
		}
		const live = this.regs.get(peer);
		if (h.register === false && !(live && live.kind === h.kind)) {
			throw new ChatError(`no registration for ${peer} (did the session-start hook run?)`, "gone");
		}
		if (live && live.kind === "claude" && h.kind === "claude") {
			if (live.claudePid !== h.claudePid) await this.finisher.recordProcess(live.userId, recorded);
			live.claudePid = h.claudePid;
			live.claudeStart = defaultOwnerProbe.startToken(h.claudePid!);
			live.cwd = h.cwd ?? live.cwd;
			if (h.register !== false) await this.refreshDisplayName(live);
			conn.reg = live;
			return this.helloResult(live, h.register !== false);
		}
		// `/rename` (sessions/005): the session now answers to a new name, so the old registration hands over to it.
		const old = h.kind === "claude" ? [...this.regs.values()].find((r) => r.kind === "claude" && r.session === h.session) : undefined;
		const pending = this.register(conn, peer, h, old);
		this.building.set(peer, pending);
		try {
			return this.helloResult(await pending, true);
		} finally {
			if (this.building.get(peer) === pending) this.building.delete(peer);
		}
	}

	/**
	 * Register `peer` and read its backlog. Given the old registration of a renamed
	 * session, the new puppet first joins every room the old one is in, so the backlog
	 * covers them; the old registration then ends, its unacked mail moves over and its
	 * account is finished (`handOver`).
	 */
	private async register(conn: Conn | undefined, peer: string, h: Hello, old?: Registration): Promise<Registration> {
		// The finish key is held until the registry holds the registration (a finish then sees it) and no longer: the backlog runs outside it.
		const reg = await this.finisher.exclusive(userId(localpart(peer), this.config.serverName), () => this.buildRegistration(conn, peer, h));
		try {
			if (old) await this.joinRoomsOf(old.userId, reg);
			if (this.deps.backlogHoldMs) {
				this.log(`chatd: holding the backlog of ${peer} for ${this.deps.backlogHoldMs} ms`);
				await Bun.sleep(this.deps.backlogHoldMs);
			}
			await this.backlog(reg);
			await this.offerPass(async (offer) => {
				for (const e of reg.buffer.splice(0)) {
					const invited = e.type === "m.room.member" && e.state_key === reg.userId;
					if (reg.rooms.has(e.room_id) || invited) await offer(reg, e, false);
				}
			});
		} catch (err) {
			this.regs.delete(peer);
			throw err;
		}
		reg.syncing = false;
		this.setPresence(reg, "online");
		if (reg.conn && !reg.conn.closed) this.pushTo(reg.conn, reg.queue.filter((q) => !q.held));
		if (old) await this.handOver(old, reg);
		return reg;
	}

	/**
	 * The new puppet of a renamed session joins every room the old puppet is in (except `#peers`, which `ensurePeers` handled),
	 * and takes its direct chats. A room where the new name is banned and the ban is kept is not joined.
	 */
	private async joinRoomsOf(oldUser: string, reg: Registration): Promise<void> {
		const rooms = (await this.hs.joinedRooms(oldUser)).filter((r) => r !== this.peersRoom);
		// The table rooms were settled by `ensurePuppet` at this hello (`buildRegistration`), which posted any kept ban.
		const settled = this.owned.puppetRooms(reg.userId);
		const joined: string[] = [];
		for (const room of rooms) {
			const ok = settled.includes(room) ? await this.owned.isJoined(room, reg.userId) : await this.owned.helloMember(room, oldUser, reg.userId, true);
			if (!ok) continue;
			reg.rooms.add(room);
			joined.push(room);
		}
		await this.moveInvites(oldUser, reg);
		const oldDirect = (await this.hs.accountData<Record<string, string[]>>(oldUser, "m.direct")) ?? {};
		for (const [other, direct] of Object.entries(oldDirect)) {
			for (const room of direct) if (joined.includes(room)) await this.recordDirect(reg.userId, other, room);
		}
	}

	/**
	 * A room the old puppet is invited to invites the new puppet too (owner 2026-11-29), as the
	 * puppet that invited the old one. An invite from outside the puppet namespace (the owner's)
	 * cannot be issued by chatd: it is logged and not moved.
	 */
	private async moveInvites(oldUser: string, reg: Registration): Promise<void> {
		const invites = (await this.hs.sync(oldUser)).rooms?.invite ?? {};
		const settled = this.owned.puppetRooms(reg.userId);
		for (const [room, r] of Object.entries(invites)) {
			const member = (r.invite_state?.events ?? []).find((x) => x.type === "m.room.member" && x.state_key === oldUser);
			if (!member) throw new Error(`the invite of ${oldUser} to ${room} carries no member event`);
			if (!localOf(member.sender, this.config.serverName)?.startsWith("pi-")) {
				this.log(`chatd: ${oldUser}'s invite to ${room} was sent by ${member.sender}, outside the puppet namespace: not moved to ${reg.userId}`);
				continue;
			}
			// A table room was settled by `ensurePuppet` at this hello: the new name is in it, or its kept ban was posted.
			const ok = settled.includes(room) ? await this.owned.isJoined(room, reg.userId) : await this.owned.helloMember(room, member.sender, reg.userId, false);
			if (!ok) continue;
			reg.invited.add(room);
		}
	}

	/**
	 * The old registration of a renamed session ends. Its unacked mail goes to the
	 * new one, minus what the new puppet's backlog already queued, and the old
	 * account is finished by the one finish path (015/41).
	 */
	private async handOver(old: Registration, reg: Registration): Promise<void> {
		reg.renamedFrom = old.peer;
		const queued = new Set(reg.queue.map((q) => q.event.event_id));
		for (const q of old.queue.splice(0)) {
			if (queued.has(q.event.event_id)) continue;
			// The old puppet's invite names the room the new puppet was invited to (`moveInvites`): one notice.
			if (q.event.type === "m.room.member" && reg.queue.some((x) => x.event.type === "m.room.member" && x.event.room_id === q.event.room_id)) continue;
			reg.queue.push(q);
			// A held broadcast keeps waiting, now for the new registration: a hold is armed again, a chain's link follows below.
			if (q.held?.by === "hold") {
				q.held.cancel();
				this.hold(reg, q, q.held.failures);
			}
		}
		this.chains.moved(old, reg);
		reg.queue.sort((a, b) => a.event.origin_server_ts - b.event.origin_server_ts);
		// After the move: the old registration's end is its turn end, and finds its chain links on the new one.
		this.dropRegistration(old, `renamed to ${reg.peer}`);
		try {
			await this.finisher.finish(old.userId, () => true);
		} catch (err) {
			throw new ChatError(`${reg.peer} is registered, but finishing the old account ${old.userId} failed: ${(err as Error).message}`, "homeserver");
		}
	}

	/**
	 * The live Claude registration that supersedes the puppet `name` with this
	 * profile: its process is the one the profile records (`dev.pi.pid`, which a
	 * finish clears last, so a finish that stopped part way leaves it), and the
	 * profile's session is the registration's or already cleared by that finish.
	 */
	private supersededBy(profile: Record<string, unknown>, name: string): Registration | undefined {
		const pid = profile["dev.pi.pid"];
		if (typeof pid !== "string" || pid === "") return undefined;
		const session = profile["dev.pi.session"];
		const cleared = session === undefined || session === "";
		return [...this.regs.values()].find(
			(r) => r.kind === "claude" && r.peer !== name && String(r.claudePid) === pid && (cleared || (profile["dev.pi.kind"] === "claude" && session === r.session)),
		);
	}

	/**
	 * Finish the old account of a rename whose hand-over did not get through its
	 * finish: a puppet in `#peers` that a live Claude registration under another
	 * name supersedes (`supersededBy`). The rooms and direct chats are handed over
	 * again first (idempotent), then the account goes through `Finisher.finish`.
	 * Each presence pass retries it.
	 */
	private async sweepSuperseded(): Promise<void> {
		if (this.supersededRunning) return;
		this.supersededRunning = true;
		try {
			for (const [name, user] of await this.peerNames()) {
				if (this.regByUser(user)) continue;
				try {
					const profile = (await this.hs.profile(user, this.systemUser)) ?? {};
					const holder = this.supersededBy(profile, name);
					if (!holder) continue;
					await this.joinRoomsOf(user, holder);
					await this.finisher.finish(user, (p) => this.supersededBy(p, name) !== undefined);
				} catch (err) {
					this.log(`chatd: finish of the superseded ${user} failed; the next pass retries: ${(err as Error).message}`);
				}
			}
		} finally {
			this.supersededRunning = false;
		}
	}

	private async buildRegistration(conn: Conn | undefined, peer: string, h: Hello): Promise<Registration> {
		if (!conn && h.kind !== "claude") throw new Error(`buildRegistration: a ${h.kind} registration needs its connection`);
		const user = userId(localpart(peer), this.config.serverName);
		await this.hs.register(localpart(peer));
		const reg: Registration = {
			peer,
			userId: user,
			kind: h.kind,
			session: h.session!,
			sessionFile: h.sessionFile ? String(h.sessionFile) : undefined,
			cwd: String(h.cwd ?? ""),
			model: h.model,
			claudePid: h.claudePid,
			claudeStart: h.claudePid ? defaultOwnerProbe.startToken(h.claudePid) : undefined,
			displayName: "",
			autoreply: true,
			conn: h.kind === "claude" ? undefined : conn,
			queue: [],
			claimed: new Map(),
			markers: new Map(),
			floors: new Map(),
			mdirect: {},
			directRooms: new Set(),
			rooms: new Set(),
			invited: new Set(),
			levels: new Map(),
			syncing: true,
			buffer: [],
			notified: new Set(),
		};
		this.kinds.set(user, h.kind);
		reg.displayName = await this.displayNameFor(reg);
		await this.hs.setDisplayName(user, reg.displayName);
		await this.hs.setProfileField(user, "dev.pi.kind", h.kind);
		await this.hs.setProfileField(user, "dev.pi.session", reg.session);
		await this.hs.setProfileField(user, "dev.pi.session_file", reg.sessionFile ?? "");
		await this.hs.setProfileField(user, "dev.pi.cwd", reg.cwd);
		await this.stamp(user);
		// The session's process: a subagent or unnamed pi session finishes when it exits (015/41); a Claude session is restored from it at chatd's start. The token was checked readable at hello.
		await this.finisher.recordProcess(user, this.recordedProcess(peer, h));
		if (h.model) await this.hs.setProfileField(user, "dev.pi.model", h.model);
		await this.owned.ensurePuppet(user);
		reg.mdirect = (await this.hs.accountData<Record<string, string[]>>(user, "m.direct")) ?? {};
		for (const rooms of Object.values(reg.mdirect)) for (const r of rooms) reg.directRooms.add(r);
		for (const rule of (await this.hs.pushRules(user)).global?.room ?? []) {
			if (!rule.actions.includes("notify")) reg.levels.set(rule.rule_id, "mentions");
		}
		reg.lastCorrespondent = (await this.hs.accountData<{ peer?: string }>(user, "dev.pi.last_correspondent"))?.peer;
		reg.autoreply = (await this.hs.accountData<{ on?: boolean }>(user, "dev.pi.autoreply"))?.on !== false;
		this.regs.set(peer, reg);
		if (conn) conn.reg = reg;
		return reg;
	}

	/** `takeNotice`: a registering hello hands out the rename notice, which stays on the registration until one does (a hello that fails after the rename shows it at the next). */
	private helloResult(reg: Registration, takeNotice = false): HelloResult {
		const renamedFrom = reg.renamedFrom;
		if (takeNotice) reg.renamedFrom = undefined;
		return {
			renamedFrom,
			peer: reg.peer,
			userId: reg.userId,
			displayName: reg.displayName,
			session: reg.session,
			lastCorrespondent: reg.lastCorrespondent,
			autoreply: reg.autoreply,
		};
	}

	/** The session's name, or for an unnamed one `<repo> <kind>`, unique among `#peers` by a suffix (015/20). */
	private async displayNameFor(reg: Registration): Promise<string> {
		if (reg.kind !== "subagent" && !isUnnamed(reg.peer)) return reg.peer;
		const members = await this.hs.joinedMembers(this.systemUser, this.peersRoom);
		const taken = new Set(Object.entries(members).filter(([u]) => u !== reg.userId).map(([, m]) => m.display_name ?? ""));
		const base = `${repoName(reg.cwd)} ${reg.kind}`;
		if (!taken.has(base)) return base;
		for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
	}

	/** Recompute the display name against the current `#peers` members: a suffix drops once its base is free (015/20). */
	private async refreshDisplayName(reg: Registration): Promise<void> {
		const name = await this.displayNameFor(reg);
		if (name === reg.displayName) return;
		await this.hs.setDisplayName(reg.userId, name);
		reg.displayName = name;
	}

	/** Take the registration out of the registry and tell its watch and waits. False when it is not the registry's. */
	private dropRegistration(reg: Registration, why: string): boolean {
		if (this.regs.get(reg.peer) !== reg) return false;
		this.regs.delete(reg.peer);
		this.setPresence(reg, "offline");
		if (reg.watch) {
			reg.watch.conn.send({ id: reg.watch.id, ok: false, code: "gone", error: `${reg.peer}'s session is gone (${why})` });
			reg.watch = undefined;
		}
		this.waits.registrationEnded(reg);
		// A registration's end is its turn end (owner 2026-11-30): its typing clears and its chain moves on.
		this.turnEnded(reg);
		return true;
	}

	private endRegistration(reg: Registration, why: string): void {
		if (!this.dropRegistration(reg, why)) return;
		if (isUnnamed(reg.peer)) void this.finisher.exclusive(reg.userId, () => this.stampMember(reg.userId)).catch((err) => this.log(`chatd: last_seen of ${reg.userId} not written: ${(err as Error).message}`));
	}

	/**
	 * After a restart: register each Claude puppet in `#peers` whose recorded process still runs, from its profile.
	 * A puppet that cannot be restored is logged and skipped, and its next prompt hook registers it
	 * (docs/design/chat.md § Presence). That includes a puppet whose session an earlier restore here holds: the
	 * hand-over of a rename that failed left two accounts for one session, and the next hello settles it.
	 */
	private async restoreClaudeSessions(): Promise<void> {
		for (const [name, user] of await this.peerNames()) {
			try {
				const profile = (await this.hs.profile(user, this.systemUser)) ?? {};
				if (profile["dev.pi.kind"] !== "claude") continue;
				const claudePid = this.finisher.liveProcess(user, profile);
				if (claudePid === undefined) continue;
				const session = profile["dev.pi.session"];
				if (typeof session !== "string" || session === "") throw new Error(`its profile records process ${claudePid} but no session`);
				const cwd = profile["dev.pi.cwd"];
				if (typeof cwd !== "string" || cwd === "") throw new Error(`its profile records process ${claudePid} but no cwd`);
				const holder = [...this.regs.values()].find((r) => r.session === session);
				if (holder) throw new Error(`${holder.peer} already holds its session ${session}`);
				const model = profile["dev.pi.model"];
				await this.register(undefined, name, { peer: name, kind: "claude", session, cwd, model: typeof model === "string" && model !== "" ? model : undefined, claudePid });
				this.log(`chatd: restored ${name} (Claude process ${claudePid})`);
			} catch (err) {
				this.log(`chatd: could not restore ${name}; its next prompt hook registers it: ${(err as Error).message}`);
			}
		}
	}

	private setPresence(reg: Registration, want: "online" | "offline"): void {
		this.presence.set(reg.userId, { want, status: reg.session });
		void this.writePresence(reg.userId);
	}

	private async writePresence(user: string): Promise<void> {
		const p = this.presence.get(user);
		if (!p || p.written === p.want) return;
		try {
			await this.hs.setPresence(user, p.want, p.status);
			p.written = p.want;
		} catch (err) {
			p.written = undefined;
			this.log(`chatd: presence for ${user} not written; the next pass retries: ${(err as Error).message}`);
		}
	}

	/** Every 30 s: end Claude registrations whose process is gone; rewrite presence that changed or failed. */
	async presencePass(): Promise<void> {
		for (const reg of [...this.regs.values()]) if (reg.kind === "claude") this.online(reg);
		for (const user of this.presence.keys()) await this.writePresence(user);
		await this.finisher.sweepExits().catch((err) => this.log(`chatd: exit sweep failed; the next pass retries: ${(err as Error).message}`));
		await this.sweepSuperseded();
	}

	// ── rooms and DMs ────────────────────────────────────────────────────

	/** Run `fn` after every earlier holder of `key`: one find-or-create at a time. */
	serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
		const prev = this.locks.get(key) ?? Promise.resolve();
		const next = prev.catch(() => {}).then(fn);
		this.locks.set(key, next);
		const cleanup = () => {
			if (this.locks.get(key) === next) this.locks.delete(key);
		};
		// Handled here, so a failed section leaves no unhandled rejection; the caller gets it.
		void next.then(cleanup, cleanup);
		return next;
	}

	/** A user's `m.direct`: the registration's or `@pi-system`'s copy, else the homeserver's. */
	private async directOf(user: string): Promise<Record<string, string[]>> {
		const reg = this.regByUser(user);
		if (reg) return reg.mdirect;
		if (user === this.systemUser) return this.systemDirect;
		return (await this.hs.accountData<Record<string, string[]>>(user, "m.direct")) ?? {};
	}

	private recordDirect(user: string, other: string, room: string): Promise<void> {
		return this.serial(`m.direct ${user}`, async () => {
			const reg = this.regByUser(user);
			const current = await this.directOf(user);
			const rooms = current[other] ?? [];
			if (!rooms.includes(room)) {
				const next = { ...current, [other]: [...rooms, room] };
				await this.hs.putAccountData(user, "m.direct", next);
				if (reg) reg.mdirect = next;
				if (user === this.systemUser) this.systemDirect = next;
			}
			reg?.directRooms.add(room);
			reg?.rooms.add(room);
		});
	}

	/** The DM room `from` holds with `to`, created on first need and recorded in `m.direct`. One creation per pair at a time. */
	directRoom(from: string, to: string): Promise<string> {
		return this.serial(`dm ${[from, to].sort().join(" ")}`, async () => {
			const existing = (await this.directOf(from))[to]?.[0];
			if (existing) return existing;
			const room = await this.hs.createRoom(from, { preset: "trusted_private_chat", is_direct: true, invite: [to], initial_state: SHARED_HISTORY });
			await this.recordDirect(from, to, room);
			const toLocal = localOf(to, this.config.serverName);
			if (toLocal?.startsWith("pi-")) {
				await this.hs.register(toLocal);
				await this.hs.join(to, room);
				await this.recordDirect(to, from, room);
				if (from !== this.systemUser && to !== this.systemUser) this.owned.notePair(room, [from, to]);
			}
			return room;
		});
	}

	// ── peers ────────────────────────────────────────────────────────────

	async peerNames(): Promise<Map<string, string>> {
		const members = await this.hs.joinedMembers(this.systemUser, this.peersRoom);
		const names = new Map<string, string>();
		for (const id of Object.keys(members)) {
			if (id === this.systemUser) continue;
			const local = localOf(id, this.config.serverName);
			const name = local && peerName(local);
			if (name) names.set(name, id);
		}
		return names;
	}

	/** An exact name, else a unique tail of at least 8 characters, among `#peers` members. */
	async resolvePeer(to: string): Promise<{ name: string; userId: string }> {
		const names = await this.peerNames();
		const exact = names.get(to);
		if (exact) return { name: to, userId: exact };
		const tails = to.length >= 8 ? [...names.keys()].filter((n) => n.endsWith(to)) : [];
		if (tails.length === 1) return { name: tails[0], userId: names.get(tails[0])! };
		if (tails.length > 1) throw new ChatError(`peer "${to}" is ambiguous: candidates ${tails.join(", ")}`, "unknown-peer");
		const known = [...names.keys()].map((n) => `${n} (${this.online(this.regs.get(n)) ? "online" : "offline"})`);
		throw new ChatError(`no peer matches "${to}" — not sent. Peers: ${known.join(", ") || "none"}`, "unknown-peer");
	}

	/** A peer's session, log, cwd, kind and auto-reply: the registration's, else the puppet's profile and account data. */
	async statusOf(name: string, user: string): Promise<Omit<PeerEntry, "name" | "online" | "displayName">> {
		const reg = this.regs.get(name);
		if (reg) {
			const auto = reg.kind === "claude" ? undefined : reg.autoreply;
			return { session: reg.session, sessionFile: reg.sessionFile, cwd: reg.cwd, kind: reg.kind, autoreply: auto };
		}
		const p = await this.hs.profile(user, this.systemUser);
		const kind = String(p?.["dev.pi.kind"] ?? "?");
		const auto = kind === "pi" || kind === "subagent" ? (await this.hs.accountData<{ on?: boolean }>(user, "dev.pi.autoreply"))?.on !== false : undefined;
		return {
			session: String(p?.["dev.pi.session"] ?? ""),
			sessionFile: p?.["dev.pi.session_file"] ? String(p["dev.pi.session_file"]) : undefined,
			cwd: String(p?.["dev.pi.cwd"] ?? ""),
			kind,
			autoreply: auto,
		};
	}

	private async who(): Promise<PeerEntry[]> {
		const members = await this.hs.joinedMembers(this.systemUser, this.peersRoom);
		const out: PeerEntry[] = [];
		for (const [name, user] of await this.peerNames()) {
			const s = await this.statusOf(name, user);
			out.push({ name, online: this.online(this.regs.get(name)), displayName: members[user]?.display_name ?? name, ...s });
		}
		return out;
	}

	// ── socket verbs ─────────────────────────────────────────────────────

	private onConnection(socket: Socket): void {
		const conn: Conn = {
			id: ++this.connSeq,
			socket,
			closed: false,
			send: (msg) => {
				if (!conn.closed) socket.write(`${JSON.stringify(msg)}\n`);
			},
		};
		this.conns.add(conn);
		let buf = "";
		socket.setEncoding("utf8");
		socket.on("data", (d: string) => {
			buf += d;
			let i: number;
			while ((i = buf.indexOf("\n")) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 1);
				if (line) void this.onRequest(conn, line);
			}
		});
		socket.on("error", () => {});
		socket.on("close", () => {
			conn.closed = true;
			this.conns.delete(conn);
			this.waits.connectionClosed(conn);
			const reg = conn.reg;
			// A waiter that went without acking hands its claimed events back.
			if (reg) for (const [id, c] of reg.claimed) if (c === conn) reg.claimed.delete(id);
			if (reg?.watch?.conn === conn) reg.watch = undefined;
			if (reg && reg.conn === conn) this.endRegistration(reg, "its connection closed");
		});
	}

	private async onRequest(conn: Conn, line: string): Promise<void> {
		let req: Record<string, unknown> & { id: number; verb: string };
		try {
			req = JSON.parse(line);
		} catch {
			conn.send({ ok: false, error: "not JSON" });
			return;
		}
		if (typeof req !== "object" || req === null || Array.isArray(req) || typeof req.verb !== "string") {
			const id = typeof req === "object" && req !== null && !Array.isArray(req) ? req.id : undefined;
			conn.send({ id, ok: false, error: "a request is an object with a verb" });
			return;
		}
		try {
			const result = await this.dispatch(conn, req);
			if (result !== DEFERRED) conn.send({ id: req.id, ok: true, result });
		} catch (err) {
			const code = err instanceof ChatError ? err.code : err instanceof HomeserverError ? "homeserver" : "invalid";
			conn.send({ id: req.id, ok: false, error: (err as Error).message, code });
		}
	}

	/**
	 * The one turn-end report (docs/design/chat.md § Turn end): pi's `turn_end`, or a Claude
	 * session's next watch start, send or prompt hook. The wake chains and the typing notices consume it.
	 */
	private turnEnded(reg: Registration): void {
		this.chains.turnEnded(reg);
		this.typing.turnEnded(reg.userId);
	}

	private registered(conn: Conn): Registration {
		const reg = conn.reg;
		if (!reg || this.regs.get(reg.peer) !== reg) throw new ChatError("no registration: send hello first (did the session-start hook run?)", "gone");
		if (reg.kind === "claude" && !this.online(reg)) throw new ChatError(`${reg.peer}'s session is gone`, "gone");
		return reg;
	}

	private async dispatch(conn: Conn, req: Record<string, unknown> & { id: number; verb: string }): Promise<unknown> {
		switch (req.verb) {
			case "hello":
				return this.hello(conn, req as unknown as Hello);
			case "send": {
				const reg = this.registered(conn);
				try {
					return await this.verbs.send(reg, req);
				} finally {
					// After the post, so the chain's count sees it.
					if (reg.kind === "claude") this.turnEnded(reg);
				}
			}
			case "read":
				return this.verbs.read(this.registered(conn), req);
			case "rooms":
				return this.verbs.rooms(this.registered(conn), req);
			case "who":
				this.registered(conn);
				return this.who();
			case "ack":
				return this.ack(this.registered(conn), req.event_ids);
			case "wait":
				return this.waits.wait(conn, this.registered(conn), req);
			case "watch":
				return this.watch(conn, this.registered(conn), req.id);
			case "pending": {
				const reg = this.registered(conn);
				if (req.prompt === true) {
					reg.notified.clear();
					// The prompt hook is Claude's: its run ends the session's turn.
					if (reg.kind === "claude") this.turnEnded(reg);
				}
				const events = this.visible(reg);
				// The prompt hook prints and acks these: the session has them.
				if (req.prompt === true) this.handedOut(reg, events);
				return { events, watchLive: !!reg.watch && !reg.watch.conn.closed };
			}
			case "bye": {
				const reg = this.registered(conn);
				// An unnamed Claude session finishes when it is quit; a named one keeps its seat (015/41).
				if (reg.kind === "claude" && isUnnamed(reg.peer)) {
					this.dropRegistration(reg, "its session ended");
					await this.finisher.finish(reg.userId, () => true);
				} else this.endRegistration(reg, "its session ended");
				return {};
			}
			case "autoreply": {
				const reg = this.registered(conn);
				if (typeof req.on !== "boolean") throw new ChatError("autoreply: on must be true or false");
				await this.hs.putAccountData(reg.userId, "dev.pi.autoreply", { on: req.on });
				reg.autoreply = req.on;
				return { autoreply: req.on };
			}
			case "turn_end": {
				const reg = this.registered(conn);
				if (reg.kind === "claude") throw new ChatError("turn_end is a pi session's report; a Claude session's turn ends at its next watch start, send or prompt hook");
				// After the acks sent before it: what they took into the turn is shown, and starts no notice after the turn ended.
				await this.serial(ackKey(reg), async () => this.turnEnded(reg));
				return {};
			}
			case "notify":
				return this.verbs.notify(this.registered(conn), String(req.type ?? ""), String(req.message ?? ""));
			case "system_mail":
				return this.verbs.systemMail(this.registered(conn), req);
			default:
				throw new ChatError(`unknown verb ${JSON.stringify(req.verb)}`);
		}
	}

	private watch(conn: Conn, reg: Registration, id: number): unknown {
		if (reg.kind !== "claude") throw new ChatError("watch is for Claude peers; a pi session gets pushes on its connection");
		if (reg.watch && !reg.watch.conn.closed) throw new ChatError(`a watch for ${reg.peer} is already running`, "watch-live");
		// A watch start ends the turn; the same watch asking again (a racing prompt hook took its mail) starts none.
		if (!conn.watched) {
			conn.watched = true;
			this.turnEnded(reg);
		}
		reg.watch = { conn, id };
		this.wakeWatch(reg);
		return DEFERRED;
	}
}
