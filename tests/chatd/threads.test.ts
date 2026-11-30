/**
 * WO-chat-rooms build 2 at the socket: the event id in every pushed label,
 * threaded sends, and collapsed thread reading (015/38, 015/43; work-orders/
 * WO-chat-rooms.md § Threaded sends and § Build 2 acceptance). The pi tools
 * and the CLI have their rows in extension.test.ts and cli.test.ts.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type Pushed, type ReadResult, mailLabel, readLines } from "../../apps/chatd/protocol.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK, ownerLogin } from "../helpers/tuwunel.ts";
import { type SocketPeer, asCall, connectPeer, ownerCall, q, uniq } from "./harness.ts";

const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

let t: TestChatd;
let ownerToken: string;
beforeAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	t = await startChatdWithHomeserver();
	ownerToken = await ownerLogin(t.hs);
}, 60_000);
afterAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	await t.dispose();
});

interface Sent {
	event_id: string;
	room: string;
}

/** Two peers in a room of their own, so a read sees this row's messages only. */
async function pair(): Promise<{ a: SocketPeer; b: SocketPeer; room: string; name: string }> {
	const a = await connectPeer(t, uniq("a"));
	const b = await connectPeer(t, uniq("b"));
	const name = uniq("thr");
	await a.req("rooms", { action: "create", name, invite: [b.name] });
	await b.req("rooms", { action: "join", room: `#${name}` });
	return { a, b, room: `#${name}`, name };
}

/** Distinct millisecond stamps: a thread's order is its events' times. */
const tick = () => Bun.sleep(5);

const eventOf = async (peer: SocketPeer, room: string, id: string) =>
	(await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/event/${q(id)}`, peer.userId)).json as { room_id: string; origin_server_ts: number; content: Record<string, any> };

const bodies = (events: Pushed[]) => events.map((e) => e.body);

chatRows("event ids in pushed mail (015/43)", () => {
	it("a room message's label carries its event id, and a DM's", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		await a.req("send", { to: "#peers", text: `@${b.name} to the room` });
		const inRoom = await b.pushed("to the room");
		expect(inRoom.event_id).toStartWith("$");
		expect(mailLabel(inRoom)).toBe(`[peer:${a.name} in #peers, ${inRoom.event_id}]`);
		await a.req("send", { to: b.name, text: "to you alone" });
		const dm = await b.pushed("to you alone");
		expect(mailLabel(dm)).toBe(`[peer:${a.name}, ${dm.event_id}]`);
		a.close();
		b.close();
	}, 30_000);

	it("a message inside a thread names its root and arrives whole", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const root = await a.req<Sent>("send", { to: "#peers", text: `@${b.name} thread root` });
		const long = `@${b.name} reply ${"long ".repeat(800)}end`;
		const reply = await a.req<Sent>("send", { to: "#peers", text: long, thread: root.event_id });
		const pushedRoot = await b.pushed("thread root");
		const pushed = await b.pushed("reply long");
		expect(pushedRoot.thread).toBeUndefined();
		expect(mailLabel(pushedRoot)).toBe(`[peer:${a.name} in #peers, ${root.event_id}]`);
		expect(pushed.thread).toBe(root.event_id);
		expect(mailLabel(pushed)).toBe(`[peer:${a.name} in #peers, ${reply.event_id}, thread ${root.event_id}]`);
		expect(pushed.body).toBe(long);
		a.close();
		b.close();
	}, 30_000);
});

chatRows("threaded send (§ Threaded sends)", () => {
	it("posts an m.thread relation on the root, with the given event as the fallback reply", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		const reply = await b.req<Sent>("send", { to: room, text: "reply", thread: root.event_id });
		expect((await eventOf(a, root.room, reply.event_id)).content["m.relates_to"]).toEqual({
			rel_type: "m.thread",
			event_id: root.event_id,
			is_falling_back: true,
			"m.in_reply_to": { event_id: root.event_id },
		});
		a.close();
		b.close();
	}, 30_000);

	it("resolves an event inside a thread to the thread's root", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		const first = await b.req<Sent>("send", { to: room, text: "first", thread: root.event_id });
		const second = await a.req<Sent>("send", { to: room, text: "second", thread: first.event_id });
		expect((await eventOf(a, root.room, second.event_id)).content["m.relates_to"]).toEqual({
			rel_type: "m.thread",
			event_id: root.event_id,
			is_falling_back: true,
			"m.in_reply_to": { event_id: first.event_id },
		});
		a.close();
		b.close();
	}, 30_000);

	it("fails naming the event and the room when the event is not in that room", async () => {
		const { a, b, room } = await pair();
		const elsewhere = await a.req<Sent>("send", { to: "#peers", text: "posted in #peers" });
		const here = await a.req<Sent>("send", { to: room, text: "posted here" });
		await expect(b.req("send", { to: room, text: "x", thread: elsewhere.event_id })).rejects.toThrow(`event ${elsewhere.event_id} is not in ${room}`);
		await expect(b.req("send", { to: "#peers", text: "x", thread: here.event_id })).rejects.toThrow(`event ${here.event_id} is not in #peers`);
		await expect(b.req("send", { to: room, text: "x", thread: "$nonexistent:example" })).rejects.toThrow(`event $nonexistent:example is not in ${room}`);
		// Nothing was sent by the failed attempts.
		const seen = await b.req<ReadResult>("read", { room });
		expect(bodies(seen.events)).toEqual(["posted here"]);
		a.close();
		b.close();
	}, 30_000);

	it("refuses a replyTo whose event is in another room, and sends nothing (owner 2026-11-30)", async () => {
		const { a, b, room } = await pair();
		const elsewhere = await a.req<Sent>("send", { to: "#peers", text: "posted in #peers" });
		const here = await a.req<Sent>("send", { to: room, text: "posted here" });
		await expect(b.req("send", { to: room, text: "x", replyTo: elsewhere.event_id })).rejects.toThrow(`event ${elsewhere.event_id} is not in ${room}`);
		await expect(b.req("send", { to: a.name, text: "x", replyTo: here.event_id })).rejects.toThrow(`event ${here.event_id} is not in ${a.name}`);
		await expect(b.req("send", { to: room, text: "x", replyTo: "" })).rejects.toThrow('send: replyTo is an event id, got ""');
		expect(bodies((await b.req<ReadResult>("read", { room })).events)).toEqual(["posted here"]);
		const answer = await b.req<Sent>("send", { to: room, text: "answer", replyTo: here.event_id });
		expect((await eventOf(b, answer.room, answer.event_id)).content["m.relates_to"]).toEqual({ "m.in_reply_to": { event_id: here.event_id } });
		a.close();
		b.close();
	}, 30_000);

	it("a DM question answered in a room: the answer posts unquoted, and a pointer DM replies to the question (owner 2026-11-30)", async () => {
		const { a, b, room } = await pair();
		const ask = await a.req<Sent>("send", { to: b.name, text: "which branch?" });
		const answer = await b.req<Sent & { pointer?: string }>("send", { to: room, text: "main", replyTo: ask.event_id });
		expect((await eventOf(b, answer.room, answer.event_id)).content["m.relates_to"]).toBeUndefined();
		expect(answer.pointer).toBeDefined();
		const pointer = await eventOf(b, ask.room, answer.pointer as string);
		expect(pointer.content["m.relates_to"]).toEqual({ "m.in_reply_to": { event_id: ask.event_id } });
		expect(pointer.content.body).toBe(`replied in ${room}: https://matrix.to/#/${encodeURIComponent(answer.room)}/${encodeURIComponent(answer.event_id)}`);
		await a.pushed("replied in");
		a.close();
		b.close();
	}, 30_000);

	it("refuses thread together with replyTo, and sends nothing", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await expect(b.req("send", { to: room, text: "x", thread: root.event_id, replyTo: root.event_id })).rejects.toThrow("thread and replyTo are exclusive");
		expect(bodies((await b.req<ReadResult>("read", { room })).events)).toEqual(["root"]);
		a.close();
		b.close();
	}, 30_000);

	it("refuses a thread that is not an event id", async () => {
		const { a, b, room } = await pair();
		await expect(b.req("send", { to: room, text: "x", thread: 7 })).rejects.toThrow("thread is an event id");
		await expect(b.req("send", { to: room, text: "x", thread: "" })).rejects.toThrow("thread is an event id");
		a.close();
		b.close();
	}, 30_000);
});

chatRows("thread reading (015/43)", () => {
	it("shows a thread as its root with reply count, participants and last activity; replies leave the list", async () => {
		const { a, b, room } = await pair();
		await a.req("send", { to: room, text: "before" });
		const root = await a.req<Sent>("send", { to: room, text: "the root" });
		await tick();
		await b.req("send", { to: room, text: "reply one", thread: root.event_id });
		await tick();
		const last = await b.req<Sent>("send", { to: room, text: "reply two", thread: root.event_id });
		await tick();
		await a.req("send", { to: room, text: "after" });
		const r = await b.req<ReadResult>("read", { room });
		expect(bodies(r.events)).toEqual(["before", "the root", "after"]);
		expect(r.threads).toEqual({ [root.event_id]: { replies: 2, participants: 2, last: (await eventOf(a, root.room, last.event_id)).origin_server_ts } });
		const lines = readLines(r);
		const at = lines.findIndex((l) => l.includes("the root"));
		expect(lines[at + 1]).toBe(`  thread: 2 replies, 2 participants, last ${new Date(r.threads[root.event_id].last).toISOString()}`);
		expect(lines).toHaveLength(4);
		a.close();
		b.close();
	}, 30_000);

	it("a list read moves the read marker to the newest message, a thread reply too", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		const reply = await a.req<Sent>("send", { to: room, text: "newest is a reply", thread: root.event_id });
		await b.req("read", { room });
		const marker = await asCall(t, "GET", `/_matrix/client/v3/user/${q(b.userId)}/rooms/${q(root.room)}/account_data/m.fully_read`, b.userId);
		expect(marker.json.event_id).toBe(reply.event_id);
		a.close();
		b.close();
	}, 30_000);

	it("counts read in the singular: 1 reply, 1 participant", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await a.req("send", { to: room, text: "only reply", thread: root.event_id });
		const lines = readLines(await b.req<ReadResult>("read", { room }));
		expect(lines[1]).toMatch(/^  thread: 1 reply, 1 participant, last /);
		a.close();
		b.close();
	}, 30_000);

	it("shows a thread whose root is before the window, as its root", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "old root" });
		for (const n of [1, 2, 3]) {
			await tick();
			await a.req("send", { to: room, text: `filler ${n}` });
		}
		await tick();
		await b.req("send", { to: room, text: "late reply", thread: root.event_id });
		const r = await b.req<ReadResult>("read", { room, limit: 2 });
		expect(bodies(r.events)).toEqual(["old root", "filler 2", "filler 3"]);
		expect(r.threads[root.event_id]).toMatchObject({ replies: 1, participants: 2 });
		a.close();
		b.close();
	}, 30_000);

	it("lists a thread's root and its replies in order, whole, from the root or from any reply", async () => {
		const { a, b, room } = await pair();
		await a.req("send", { to: room, text: "unrelated" });
		const root = await a.req<Sent>("send", { to: room, text: "the root" });
		const long = `reply ${"long ".repeat(800)}end`;
		await tick();
		const one = await b.req<Sent>("send", { to: room, text: long, thread: root.event_id });
		await tick();
		await a.req("send", { to: room, text: "reply two", thread: one.event_id });
		await tick();
		await b.req("send", { to: room, text: "reply three", thread: root.event_id });
		for (const id of [root.event_id, one.event_id]) {
			const r = await a.req<ReadResult>("read", { room, thread: id });
			expect(bodies(r.events)).toEqual(["the root", long, "reply two", "reply three"]);
			expect(r.events.map((e) => e.thread)).toEqual([undefined, root.event_id, root.event_id, root.event_id]);
			expect(r.threads).toEqual({});
		}
		a.close();
		b.close();
	}, 30_000);

	it("a thread read takes neither since nor limit, and an event of another room fails naming both", async () => {
		const { a, b, room } = await pair();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		const elsewhere = await a.req<Sent>("send", { to: "#peers", text: "elsewhere" });
		await expect(b.req("read", { room, thread: root.event_id, limit: 5 })).rejects.toThrow("thread takes no since or limit");
		await expect(b.req("read", { room, thread: root.event_id, since: root.event_id })).rejects.toThrow("thread takes no since or limit");
		await expect(b.req("read", { room, thread: elsewhere.event_id })).rejects.toThrow(`event ${elsewhere.event_id} is not in ${room}`);
		a.close();
		b.close();
	}, 30_000);

	it("reads a thread the owner started from his own client: the homeserver holds it, chatd keeps nothing", async () => {
		const a = await connectPeer(t, uniq("a"));
		const peers = (await asCall(t, "GET", `/_matrix/client/v3/directory/room/${q(`#peers:${t.hs.serverName}`)}`)).json.room_id;
		await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/join/${q(peers)}`, {});
		const put = async (body: string, relates?: Record<string, unknown>): Promise<string> =>
			(await ownerCall(t, ownerToken, "PUT", `/_matrix/client/v3/rooms/${q(peers)}/send/m.room.message/o${uniq("x")}`, { msgtype: "m.text", body, ...(relates ? { "m.relates_to": relates } : {}) })).json.event_id;
		const root = await put("owner's root");
		await tick();
		await put("owner's reply", { rel_type: "m.thread", event_id: root, is_falling_back: true, "m.in_reply_to": { event_id: root } });
		await tick();
		await a.req("send", { to: "#peers", text: "puppet joins in", thread: root });
		const thread = await a.req<ReadResult>("read", { room: "#peers", thread: root });
		expect(thread.events.map((e) => [e.sender, e.body])).toEqual([
			["owner", "owner's root"],
			["owner", "owner's reply"],
			[a.name, "puppet joins in"],
		]);
		const list = await a.req<ReadResult>("read", { room: "#peers", limit: 200 });
		expect(list.threads[root]).toMatchObject({ replies: 2, participants: 2 });
		expect(bodies(list.events)).toContain("owner's root");
		expect(bodies(list.events)).not.toContain("owner's reply");
		a.close();
	}, 30_000);
});
