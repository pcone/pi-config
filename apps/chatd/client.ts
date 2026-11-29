/**
 * A connection to chatd's Unix socket, shared by the `chat` CLI and the pi
 * extension. Requests are multiplexed by id; pushes go to `onPush`.
 */

import { connect, type Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { ChatError, type ErrorCode, type Pushed } from "./protocol.ts";

/** How long a client keeps trying after a drop (WO-2026-107: one reconnect window per drop). */
export function reconnectWindowMs(env: NodeJS.ProcessEnv = process.env): number {
	// Internal test seam, not a documented setting.
	const raw = env.CHAT_RECONNECT_MS;
	if (raw === undefined) return 30_000;
	const ms = Number(raw);
	if (!Number.isFinite(ms) || ms <= 0) throw new Error(`CHAT_RECONNECT_MS must be a positive number, got ${raw}`);
	return ms;
}

/**
 * Retry `open` every 500 ms until it succeeds or the window closes; then
 * throw naming chatd. One window per drop: a later drop gets its own. An
 * error `retryable` rejects ends the wait at once, as it is.
 */
export async function reconnectWithin<T>(open: () => Promise<T>, windowMs: number, retryable: (err: unknown) => boolean = () => true): Promise<T> {
	const until = Date.now() + windowMs;
	for (;;) {
		try {
			return await open();
		} catch (err) {
			if (!retryable(err)) throw err;
			if (Date.now() > until) {
				throw new ConnectionLost(`chatd did not come back within ${Math.round(windowMs / 1000)} s: ${(err as Error).message}`);
			}
			await sleep(500); // not Bun.sleep: pi loads this file on Node
		}
	}
}

/** The client lost chatd: it was not reachable, or it closed the connection. A `refused` answer from chatd is not one. */
export class ConnectionLost extends ChatError {
	constructor(message: string) {
		super(message, "refused");
	}
}

export class ChatClient {
	private seq = 0;
	private buf = "";
	private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
	private pushHandlers: ((p: Pushed) => void)[] = [];
	private closeHandlers: (() => void)[] = [];
	closed = false;

	private constructor(private readonly socket: Socket) {
		socket.setEncoding("utf8");
		socket.on("data", (d: string) => this.handleData(d));
		socket.on("close", () => this.handleClose());
		socket.on("error", () => {
			/* reported by close */
		});
	}

	static connect(path: string): Promise<ChatClient> {
		return new Promise((resolve, reject) => {
			const s = connect(path);
			const fail = (err: Error) => reject(new ConnectionLost(`chatd is not reachable at ${path}: ${err.message}`));
			s.once("error", fail);
			s.once("connect", () => {
				s.off("error", fail);
				resolve(new ChatClient(s));
			});
		});
	}

	onPush(fn: (p: Pushed) => void): void {
		this.pushHandlers.push(fn);
	}

	onClose(fn: () => void): void {
		this.closeHandlers.push(fn);
	}

	request<T = unknown>(verb: string, params: Record<string, unknown> = {}): Promise<T> {
		if (this.closed) return Promise.reject(new ConnectionLost("the connection to chatd is closed"));
		const id = ++this.seq;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
			this.socket.write(`${JSON.stringify({ ...params, id, verb })}\n`);
		});
	}

	close(): void {
		this.socket.end();
		this.socket.destroy();
	}

	private handleData(d: string): void {
		this.buf += d;
		let i: number;
		while ((i = this.buf.indexOf("\n")) >= 0) {
			const line = this.buf.slice(0, i);
			this.buf = this.buf.slice(i + 1);
			if (!line) continue;
			const msg = JSON.parse(line) as { id?: number; ok?: boolean; result?: unknown; error?: string; code?: ErrorCode; push?: Pushed };
			if (msg.push) {
				for (const h of this.pushHandlers) h(msg.push);
				continue;
			}
			const p = msg.id === undefined ? undefined : this.pending.get(msg.id);
			if (!p) continue;
			this.pending.delete(msg.id!);
			if (msg.ok) p.resolve(msg.result);
			else p.reject(new ChatError(msg.error ?? "chatd error", msg.code));
		}
	}

	private handleClose(): void {
		if (this.closed) return;
		this.closed = true;
		for (const p of this.pending.values()) p.reject(new ConnectionLost("chatd closed the connection"));
		this.pending.clear();
		for (const h of this.closeHandlers) h();
	}
}
