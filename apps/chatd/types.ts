/**
 * The shapes chatd's modules share: the registration, the connection, the
 * deps, and `Core`, the part of `Chatd` the verbs, the reply-wait registry
 * and the rooms chatd owns call back into.
 */

import type { Socket } from "node:net";
import type { Level, PushKind } from "./classify.ts";
import type { Config } from "./config.ts";
import type { Homeserver, MatrixEvent } from "./matrix.ts";
import type { ClientKind, PeerEntry, Pushed } from "./protocol.ts";
import type { OwnedAlias } from "./rooms.ts";

export const DAY_MS = 86_400_000;
/** Rooms chatd and agents create keep their history readable to later members (WO-2026-107 departure 4). */
export const SHARED_HISTORY = [{ type: "m.room.history_visibility", state_key: "", content: { history_visibility: "shared" } }];
/** The reason on the removal that finishes a session's puppet (015/41); the reconcile and the leave handler skip it. */
export const FINISH_REASON = "session finished";
/** A verb's answer that is sent later, by the wait or the watch that holds the request. */
export const DEFERRED = Symbol("deferred");

export interface Deps {
	now?: () => number;
	/** The homeserver certificate's notAfter. */
	checkCertificate: () => Promise<Date>;
	log?: (line: string) => void;
	/** Test seam: runs after a mirror copy is posted, before the transaction is answered. */
	afterMirrorCopy?: () => void;
	/** Test seams for the schedules. */
	presencePassMs?: number;
	sweepMs?: number;
	diskPassMs?: number;
	/** Test seam: fail this many `#ops` posts, so a row can see what a failed post leaves. */
	failOpsPosts?: { times: number };
	/** Test seam: the filesystem's block counts, as `statfs` answers them. */
	statfs?: (path: string) => Promise<{ blocks: number; bfree: number; bavail: number }>;
	/** Test seam: hold each ack this long, so two readers can take one event. */
	ackDelayMs?: number;
	/** Test seam: fail this many broadcast releases, so a row can see what a failing release leaves. */
	failReleases?: { times: number };
	/** Test seam: the hold of one broadcast for one recipient, in ms; the default draws 5–30 s (`drawHold`). */
	holdMs?: () => number;
	/** Test seam: how long a wake chain waits on a released recipient's turn end, in ms; the default is `CHAIN_WAIT_MS`. */
	chainWaitMs?: () => number;
	/** Test seam: the wake chain's random draw, uniform in [0, 1); the default is `Math.random`. */
	random?: () => number;
	/** Test seam: the interval of the 3-day sweep. */
	staleSweepMs?: number;
	/** Test seam: hold every finish key this long once taken, so a hello and a finish can meet on it. */
	keyHoldMs?: number;
	/** Test seam: hold each registration this long after its rooms are joined and before its backlog, so a row can send mail in that window. */
	backlogHoldMs?: number;
	/** Test seam: stop this many finishes part way, after the rooms or after the profile fields. */
	failFinishAt?: { after: "rooms" | "profile"; times: number };
}

export interface Conn {
	id: number;
	socket: Socket;
	reg?: Registration;
	closed: boolean;
	/** This connection has asked for a watch: a watch start, which ends a Claude session's turn, happens once per watch process. */
	watched?: boolean;
	send(msg: unknown): void;
}

export interface Queued {
	event: MatrixEvent;
	/** The push kind `classify` gave the event, kept here: nothing derives it again. */
	kind: PushKind;
	/**
	 * What a session sees. A held broadcast has none: it is rendered once, when its hold ends,
	 * so its label counts the thread as it then stands. Read it with `readyPushed`.
	 */
	pushed?: Pushed;
	/**
	 * A broadcast not released yet (015/46): in the queue, so a re-offer finds it and a hand-over
	 * moves it, but no session sees it and no ack takes it. A thread reply (arm 8) waits out its
	 * `hold`, `failures` counting releases that failed; an `@room` (arm 9) waits for its root's
	 * `chain` (`chain.ts`). Not written to disk: a restart re-offers it from the backlog.
	 */
	held?: { by: "hold"; cancel: () => void; failures: number } | { by: "chain" };
}

/** The rendered event of a queue entry that is not held. */
export function readyPushed(q: Queued): Pushed {
	if (q.held || !q.pushed) throw new Error(`chatd: ${q.event.event_id} is held and has no rendering yet`);
	return q.pushed;
}

/** The thread a reply belongs to as `Homeserver.thread` reads it: `classify`'s thread arm needs it first, because it is synchronous. */
export type ThreadLookup = (as: string, e: MatrixEvent) => Promise<ThreadRead>;
export type ThreadRead = Awaited<ReturnType<Homeserver["thread"]>>;

/** `reg` is in `room` now: a joined room, no longer an invite. */
export function enterRoom(reg: Registration, room: string): void {
	reg.rooms.add(room);
	reg.invited.delete(room);
}

export interface Registration {
	peer: string;
	userId: string;
	kind: ClientKind;
	session: string;
	sessionFile?: string;
	cwd: string;
	model?: string;
	claudePid?: number;
	/** The Claude process's start token at registration: a reused pid is not the session. */
	claudeStart?: string | null;
	displayName: string;
	autoreply: boolean;
	conn?: Conn;
	queue: Queued[];
	/** Event ids a reply-wait handed to its waiter, with the waiter's connection; hidden from prompt and watch until acked or that connection closes. */
	claimed: Map<string, Conn>;
	/** Per room, the newest acked event: it and older events are never queued again. */
	markers: Map<string, { id: string; ts: number }>;
	/** Per room, the time of the oldest broadcast chatd dropped after failed releases: the marker never passes it, so the next backlog re-offers it. In memory, gone with the registration (015/46). */
	floors: Map<string, number>;
	mdirect: Record<string, string[]>;
	directRooms: Set<string>;
	/** Rooms joined. */
	rooms: Set<string>;
	/** Rooms holding an invite to the puppet. */
	invited: Set<string>;
	levels: Map<string, Level>;
	syncing: boolean;
	buffer: MatrixEvent[];
	watch?: { conn: Conn; id: number };
	notified: Set<string>;
	lastCorrespondent?: string;
	/** The name this session was registered under before a `/rename`, until a registering hello has handed it out. */
	renamedFrom?: string;
}

/** What the modules take from `Chatd`. */
export interface Core {
	readonly hs: Homeserver;
	readonly config: Config;
	readonly deps: Deps;
	readonly systemUser: string;
	readonly now: () => number;
	readonly log: (line: string) => void;
	readonly peersRoom: string;
	readonly mirrorRoom: string;
	/** The id of a room of the table in `rooms.ts`; throws before the start has found the rooms. */
	roomId(alias: OwnedAlias): string;
	/** The table's alias of a room id, or undefined for a room outside the table. */
	ownedAlias(room: string): OwnedAlias | undefined;
	senderLabel(id: string): string;
	/** An event as a session reads it, outside a push: `read`, and the reply that ends a wait. */
	render(reg: Registration, e: MatrixEvent): Promise<Pushed>;
	/** A pushed event: `kind` is the one `classify` gave it, and a broadcast counts its thread. */
	renderPush(reg: Registration, e: MatrixEvent, kind: PushKind): Promise<Pushed>;
	roomLabel(room: string, ...readers: string[]): Promise<string>;
	online(reg: Registration | undefined): boolean;
	regByName(peer: string): Registration | undefined;
	regByUser(id: string): Registration | undefined;
	statusOf(name: string, user: string): Promise<Omit<PeerEntry, "name" | "online" | "displayName">>;
	directRoom(from: string, to: string): Promise<string>;
	serial<T>(key: string, fn: () => Promise<T>): Promise<T>;
	peerNames(): Promise<Map<string, string>>;
	resolvePeer(to: string): Promise<{ name: string; userId: string }>;
	/** Mark the peer's `dev.pi.last_seen` profile field: the stale pass counts from it. */
	stamp(user: string): Promise<void>;
}
