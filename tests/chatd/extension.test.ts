/**
 * extensions/chat/ against chatd and a real Tuwunel: how a pushed event reads
 * in the session, the subagent's account, and the one reconnect after a chatd
 * restart (WO-2026-107 § 3, rows 3, 6 and 8 on the pi side).
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import chat from "../../extensions/chat/index.ts";
import { _testClearWaitSources, pendingWaits } from "../../extensions/lib/waits.ts";
import { type ConnectOptions, injectedWith, type PiPeer, until } from "../chat-behaviour/bus.ts";
import { makePiPeer, type PiStandin } from "../chat-behaviour/adapters/pi-standin.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import type { ReadResult } from "../../apps/chatd/protocol.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK, ownerLogin } from "../helpers/tuwunel.ts";
import { asCall, connectPeer, ownerCall, q, quiet, uniq } from "./harness.ts";

/** The pinned Tuwunel runs on Linux x86_64 only; elsewhere these rows skip. */
const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

let t: TestChatd;
let ownerToken: string;
const standins: PiStandin[] = [];
beforeAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	t = await startChatdWithHomeserver();
	ownerToken = await ownerLogin(t.hs);
}, 60_000);
afterAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	for (const s of standins) await s.shutdown();
	await t.dispose();
});

async function pi(name: string, env: Record<string, string> = {}, options: ConnectOptions = {}) {
	const s = await makePiPeer({
		factory: (api: ExtensionAPI) => chat(api),
		envName: name,
		kind: "pi",
		options,
		env: { CHATD_SOCKET: t.socket, ...env },
		roles: { send: "chat_send", who: "chat_who" },
		selfName: async (tool) => ((await tool("who", {})).details as { self: string }).self,
		waits: () => pendingWaits({ branch: () => [], persist() {} }).filter((w) => w.kind === "peer"),
	});
	standins.push(s);
	return s.peer;
}

chatRows("injection", () => {
	it("row 8: the owner's DM reads [owner, <event id>] …; a room mention reads [<who> in #room, <event id>] …", async () => {
		const b = await pi(uniq("b"));
		const user = `@pi-${b.name}:${t.hs.serverName}`;
		const dm = (await ownerCall(t, ownerToken, "POST", "/_matrix/client/v3/createRoom", { preset: "trusted_private_chat", is_direct: true, invite: [user] })).json.room_id;
		const phone = (await ownerCall(t, ownerToken, "PUT", `/_matrix/client/v3/rooms/${q(dm)}/send/m.room.message/x${Date.now()}`, { msgtype: "m.text", body: "from the phone" })).json.event_id;
		expect((await injectedWith(b, "from the phone")).text).toBe(`[owner, ${phone}] from the phone`);
		const peers = (await asCall(t, "GET", `/_matrix/client/v3/directory/room/${q(`#peers:${t.hs.serverName}`)}`)).json.room_id;
		await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/join/${q(peers)}`, {});
		const inRoom = (
			await ownerCall(t, ownerToken, "PUT", `/_matrix/client/v3/rooms/${q(peers)}/send/m.room.message/y${Date.now()}`, {
				msgtype: "m.text",
				body: `@${b.name} in the room`,
				"m.mentions": { user_ids: [user] },
			})
		).json.event_id;
		expect((await injectedWith(b, "in the room")).text).toBe(`[owner in #peers, ${inRoom}] @${b.name} in the room`);
		const a = await connectPeer(t, uniq("a"));
		const fromPeer = await a.req<{ event_id: string }>("send", { to: "#peers", text: `@${b.name} from a peer` });
		expect((await injectedWith(b, "from a peer")).text).toBe(`[peer:${a.name} in #peers, ${fromPeer.event_id}] @${b.name} from a peer`);
		a.close();
	}, 30_000);

	it("send to owner reaches @scott", async () => {
		const b = await pi(uniq("b"));
		await b.tool("send", { to: "owner", message: "status for the owner" });
		const user = `@pi-${b.name}:${t.hs.serverName}`;
		const room = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(user)}/account_data/m.direct`, user)).json[t.hs.owner.userId][0];
		const seen = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=10`, user);
		const invite = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.member/${q(t.hs.owner.userId)}`, user);
		expect(invite.json.membership).toBe("invite");
		expect(seen.json.chunk.some((e: { content: { body?: string } }) => e.content.body === "status for the owner")).toBe(true);
	}, 30_000);
});

chatRows("threads in the pi tools (015/43)", () => {
	it("chat_send and chat_read take thread; a pushed thread reply is injected whole with its thread named", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await pi(uniq("b"));
		const root = await a.req<{ event_id: string; room: string }>("send", { to: "#peers", text: `@${b.name} the thread root` });
		const reply = (await b.tool("send", { to: "#peers", message: "plain reply", thread: root.event_id })).details as { event_id: string };
		const long = `@${b.name} a long reply ${"words ".repeat(700)}end`;
		const longSent = await a.req<{ event_id: string }>("send", { to: "#peers", text: long, thread: root.event_id });
		const injected = await injectedWith(b, "a long reply");
		expect(injected.text).toBe(`[peer:${a.name} in #peers, ${longSent.event_id}, thread ${root.event_id}] ${long}`);
		const folded = await b.tool("chat_read", { room: "#peers", limit: 200 });
		expect(folded.text).toContain("the thread root");
		expect(folded.text).toContain("  thread: 2 replies, 2 participants, last ");
		expect(folded.text).not.toContain("plain reply");
		const opened = await b.tool("chat_read", { room: "#peers", thread: root.event_id });
		expect(opened.text).toContain(`plain reply [${reply.event_id}]`);
		expect(opened.text).toContain(`the thread root [${root.event_id}]`);
		expect(opened.text.startsWith("#peers (3):")).toBe(true);
		a.close();
	}, 30_000);

	it("chat_send with thread and replyTo fails with chatd's reason", async () => {
		const b = await pi(uniq("b"));
		const sent = (await b.tool("send", { to: "#peers", message: "root" })).details as { event_id: string };
		await expect(b.tool("send", { to: "#peers", message: "x", thread: sent.event_id, replyTo: sent.event_id })).rejects.toThrow("chat_send: send: thread and replyTo are exclusive");
	}, 30_000);

	it("answering a reply request with thread adds no replyTo of its own, and counts as the answer", async () => {
		_testClearWaitSources();
		const a = await connectPeer(t, uniq("a"));
		const b = await pi(uniq("b"));
		const ask = await a.req<{ event_id: string; room: string }>("send", { to: b.name, text: "what is the branch?", expectReply: true });
		await injectedWith(b, "what is the branch?");
		const answer = (await b.tool("send", { to: a.name, message: "main", thread: ask.event_id })).details as { event_id: string };
		const rel = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(ask.room)}/event/${q(answer.event_id)}`, a.userId)).json.content["m.relates_to"];
		expect(rel).toEqual({ rel_type: "m.thread", event_id: ask.event_id, is_falling_back: true, "m.in_reply_to": { event_id: ask.event_id } });
		await b.emit("agent_settled");
		await quiet();
		expect(a.pushes.filter((p) => p.sender === b.name).map((p) => p.body)).toEqual(["main"]);
		a.close();
	}, 30_000);
});

chatRows("the auto-reply answers where it was asked (owner 2026-11-30)", () => {
	async function answered(b: PiPeer, asked: { text: string }, text: string): Promise<void> {
		b.branch.push(
			{ type: "message", message: { role: "user", content: asked.text } },
			{ type: "message", message: { role: "assistant", content: [{ type: "text", text }] } },
		);
		await b.emit("agent_settled");
	}

	it("a room ask is answered in its room, as a reply to it", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await pi(uniq("b"));
		const ask = await a.req<{ event_id: string }>("send", { to: "#peers", text: `@${b.name} which branch, in the room?`, expectReply: true });
		await answered(b, await injectedWith(b, "which branch, in the room?"), "main, in the room");
		const reply = await until(async () => (await a.req<ReadResult>("read", { room: "#peers" })).events.find((e) => e.body === "main, in the room"), 15_000, "the auto-reply in #peers");
		expect(reply.replyTo).toBe(ask.event_id);
		a.close();
	}, 30_000);

	it("a DM ask answered in a room by an explicit replyTo gets no auto-reply as well", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await pi(uniq("b"));
		const ask = await a.req<{ event_id: string }>("send", { to: b.name, text: "which branch, by DM?", expectReply: true });
		const asked = await injectedWith(b, "which branch, by DM?");
		await b.tool("send", { to: "#peers", message: "main, posted in the room", replyTo: ask.event_id });
		await a.pushed("replied in #peers");
		await answered(b, asked, "the turn's closing text");
		await quiet();
		expect(a.pushes.filter((p) => p.body === "the turn's closing text")).toEqual([]);
		a.close();
	}, 30_000);

	it("a thread ask is answered in its thread", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await pi(uniq("b"));
		const root = await a.req<{ event_id: string }>("send", { to: "#peers", text: "a thread root for the auto-reply" });
		await a.req("send", { to: "#peers", text: `@${b.name} which branch, in the thread?`, thread: root.event_id, expectReply: true });
		await answered(b, await injectedWith(b, "which branch, in the thread?"), "main, in the thread");
		const reply = await until(async () => (await a.req<ReadResult>("read", { room: "#peers", thread: root.event_id })).events.find((e) => e.body === "main, in the thread"), 15_000, "the auto-reply in the thread");
		expect(reply.thread).toBe(root.event_id);
		a.close();
	}, 30_000);
});

chatRows("a reply-wait asked in a room", () => {
	it("a reply sent there while chatd was down ends it after the reconnect: the relations listing finds it", async () => {
		_testClearWaitSources();
		const relay = await connectPeer(t, uniq("relay"));
		const alice = await pi(uniq("alice"));
		const sent = await alice.tool("send", { to: "#peers", message: "anyone know the release branch?", expectReply: true });
		const ask = sent.details as { event_id: string; room: string };
		expect(alice.waits()).toHaveLength(1);
		await relay.pushed("anyone know").catch(() => {});
		await t.kill();
		await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(ask.room)}/send/m.room.message/rel${Date.now()}`, relay.userId, {
			msgtype: "m.text",
			body: "release-2",
			"m.relates_to": { "m.in_reply_to": { event_id: ask.event_id } },
		});
		await t.start();
		await until(() => (alice.waits().length === 0 ? true : undefined), 30_000, "the room wait to end after the reconnect");
	}, 60_000);
});

chatRows("a subagent session", () => {
	it("connects as kind subagent under its name; @room does not reach it, a DM does", async () => {
		const s = await pi(uniq("sub"), { PI_SUBAGENT_DEPTH: "1" });
		const user = `@pi-${s.name}:${t.hs.serverName}`;
		const profile = (await asCall(t, "GET", `/_matrix/client/v3/profile/${q(user)}`, user)).json;
		expect(profile["dev.pi.kind"]).toBe("subagent");
		// A subagent's hello names its process, so chatd finishes it when that process exits (015/41).
		expect(profile["dev.pi.pid"]).toBe(String(process.pid));
		const a = await connectPeer(t, uniq("a"));
		await a.req("send", { to: "#peers", text: "@room all hands" });
		await a.req("send", { to: s.name, text: "just for you" });
		await injectedWith(s, "just for you");
		await quiet();
		expect(s.injected.some((m) => m.text.includes("all hands"))).toBe(false);
		a.close();
	}, 30_000);
});

chatRows("a scripted session", () => {
	it("an RPC session's hello carries its pid, and an interactive one's does not", async () => {
		const rpc = await pi(`pi-${randomUUID()}`, {}, { mode: "rpc" });
		const tui = await pi(`pi-${randomUUID()}`);
		const pidOf = async (name: string) => {
			const user = `@pi-${name}:${t.hs.serverName}`;
			return (await asCall(t, "GET", `/_matrix/client/v3/profile/${q(user)}`, user)).json["dev.pi.pid"];
		};
		expect(await pidOf(rpc.name)).toBe(String(process.pid));
		expect(await pidOf(tui.name)).toBe("");
	}, 30_000);
});

chatRows("a chatd restart", () => {
	it("the extension reconnects once; mail after it is injected, and a reply sent while chatd was down ends the wait", async () => {
		_testClearWaitSources();
		const bob = await connectPeer(t, uniq("bob"));
		const alice = await pi(uniq("alice"));
		const sent = await alice.tool("send", { to: bob.name, message: "answer across the restart", expectReply: true });
		const ask = sent.details as { event_id: string; room: string };
		expect(alice.waits()).toHaveLength(1);
		await bob.pushed("answer across the restart");
		await t.kill();
		await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(ask.room)}/send/m.room.message/gap${Date.now()}`, bob.userId, {
			msgtype: "m.text",
			body: "sent in the gap",
			"m.relates_to": { "m.in_reply_to": { event_id: ask.event_id } },
		});
		await t.start();
		await until(() => (alice.waits().length === 0 ? true : undefined), 30_000, "the wait to end after the reconnect").catch((e) => {
			throw new Error(`${e.message}; notices: ${JSON.stringify(alice.notices)}; injected: ${JSON.stringify(alice.injected)}`);
		});
		await injectedWith(alice, "sent in the gap", 30_000);
		const bob2 = await connectPeer(t, bob.name);
		await bob2.req("send", { to: alice.name, text: "after the restart" });
		await injectedWith(alice, "after the restart");
		bob2.close();
	}, 60_000);
});
