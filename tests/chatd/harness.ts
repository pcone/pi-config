/**
 * Socket-level peers for the chatd rows: a hello'd client that records its
 * pushes, plus the homeserver calls a row uses to look behind chatd.
 */

import { ChatClient } from "../../apps/chatd/client.ts";
import { localpart } from "../../apps/chatd/names.ts";
import type { Pushed } from "../../apps/chatd/protocol.ts";
import type { TestChatd } from "../helpers/chatd.ts";

export interface SocketPeer {
	name: string;
	userId: string;
	client: ChatClient;
	pushes: Pushed[];
	req<T = unknown>(verb: string, params?: Record<string, unknown>): Promise<T>;
	/** Resolves with the first push whose body contains `needle`. */
	pushed(needle: string, timeoutMs?: number): Promise<Pushed>;
	ack(...events: Pushed[]): Promise<void>;
	close(): void;
}

let seq = 0;
export const uniq = (base: string) => `${base}-${Date.now().toString(36).slice(-4)}${++seq}`;

export async function connectPeer(
	t: TestChatd,
	name: string,
	kind: "pi" | "subagent" | "claude" = "pi",
	extra: Record<string, unknown> = {},
): Promise<SocketPeer> {
	const client = await t.client();
	const pushes: Pushed[] = [];
	client.onPush((p) => pushes.push(p));
	const hello = await client.request<{ userId: string }>("hello", {
		peer: name,
		kind,
		session: `${name}-session`,
		cwd: "/w",
		...(kind === "claude" ? { claudePid: process.pid } : {}),
		// A subagent's hello names its process (015/41); this test process is alive for as long as the peer is.
		...(kind === "subagent" ? { pid: process.pid } : {}),
		...extra,
	});
	return {
		name,
		userId: hello.userId,
		client,
		pushes,
		req: (verb, params = {}) => client.request(verb, params),
		async pushed(needle, timeoutMs = 10_000) {
			const deadline = Date.now() + timeoutMs;
			for (;;) {
				const p = pushes.find((x) => x.body.includes(needle));
				if (p) return p;
				if (Date.now() > deadline) throw new Error(`${name}: no push containing "${needle}" (got: ${pushes.map((x) => x.body).join(" | ")})`);
				await Bun.sleep(20);
			}
		},
		async ack(...events) {
			await client.request("ack", { event_ids: events.map((e) => e.event_id) });
		},
		close: () => client.close(),
	};
}

/** A homeserver call as the appservice, optionally as a puppet. */
export async function asCall(t: TestChatd, method: string, path: string, user?: string, body?: unknown): Promise<{ status: number; json: any }> {
	const url = new URL(t.hs.url + path);
	if (user) url.searchParams.set("user_id", user);
	const r = await fetch(url, {
		method,
		headers: { authorization: `Bearer ${t.hs.asToken}`, "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await r.text();
	return { status: r.status, json: text ? JSON.parse(text) : {} };
}

export async function ownerCall(t: TestChatd, token: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
	const r = await fetch(t.hs.url + path, {
		method,
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await r.text();
	return { status: r.status, json: text ? JSON.parse(text) : {} };
}

export const puppet = (t: TestChatd, name: string) => `@${localpart(name)}:${t.hs.serverName}`;
export const q = encodeURIComponent;

/** The id of the room chatd owns under `alias`, as the directory resolves it. */
export async function ownedRoom(t: TestChatd, alias: string): Promise<string> {
	const r = await asCall(t, "GET", `/_matrix/client/v3/directory/room/${q(`#${alias}:${t.hs.serverName}`)}`);
	if (r.status !== 200) throw new Error(`#${alias} does not resolve: ${r.status}`);
	return r.json.room_id;
}

/** The `m.room.message` events of a chatd-owned room, newest first, read as `@pi-system`. */
export async function roomPosts(t: TestChatd, alias: string): Promise<{ body: string; mentions?: { user_ids?: string[] } }[]> {
	const room = await ownedRoom(t, alias);
	const sys = `@pi-system:${t.hs.serverName}`;
	const r = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=200`, sys);
	return (r.json.chunk as { type: string; content: Record<string, any> }[])
		.filter((e) => e.type === "m.room.message" && typeof e.content.body === "string")
		.map((e) => ({ body: e.content.body as string, mentions: e.content["m.mentions"] }));
}

export async function quiet(ms = 600): Promise<void> {
	await Bun.sleep(ms);
}
