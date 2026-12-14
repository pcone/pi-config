/**
 * A chatd stand-in on a fixture unix socket. `who` and `alert` answer a client
 * that sent no `hello`; the stub's hello marks a seat online. No row reaches a
 * real chatd or a real homeserver.
 */

import { mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { childEnv } from "./subagent-env.ts";
import { STUB_HELLO_VERB } from "./seat-stub.ts";

export interface FakeSeat {
	name: string;
	kind: string;
	online: boolean;
	session: string;
	sessionFile?: string;
	cwd: string;
}

export interface ChatdRequest {
	verb: string;
	text?: string;
	session?: string;
}

export interface FakeChatd {
	socket: string;
	seats: FakeSeat[];
	requests: ChatdRequest[];
	alerts: string[];
	/** Resolve on the seat's transition to `online`, at once if it is already there. */
	watchSeat(name: string, online: boolean): Promise<void>;
	/** chatd's process watch, driven by a row that killed the stub it started. */
	markOffline(session: string): void;
	stop(): Promise<void>;
}

/** One socket per fixture, under a dir the row owns. `refuseWho` answers like a chatd that still guards `who` behind a `hello`. */
export async function startFakeChatd(dir: string, seats: FakeSeat[], opts: { refuseWho?: boolean; onWho?: () => void } = {}): Promise<FakeChatd> {
	mkdirSync(dir, { recursive: true });
	const socket = join(dir, "chatd.sock");
	const requests: ChatdRequest[] = [];
	const alerts: string[] = [];
	const conns = new Set<Socket>();
	const waiters = new Set<{ name: string; online: boolean; resolve(): void }>();
	const notify = (): void => {
		for (const waiter of [...waiters]) {
			if (seats.find((s) => s.name === waiter.name)?.online === waiter.online) {
				waiters.delete(waiter);
				waiter.resolve();
			}
		}
	};
	let server: Server;
	const answer = (conn: Socket, id: unknown, ok: boolean, result: unknown, error?: string): void => {
		conn.write(`${JSON.stringify(ok ? { id, ok, result } : { id, ok, error })}\n`);
	};
	server = createServer((conn) => {
		conns.add(conn);
		// A client that exits before its reply is read is the pass finishing, not a row failure.
		conn.on("error", () => conn.destroy());
		conn.on("close", () => conns.delete(conn));
		let text = "";
		conn.on("data", (chunk) => {
			text += chunk.toString();
			for (;;) {
				const end = text.indexOf("\n");
				if (end < 0) return;
				const line = text.slice(0, end);
				text = text.slice(end + 1);
				let req: ChatdRequest & { id?: number };
				try {
					req = JSON.parse(line);
				} catch {
					answer(conn, undefined, false, undefined, "bad JSON");
					continue;
				}
				requests.push({ verb: req.verb, text: req.text, session: req.session });
				if (req.verb === "who") {
					opts.onWho?.();
					if (opts.refuseWho) answer(conn, req.id, false, undefined, "no registration: send hello first (did the session-start hook run?)");
					else answer(conn, req.id, true, seats.map((s) => ({ ...s })));
				} else if (req.verb === "alert") {
					if (typeof req.text !== "string" || req.text === "") answer(conn, req.id, false, undefined, "alert: text must be a non-empty string");
					else {
						alerts.push(req.text);
						answer(conn, req.id, true, {});
					}
				} else if (req.verb === STUB_HELLO_VERB && typeof req.session === "string") {
					const seat = seats.find((s) => s.session === req.session);
					if (seat) seat.online = true;
					notify();
					answer(conn, req.id, true, {});
				} else answer(conn, req.id, false, undefined, `unknown verb ${JSON.stringify(req.verb)}`);
			}
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(socket, () => resolve());
	});
	return {
		socket,
		seats,
		requests,
		alerts,
		watchSeat: (name, online) => {
			if (!seats.some((s) => s.name === name)) throw new Error(`fixture chatd has no seat ${name}`);
			if (seats.find((s) => s.name === name)?.online === online) return Promise.resolve();
			return new Promise<void>((resolve) => void waiters.add({ name, online, resolve }));
		},
		markOffline: (session) => {
			const seat = seats.find((s) => s.session === session);
			if (seat) seat.online = false;
			notify();
		},
		stop: async () => {
			for (const conn of conns) conn.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
			try {
				unlinkSync(socket);
			} catch {
				/* a server that never bound it has no socket to remove */
			}
		},
	};
}

/** The env a child needs to reach this fixture rather than the live chatd. */
export function chatdEnv(chatd: FakeChatd, overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
	return childEnv({ CHATD_SOCKET: chatd.socket, ...overrides });
}
