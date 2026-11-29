/**
 * WO-chat-discussion at the socket: broadcast push kinds, the hold, one delivery
 * per thread, the label, the post budget, and the pause a ledger starts (015/46,
 * docs/design/chat.md § Group discussion). The test chatd holds no broadcast
 * unless a row sets `hold`, so the other suites wait on nothing.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Recipient, NO_PUSH_CONTEXT, classify } from "../../apps/chatd/classify.ts";
import { HOLD_MAX_MS, HOLD_MIN_MS, drawHold, isScribe, pausedAt, postsSinceRestart } from "../../apps/chatd/discussion.ts";
import { renderMail } from "../../apps/chatd/cli.ts";
import type { MatrixEvent } from "../../apps/chatd/matrix.ts";
import { type Pushed, deliveryGroups, mailLabel } from "../../apps/chatd/protocol.ts";
import chat from "../../extensions/chat/index.ts";
import { pendingWaits } from "../../extensions/lib/waits.ts";
import { type PiPeer, until } from "../chat-behaviour/bus.ts";
import { makePiPeer, type PiStandin } from "../chat-behaviour/adapters/pi-standin.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK, ownerLogin } from "../helpers/tuwunel.ts";
import { type SocketPeer, asCall, connectPeer, ownerCall, q, quiet, roomPosts, uniq } from "./harness.ts";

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

interface Sent {
	event_id: string;
	room: string;
	/** The root of the thread it was posted in. */
	thread?: string;
}

/** Distinct millisecond stamps: a thread's order is its events' times. */
const tick = () => Bun.sleep(5);

/** Three peers in a room of their own. */
async function trio(): Promise<{ a: SocketPeer; b: SocketPeer; c: SocketPeer; room: string }> {
	const a = await connectPeer(t, uniq("a"));
	const b = await connectPeer(t, uniq("b"));
	const c = await connectPeer(t, uniq("c"));
	const name = uniq("disc");
	await a.req("rooms", { action: "create", name, invite: [b.name, c.name] });
	await b.req("rooms", { action: "join", room: `#${name}` });
	await c.req("rooms", { action: "join", room: `#${name}` });
	return { a, b, c, room: `#${name}` };
}

const closeAll = (...peers: SocketPeer[]) => {
	for (const p of peers) p.close();
};

const reply = async (p: SocketPeer, room: string, root: string, text: string, extra: Record<string, unknown> = {}) => {
	const r = await p.req<Sent>("send", { to: room, text, thread: root, ...extra });
	await tick();
	return r;
};

/** The owner posts in `#peers`, optionally inside a thread. The owner joins first. */
async function ownerPost(body: string, root?: string, mentions?: { user_ids: string[] }): Promise<string> {
	const peers = (await asCall(t, "GET", `/_matrix/client/v3/directory/room/${q(`#peers:${t.hs.serverName}`)}`)).json.room_id;
	await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/join/${q(peers)}`, {});
	const relates = root ? { "m.relates_to": { rel_type: "m.thread", event_id: root, is_falling_back: true, "m.in_reply_to": { event_id: root } } } : {};
	const r = await ownerCall(t, ownerToken, "PUT", `/_matrix/client/v3/rooms/${q(peers)}/send/m.room.message/o${uniq("x")}`, { msgtype: "m.text", body, ...relates, ...(mentions ? { "m.mentions": mentions } : {}) });
	await tick();
	return r.json.event_id;
}

const has = (p: SocketPeer, needle: string) => p.pushes.some((x) => x.body.includes(needle));

describe("classify: the push kind (015/46)", () => {
	const me: Recipient = { userId: "@me:t", peer: "me", kind: "pi", membership: () => "join", isDirect: () => false, level: () => "all" };
	const event = (content: Record<string, unknown>, extra: Partial<MatrixEvent> = {}): MatrixEvent => ({
		event_id: "$e",
		room_id: "!r",
		sender: "@other:t",
		type: "m.room.message",
		origin_server_ts: 1,
		content: { msgtype: "m.text", body: "hi", ...content },
		...extra,
	});
	const inThread = { "m.relates_to": { rel_type: "m.thread", event_id: "$root" } };
	const participants = { pushAll: [], thread: { participants: new Set(["@me:t", "@other:t"]), paused: false } };

	it("a thread reply to a participant (arm 8) and an @room (arm 9) are broadcasts, thread and room; every other push arm is direct", () => {
		expect(classify(event(inThread), "!r", me, participants)).toBe("thread");
		expect(classify(event({ "m.mentions": { room: true } }), "!r", me, NO_PUSH_CONTEXT)).toBe("room");
		// A thread reply from a non-participant that is an @room: arm 9.
		expect(classify(event({ ...inThread, "m.mentions": { room: true } }), "!r", me, { pushAll: [], thread: { participants: new Set(["@x:t"]), paused: false } })).toBe("room");
		// The direct arms: a DM, a mention (also inside a thread), a room's push list, an invite.
		expect(classify(event({}), "!r", { ...me, isDirect: () => true }, NO_PUSH_CONTEXT)).toBe("direct");
		expect(classify(event({ "m.mentions": { user_ids: ["@me:t"] } }), "!r", me, NO_PUSH_CONTEXT)).toBe("direct");
		expect(classify(event({ ...inThread, "m.mentions": { user_ids: ["@me:t"] } }), "!r", me, participants)).toBe("direct");
		expect(classify(event({}), "!r", me, { ...NO_PUSH_CONTEXT, pushAll: ["me"] })).toBe("direct");
		expect(classify(event({ membership: "invite" }, { type: "m.room.member", state_key: "@me:t" }), "!r", { ...me, membership: () => "invite" }, NO_PUSH_CONTEXT)).toBe("direct");
		// No push stays no push.
		expect(classify(event({}), "!r", { ...me, level: () => "mentions" }, NO_PUSH_CONTEXT)).toBe("none");
	});

	it("a paused thread pushes nothing by arm 8: a mention still pushes and the arms after it decide", () => {
		const paused = { pushAll: [], thread: { participants: new Set(["@me:t", "@other:t"]), paused: true } };
		expect(classify(event(inThread), "!r", { ...me, level: () => "mentions" }, paused)).toBe("none");
		expect(classify(event(inThread), "!r", me, paused)).toBe("digest");
		expect(classify(event({ ...inThread, "m.mentions": { user_ids: ["@me:t"] } }), "!r", me, paused)).toBe("direct");
	});
});

describe("the thread's facts (015/46)", () => {
	const OWNER = "@owner:t";
	const ev = (id: string, sender: string, ts: number, content: Record<string, unknown> = {}): MatrixEvent => ({
		event_id: id,
		room_id: "!r",
		sender,
		type: "m.room.message",
		origin_server_ts: ts,
		content: { msgtype: "m.text", body: id, ...content },
	});
	const ledger = (id: string, sender: string, ts: number) => ev(id, sender, ts, { "dev.pi.ledger": true });

	it("a ledger from the thread's author is no restart: the pause stands until the author posts for real", () => {
		const root = ev("$root", "@author:t", 1);
		const t = { root, replies: [ev("$x1", "@x:t", 2), ledger("$ledger", "@author:t", 3), ev("$x2", "@x:t", 4), ev("$author2", "@author:t", 5), ev("$x3", "@x:t", 6)] };
		expect(pausedAt(t, t.replies[1], OWNER)).toBe(true);
		expect(pausedAt(t, t.replies[2], OWNER)).toBe(true);
		expect(pausedAt(t, t.replies[3], OWNER)).toBe(false);
		expect(pausedAt(t, t.replies[4], OWNER)).toBe(false);
		expect(pausedAt(t, t.replies[0], OWNER)).toBe(false);
		// The author's ledger restarts no budget either: x posted twice before it.
		const spent = { root, replies: [ev("$x1", "@x:t", 2), ev("$x2", "@x:t", 3), ledger("$ledger", "@author:t", 4)] };
		expect(postsSinceRestart(spent, "@x:t", OWNER)).toBe(2);
	});

	it("post, ledger, post is two posts: a ledger is not counted", () => {
		const root = ev("$root", "@a:t", 1);
		const x = "@x:t";
		expect(postsSinceRestart({ root, replies: [ev("$1", x, 2), ledger("$l", x, 3)] }, x, OWNER)).toBe(1);
		expect(postsSinceRestart({ root, replies: [ev("$1", x, 2), ledger("$l", x, 3), ev("$2", x, 4)] }, x, OWNER)).toBe(2);
		expect(postsSinceRestart({ root, replies: [ev("$1", x, 2), ev("$2", x, 3), ev("$o", OWNER, 4), ev("$3", x, 5)] }, x, OWNER)).toBe(1);
	});

	it("the scribe is who the root addresses by arm 6's rule, the owner aside, else the first 'scribing'", () => {
		const me = { userId: "@s:t", peer: "s-peer" };
		const other = { userId: "@o:t", peer: "o-peer" };
		const named = { root: ev("$r", "@a:t", 1, { "m.mentions": { user_ids: ["@s:t"] } }), replies: [] };
		expect(isScribe(named, me, OWNER)).toBe(true);
		expect(isScribe(named, other, OWNER)).toBe(false);
		const bare = { root: ev("$r", "@a:t", 1, { body: "@s-peer which one?" }), replies: [] };
		expect(isScribe(bare, me, OWNER)).toBe(true);
		expect(isScribe(bare, other, OWNER)).toBe(false);
		const ownerOnly = { root: ev("$r", "@a:t", 1, { "m.mentions": { user_ids: [OWNER] }, body: "@s-peer ?" }), replies: [ev("$1", "@o:t", 2, { body: "scribing" })] };
		expect(isScribe(ownerOnly, other, OWNER)).toBe(true);
		expect(isScribe(ownerOnly, me, OWNER)).toBe(false);
		expect(isScribe({ root: ev("$r", "@a:t", 1), replies: [] }, me, OWNER)).toBe(false);
	});
});

describe("the hold's draw (015/46)", () => {
	it("is uniform in [5 s, 30 s)", () => {
		expect([HOLD_MIN_MS, HOLD_MAX_MS]).toEqual([5_000, 30_000]);
		expect(drawHold(() => 0)).toBe(5_000);
		expect(drawHold(() => 0.999999)).toBeLessThan(30_000);
		for (let i = 0; i < 500; i++) {
			const ms = drawHold();
			expect(ms).toBeGreaterThanOrEqual(5_000);
			expect(ms).toBeLessThan(30_000);
		}
	});
});

describe("delivery groups and labels (015/46)", () => {
	const push = (id: string, extra: Partial<Pushed> = {}): Pushed => ({
		event_id: id,
		room_id: "!r",
		room: "#x",
		direct: false,
		sender: "s",
		what: "message",
		body: `body ${id}`,
		expectReply: false,
		delivery: "followUp",
		ts: 1,
		...extra,
	});
	const b = (id: string, thread: string | undefined, extra: Partial<Pushed> = {}) => push(id, { thread, broadcast: { replies: 1, sessions: 2 }, ...extra });

	const ids = (events: Pushed[]) => deliveryGroups(events).map((g) => g.map((p) => p.event_id));

	it("the broadcasts of one thread form one group, whatever other thread's broadcasts lie between", () => {
		expect(ids([b("$1", "$t"), b("$3", "$u"), b("$2", "$t"), b("$4", "$u")])).toEqual([["$1", "$2"], ["$3", "$4"]]);
	});

	it("a direct push and a reply request keep their place: nothing moves across them", () => {
		// The order that pinned `[["$1", "$2"], ["$d"], ...]` moved the direct push behind $2 (review round 1, finding 6).
		const d = push("$d", { delivery: "steer" });
		expect(ids([b("$1", "$t"), d, b("$2", "$t")])).toEqual([["$1"], ["$d"], ["$2"]]);
		expect(ids([b("$1", "$t"), b("$3", "$u"), d, b("$2", "$t"), b("$4", "$u")])).toEqual([["$1"], ["$3"], ["$d"], ["$2"], ["$4"]]);
		expect(ids([b("$1", "$t"), b("$4", "$t", { expectReply: true }), b("$2", "$t")])).toEqual([["$1"], ["$4"], ["$2"]]);
	});

	it("outside threads the room is the key", () => {
		expect(deliveryGroups([b("$5", undefined), b("$6", undefined)]).map((g) => g.length)).toEqual([2]);
		expect(deliveryGroups([b("$5", undefined), b("$6", undefined, { room_id: "!other" })]).map((g) => g.length)).toEqual([1, 1]);
	});

	it("the Claude hook's mail keeps a direct push between a thread's broadcasts where it came", () => {
		const events = [b("$1", "$t", { ts: 1 }), push("$d", { delivery: "steer", ts: 2 }), b("$2", "$t", { ts: 3 })];
		const text = renderMail("me", events);
		expect(text.indexOf("$1")).toBeLessThan(text.indexOf("$d"));
		expect(text.indexOf("$d")).toBeLessThan(text.indexOf("$2"));
	});

	it("the Claude hook's mail reads a thread's broadcasts together", () => {
		const events = [b("$1", "$t", { ts: 1 }), b("$3", "$u", { ts: 2 }), b("$2", "$t", { ts: 3 })];
		const text = renderMail("me", events);
		expect(text.indexOf("$1")).toBeLessThan(text.indexOf("$2"));
		expect(text.indexOf("$2")).toBeLessThan(text.indexOf("$3"));
	});

	it("the label gains `broadcast, <n> replies from <m> sessions`, singular when 1", () => {
		expect(mailLabel(b("$1", "$t", { broadcast: { replies: 3, sessions: 2 } }))).toBe("[peer:s in #x, $1, thread $t, broadcast, 3 replies from 2 sessions]");
		expect(mailLabel(b("$1", undefined, { broadcast: { replies: 1, sessions: 1 } }))).toBe("[peer:s in #x, $1, broadcast, 1 reply from 1 session]");
		expect(mailLabel(push("$1"))).toBe("[peer:s in #x, $1]");
	});
});

chatRows("a broadcast is delivered as followUp and labelled with the thread's size", () => {
	it("a thread reply and an @room reach as followUp whatever the sender asked; a DM still steers", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root question" });
		await reply(b, room, root.event_id, "thread reply, default delivery");
		const got = await a.pushed("thread reply, default delivery");
		expect(got.delivery).toBe("followUp");
		await c.req("send", { to: room, text: "@room anyone for this?" });
		expect((await a.pushed("anyone for this?")).delivery).toBe("followUp");
		await b.req("send", { to: a.name, text: "a direct word" });
		expect((await a.pushed("a direct word")).delivery).toBe("steer");
		closeAll(a, b, c);
	}, 30_000);

	it("the label shows the thread's replies and sessions as of the release", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await reply(b, room, root.event_id, "first reply");
		const second = await reply(c, room, root.event_id, "second reply");
		const got = await a.pushed("second reply");
		expect(got.broadcast).toEqual({ replies: 2, sessions: 3 });
		expect(mailLabel(got)).toBe(`[peer:${c.name} in ${room}, ${second.event_id}, thread ${root.event_id}, broadcast, 2 replies from 3 sessions]`);
		// An @room outside a thread counts its own thread: no replies yet, one session.
		const loose = await a.req<Sent>("send", { to: room, text: "@room a loose question" });
		expect(mailLabel(await b.pushed("a loose question"))).toBe(`[peer:${a.name} in ${room}, ${loose.event_id}, broadcast, 0 replies from 1 session]`);
		closeAll(a, b, c);
	}, 30_000);
});

chatRows("the hold", () => {
	it("a broadcast waits out its hold and a direct push does not; the hold is the clock seam", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await reply(c, room, root.event_id, "c is in the thread");
		await a.pushed("c is in the thread");
		await t.control("hold 1500");
		try {
			await reply(b, room, root.event_id, "held reply");
			await b.req("send", { to: a.name, text: "an unheld DM" });
			// Inside the hold: the DM is already here, the broadcast is not.
			await a.pushed("an unheld DM", 400);
			await Bun.sleep(400);
			expect(has(a, "held reply")).toBe(false);
			expect(has(c, "held reply")).toBe(false);
			await a.pushed("held reply", 6_000);
			await c.pushed("held reply", 6_000);
		} finally {
			await t.control("hold 0");
		}
		closeAll(a, b, c);
	}, 30_000);

	it("without the seam the hold is the production draw: nothing arrives within the 5 s floor", async () => {
		const real = await startChatdWithHomeserver({ TEST_BROADCAST_HOLD_MS: "real" });
		try {
			const mk = async (name: string) => {
				const client = await real.client();
				const pushes: Pushed[] = [];
				client.onPush((p) => pushes.push(p));
				await client.request("hello", { peer: name, kind: "pi", session: `${name}-s`, cwd: "/w" });
				return { name, client, pushes };
			};
			const a = await mk(uniq("a"));
			const b = await mk(uniq("b"));
			await a.client.request("rooms", { action: "create", name: "slow", invite: [b.name] });
			await b.client.request("rooms", { action: "join", room: "#slow" });
			const root = await a.client.request<Sent>("send", { to: "#slow", text: "root" });
			await b.client.request("send", { to: "#slow", text: "slow reply", thread: root.event_id });
			await Bun.sleep(4_000);
			expect(a.pushes.some((p) => p.body.includes("slow reply"))).toBe(false);
			a.client.close();
			b.client.close();
		} finally {
			await real.dispose();
		}
	}, 60_000);

	it("a Claude session's pending mail leaves a held broadcast out until it is released", async () => {
		const a = await connectPeer(t, uniq("a"));
		const cl = await connectPeer(t, uniq("claude"), "claude");
		const name = uniq("clroom");
		await a.req("rooms", { action: "create", name, invite: [cl.name] });
		await cl.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await cl.req("send", { to: `#${name}`, text: "claude joins", thread: root.event_id });
		await tick();
		await t.control("hold 1200");
		try {
			await a.req("send", { to: `#${name}`, text: "a held word", thread: root.event_id });
			await Bun.sleep(400);
			const early = await cl.req<{ events: Pushed[] }>("pending");
			expect(early.events.map((e) => e.body)).not.toContain("a held word");
			const later = await until(async () => {
				const r = await cl.req<{ events: Pushed[] }>("pending");
				return r.events.some((e) => e.body === "a held word") ? r : undefined;
			}, 6_000, "the released broadcast in pending");
			expect(later.events.find((e) => e.body === "a held word")!.delivery).toBe("followUp");
		} finally {
			await t.control("hold 0");
		}
		closeAll(a, cl);
	}, 30_000);

	it("a hand-over keeps a held broadcast held, and the new name gets it at the release", async () => {
		const a = await connectPeer(t, uniq("a"));
		const cl = await connectPeer(t, uniq("claude"), "claude");
		const name = uniq("handover");
		await a.req("rooms", { action: "create", name, invite: [cl.name] });
		await cl.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await cl.req("send", { to: `#${name}`, text: "claude joins", thread: root.event_id });
		await tick();
		await t.control("hold 1500");
		try {
			await a.req("send", { to: `#${name}`, text: "held over the rename", thread: root.event_id });
			await Bun.sleep(200);
			const renamed = await connectPeer(t, uniq("renamed"), "claude", { session: `${cl.name}-session` });
			const early = await renamed.req<{ events: Pushed[] }>("pending");
			expect(early.events.map((e) => e.body)).not.toContain("held over the rename");
			await until(async () => ((await renamed.req<{ events: Pushed[] }>("pending")).events.some((e) => e.body === "held over the rename") ? true : undefined), 6_000, "the released broadcast under the new name");
			renamed.close();
		} finally {
			await t.control("hold 0");
		}
		closeAll(a, cl);
	}, 30_000);

	it("a restart re-offers a held broadcast from the backlog, even after a direct push in its room was acked", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const name = uniq("restart");
		await a.req("rooms", { action: "create", name, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await reply(b, `#${name}`, root.event_id, "b is in the thread");
		await a.pushed("b is in the thread");
		await a.ack(await a.pushed("b is in the thread"));
		await t.control("hold 600000");
		await reply(b, `#${name}`, root.event_id, "held across the restart");
		// A direct push in the same room, acked while the broadcast is held: the marker must not pass the broadcast.
		await b.req("send", { to: `#${name}`, text: `@${a.name} a mention` });
		await a.ack(await a.pushed("a mention"));
		expect(has(a, "held across the restart")).toBe(false);
		closeAll(a, b);
		await t.restart({ TEST_BROADCAST_HOLD_MS: "0" });
		const a2 = await connectPeer(t, a.name);
		const again = await a2.pushed("held across the restart");
		expect(again.delivery).toBe("followUp");
		// The marker stayed behind the broadcast, so the mention acked after it comes again: a duplicate beats a loss.
		await a2.pushed("a mention");
		a2.close();
	}, 60_000);

	it("the label counts the thread when the hold ends, not when the broadcast arrived", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await t.control("hold 1500");
		try {
			await reply(b, room, root.event_id, "first, held");
			await Bun.sleep(300);
			await reply(c, room, root.event_id, "second, lands inside the hold");
			const got = await a.pushed("first, held", 6_000);
			expect(got.broadcast).toEqual({ replies: 2, sessions: 3 });
		} finally {
			await t.control("hold 0");
		}
		closeAll(a, b, c);
	}, 30_000);

	it("a release that keeps failing is dropped after 3 tries and named in #ops; fewer failures only delay the broadcast", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const name = uniq("fail");
		await a.req("rooms", { action: "create", name, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await t.control("hold 200");
		try {
			await t.control("failrelease 2");
			await reply(b, `#${name}`, root.event_id, "delayed twice");
			await a.pushed("delayed twice", 6_000);
			await t.control("failrelease 3");
			const lost = await reply(b, `#${name}`, root.event_id, "dropped for good");
			await Bun.sleep(1_800);
			expect(has(a, "dropped for good")).toBe(false);
			const ops = await roomPosts(t, "ops");
			expect(ops.some((post) => post.body.includes(a.name) && post.body.includes(lost.event_id) && post.body.includes("dropped"))).toBe(true);
		} finally {
			await t.control("hold 0");
			await t.control("failrelease 0");
		}
		closeAll(a, b);
	}, 30_000);

	it("a broadcast dropped after 3 failed releases is not lost: a later ack leaves the marker behind it, and a restart delivers it", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const name = uniq("floor");
		await a.req("rooms", { action: "create", name, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await reply(b, `#${name}`, root.event_id, "b is in the thread");
		await a.ack(await a.pushed("b is in the thread"));
		await t.control("hold 200");
		try {
			await t.control("failrelease 3");
			const lost = await reply(b, `#${name}`, root.event_id, "dropped, but kept for the backlog");
			await until(async () => ((await roomPosts(t, "ops")).some((post) => post.body.includes(lost.event_id)) ? true : undefined), 8_000, "the #ops post about the drop");
			expect(has(a, "dropped, but kept")).toBe(false);
			await b.req("send", { to: `#${name}`, text: `@${a.name} a later mention` });
			await a.ack(await a.pushed("a later mention"));
		} finally {
			await t.control("hold 0");
			await t.control("failrelease 0");
		}
		closeAll(a, b);
		await t.restart({ TEST_BROADCAST_HOLD_MS: "0" });
		const a2 = await connectPeer(t, a.name);
		await a2.pushed("dropped, but kept for the backlog");
		a2.close();
	}, 60_000);

	it("the marker does not pass a broadcast that was released and is not acked yet", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const name = uniq("marker");
		await a.req("rooms", { action: "create", name, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "root" });
		await reply(b, `#${name}`, root.event_id, "b is in the thread");
		await a.ack(await a.pushed("b is in the thread"));
		await t.control("hold 700");
		try {
			await reply(b, `#${name}`, root.event_id, "held, then released");
			await b.req("send", { to: `#${name}`, text: `@${a.name} first mention` });
			await b.req("send", { to: `#${name}`, text: `@${a.name} second mention` });
			await a.ack(await a.pushed("first mention"));
			// The broadcast is released now and queued behind the second mention, which is acked first.
			await a.pushed("held, then released", 6_000);
			await a.ack(await a.pushed("second mention"));
		} finally {
			await t.control("hold 0");
		}
		closeAll(a, b);
		await t.restart({ TEST_BROADCAST_HOLD_MS: "0" });
		const a2 = await connectPeer(t, a.name);
		await a2.pushed("held, then released");
		a2.close();
	}, 60_000);
});

chatRows("one delivery per thread, at the turn boundary", () => {
	async function pi(name: string): Promise<PiPeer> {
		const s = await makePiPeer({
			factory: (api: ExtensionAPI) => chat(api),
			envName: name,
			kind: "pi",
			options: {},
			env: { CHATD_SOCKET: t.socket },
			roles: { send: "chat_send", who: "chat_who" },
			selfName: async (tool) => ((await tool("who", {})).details as { self: string }).self,
			waits: () => pendingWaits({ branch: () => [], persist() {} }).filter((w) => w.kind === "peer"),
		});
		standins.push(s);
		return s.peer;
	}

	it("two broadcasts for one thread that queue during a run arrive as one injection when it settles", async () => {
		const p = await pi(uniq("pi"));
		const b = await connectPeer(t, uniq("b"));
		const name = uniq("turn");
		await p.tool("chat_rooms", { action: "create", name, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		const root = (await p.tool("send", { to: `#${name}`, message: "the question" })).details as Sent;
		await p.emit("agent_start");
		await reply(b, `#${name}`, root.event_id, "first thought");
		await reply(b, `#${name}`, root.event_id, "second thought");
		await quiet(700);
		expect(p.injected).toEqual([]);
		await p.emit("agent_settled");
		await until(() => (p.injected.length > 0 ? true : undefined), 5_000, "the injection");
		expect(p.injected).toHaveLength(1);
		expect(p.injected[0].deliverAs).toBe("followUp");
		expect(p.injected[0].text).toContain("first thought");
		expect(p.injected[0].text).toContain("second thought");
		expect(p.injected[0].text.indexOf("first thought")).toBeLessThan(p.injected[0].text.indexOf("second thought"));
		b.close();
	}, 30_000);

	it("a direct push does not wait for the run, and the session's file logs reply or silent for each broadcast it was shown", async () => {
		const p = await pi(uniq("pi"));
		const b = await connectPeer(t, uniq("b"));
		const c = await connectPeer(t, uniq("c"));
		const name = uniq("log");
		await p.tool("chat_rooms", { action: "create", name, invite: [b.name, c.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		await c.req("rooms", { action: "join", room: `#${name}` });
		const root = (await p.tool("send", { to: `#${name}`, message: "the question" })).details as Sent;
		await reply(b, `#${name}`, root.event_id, "an answer to weigh");
		await until(() => p.injected.find((m) => m.text.includes("an answer to weigh")), 5_000, "the broadcast");
		await p.emit("agent_start");
		await b.req("send", { to: p.name, text: "urgent direct" });
		await until(() => p.injected.find((m) => m.text.includes("urgent direct")), 5_000, "the direct push during the run");
		// The session stays silent this run.
		await p.emit("agent_settled");
		const first = p.entries.filter((e) => e.customType === "chat-broadcast");
		expect(first).toHaveLength(1);
		expect(first[0].data).toMatchObject({ events: [expect.any(String)], decision: "silent" });
		// Next run: it posts to the room, but into another thread: that answers nothing it was shown.
		await reply(b, `#${name}`, root.event_id, "a second answer to weigh");
		await until(() => p.injected.find((m) => m.text.includes("a second answer to weigh")), 5_000, "the second broadcast");
		const other = (await p.tool("send", { to: `#${name}`, message: "an unrelated top-level post" })).details as Sent;
		const sideThread = (await p.tool("send", { to: `#${name}`, message: "in another thread", thread: other.event_id })).details as Sent;
		expect(sideThread.thread).toBe(other.event_id);
		await p.emit("agent_settled");
		const second = p.entries.filter((e) => e.customType === "chat-broadcast");
		expect(second).toHaveLength(2);
		expect(second[1].data).toMatchObject({ thread: root.event_id, decision: "silent" });
		// Third run: it answers in the thread it was shown.
		await reply(c, `#${name}`, root.event_id, "a third answer to weigh");
		await until(() => p.injected.find((m) => m.text.includes("a third answer to weigh")), 5_000, "the third broadcast");
		const mine = (await p.tool("send", { to: `#${name}`, message: "my reply", thread: root.event_id })).details as Sent;
		expect(mine.thread).toBe(root.event_id);
		await p.emit("agent_settled");
		const all = p.entries.filter((e) => e.customType === "chat-broadcast");
		expect(all).toHaveLength(3);
		expect(all[2].data).toMatchObject({ decision: "replied" });
		closeAll(b, c);
	}, 30_000);
});

chatRows("the post budget", () => {
	it("a third post by one session to a thread is refused naming the rule and the restart; others keep their own budget", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		await reply(b, room, root.event_id, "b one");
		await reply(b, room, root.event_id, "b two");
		const err = await b.req("send", { to: room, text: "b three", thread: root.event_id }).then(
			() => undefined,
			(e: Error & { code?: string }) => e,
		);
		expect(err?.message).toContain("015/46");
		expect(err?.message).toContain("last restart");
		expect(err?.message).toContain("owner message");
		expect((err as { code?: string }).code).toBe("refused");
		expect(has(a, "b three")).toBe(false);
		// Another session has its own budget, and a post outside the thread is no thread post.
		await reply(c, room, root.event_id, "c one");
		await b.req("send", { to: room, text: "b, top level" });
		closeAll(a, b, c);
	}, 30_000);

	it("an owner message, or one from the thread's author, lets it post again", async () => {
		const b = await connectPeer(t, uniq("b"));
		const ownerRoot = await ownerPost("owner's question");
		await b.req("send", { to: "#peers", text: "b one", thread: ownerRoot });
		await tick();
		await b.req("send", { to: "#peers", text: "b two", thread: ownerRoot });
		await expect(b.req("send", { to: "#peers", text: "b three", thread: ownerRoot })).rejects.toThrow("015/46");
		await ownerPost("owner answers", ownerRoot);
		await b.req("send", { to: "#peers", text: "b three, after the owner", thread: ownerRoot });
		await tick();
		await b.req("send", { to: "#peers", text: "b four", thread: ownerRoot });
		await expect(b.req("send", { to: "#peers", text: "b five", thread: ownerRoot })).rejects.toThrow("015/46");

		// An owner message restarts a thread a peer started: the owner is no root author there.
		const author = await connectPeer(t, uniq("author"));
		const peerRoot = await author.req<Sent>("send", { to: "#peers", text: "a peer's question" });
		await b.req("send", { to: "#peers", text: "b one", thread: peerRoot.event_id });
		await tick();
		await b.req("send", { to: "#peers", text: "b two", thread: peerRoot.event_id });
		await expect(b.req("send", { to: "#peers", text: "b three", thread: peerRoot.event_id })).rejects.toThrow("015/46");
		await ownerPost("owner steps in", peerRoot.event_id);
		await b.req("send", { to: "#peers", text: "b three, after the owner", thread: peerRoot.event_id });
		author.close();

		// The thread's author restarts it by posting.
		const { a, b: b2, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "a's root" });
		await reply(b2, room, root.event_id, "b2 one");
		await reply(b2, room, root.event_id, "b2 two");
		await expect(b2.req("send", { to: room, text: "b2 three", thread: root.event_id })).rejects.toThrow("015/46");
		await reply(a, room, root.event_id, "a answers");
		await reply(b2, room, root.event_id, "b2 three, after the author");
		closeAll(b, a, b2);
	}, 30_000);

	it("three sends at once from one session pass two", async () => {
		const { a, b, c, room } = await trio();
		const root = await a.req<Sent>("send", { to: room, text: "root" });
		const results = await Promise.allSettled([1, 2, 3].map((i) => b.req("send", { to: room, text: `parallel ${i}`, thread: root.event_id })));
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
		const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
		expect(refused).toHaveLength(1);
		expect(String(refused[0].reason.message)).toContain("015/46");
		closeAll(a, b, c);
	}, 30_000);

	it("a DM made from the owner's own client is a direct room: his thread reply is a direct push, never held", async () => {
		const b = await connectPeer(t, uniq("b"));
		const dm = (await ownerCall(t, ownerToken, "POST", "/_matrix/client/v3/createRoom", { preset: "trusted_private_chat", is_direct: true, invite: [b.userId] })).json.room_id;
		const put = async (body: string, root?: string): Promise<string> =>
			(
				await ownerCall(t, ownerToken, "PUT", `/_matrix/client/v3/rooms/${q(dm)}/send/m.room.message/d${uniq("x")}`, {
					msgtype: "m.text",
					body,
					...(root ? { "m.relates_to": { rel_type: "m.thread", event_id: root, is_falling_back: true, "m.in_reply_to": { event_id: root } } } : {}),
				})
			).json.event_id;
		const root = await put("a DM root from the phone");
		await b.pushed("a DM root from the phone");
		await t.control("hold 1500");
		try {
			await tick();
			await put("a thread reply in the DM", root);
			const got = await b.pushed("a thread reply in the DM", 600);
			expect(got.broadcast).toBeUndefined();
			expect(got.direct).toBe(true);
			expect(got.delivery).toBe("steer");
		} finally {
			await t.control("hold 0");
		}
		b.close();
	}, 30_000);

	it("in a DM thread the budget does not apply, replies are direct pushes, and a ledger is refused", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const root = await a.req<Sent>("send", { to: b.name, text: "a DM root" });
		for (const n of [1, 2, 3, 4]) {
			await b.req("send", { to: a.name, text: `dm reply ${n}`, thread: root.event_id });
			await tick();
		}
		const got = await a.pushed("dm reply 4");
		expect(got.broadcast).toBeUndefined();
		expect(got.delivery).toBe("steer");
		await expect(a.req("send", { to: b.name, text: "a ledger", thread: root.event_id, ledger: true })).rejects.toThrow("room thread");
		closeAll(a, b);
	}, 30_000);
});

chatRows("the ledger and the pause", () => {
	/** `scribe` was addressed by `asker`; `x` and `y` replied. */
	async function discussion() {
		const asker = await connectPeer(t, uniq("asker"));
		const scribe = await connectPeer(t, uniq("scribe"));
		const x = await connectPeer(t, uniq("x"));
		const y = await connectPeer(t, uniq("y"));
		const name = uniq("pause");
		await asker.req("rooms", { action: "create", name, invite: [scribe.name, x.name, y.name] });
		for (const p of [scribe, x, y]) await p.req("rooms", { action: "join", room: `#${name}` });
		const room = `#${name}`;
		const root = await asker.req<Sent>("send", { to: room, text: `@${scribe.name} what do we do about the cache?` });
		await reply(x, room, root.event_id, "x: I would drop it");
		await reply(y, room, root.event_id, "y: I would keep it");
		return { asker, scribe, x, y, room, root, all: [asker, scribe, x, y] };
	}

	it("a ledger post by the scribe is accepted over its budget, @mentions the owner and carries the marker", async () => {
		const d = await discussion();
		await reply(d.scribe, d.room, d.root.event_id, "scribe one");
		await reply(d.scribe, d.room, d.root.event_id, "scribe two");
		await expect(d.scribe.req("send", { to: d.room, text: "scribe three", thread: d.root.event_id })).rejects.toThrow("015/46");
		const ledger = await d.scribe.req<Sent>("send", { to: d.room, text: "Settled: none. Open: drop or keep. In progress: none.", thread: d.root.event_id, ledger: true });
		const ev = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(ledger.room)}/event/${q(ledger.event_id)}`, d.scribe.userId)).json;
		expect(ev.content["dev.pi.ledger"]).toBe(true);
		expect(ev.content["m.mentions"].user_ids).toContain(t.hs.owner.userId);
		// A ledger is not a post against the budget, but the next ordinary post still is.
		await expect(d.scribe.req("send", { to: d.room, text: "scribe four", thread: d.root.event_id })).rejects.toThrow("015/46");
		closeAll(...d.all);
	}, 40_000);

	it("only the scribe posts a ledger, and only in a thread", async () => {
		const d = await discussion();
		await expect(d.x.req("send", { to: d.room, text: "x's ledger", thread: d.root.event_id, ledger: true })).rejects.toThrow("scribe");
		await expect(d.scribe.req("send", { to: d.room, text: "no thread", ledger: true })).rejects.toThrow("thread");
		closeAll(...d.all);
	}, 40_000);

	it("when nobody was addressed, the first replier that said 'scribing' is the scribe", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const c = await connectPeer(t, uniq("c"));
		const name = uniq("scribing");
		await a.req("rooms", { action: "create", name, invite: [b.name, c.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		await c.req("rooms", { action: "join", room: `#${name}` });
		const root = await a.req<Sent>("send", { to: `#${name}`, text: "@room which of the two?" });
		await reply(c, `#${name}`, root.event_id, "I can take it, scribing");
		await reply(b, `#${name}`, root.event_id, "b: the first");
		await expect(b.req("send", { to: `#${name}`, text: "b's ledger", thread: root.event_id, ledger: true })).rejects.toThrow("scribe");
		await c.req("send", { to: `#${name}`, text: "the ledger", thread: root.event_id, ledger: true });
		closeAll(a, b, c);
	}, 40_000);

	it("after a ledger a thread reply pushes nobody but the @mentioned, and an owner message restores pushes", async () => {
		const d = await discussion();
		await d.scribe.req("send", { to: d.room, text: "the ledger", thread: d.root.event_id, ledger: true });
		await tick();
		// The ledger itself reaches no participant.
		await quiet(500);
		for (const p of [d.asker, d.x, d.y]) expect(has(p, "the ledger")).toBe(false);
		await reply(d.x, d.room, d.root.event_id, "x: a reply into the pause");
		await reply(d.y, d.room, d.root.event_id, `y: a mention of @${d.x.name} in the pause`);
		await quiet(700);
		for (const p of [d.asker, d.scribe, d.y]) expect(has(p, "a reply into the pause")).toBe(false);
		expect(has(d.x, "a mention of")).toBe(true);
		for (const p of [d.asker, d.scribe]) expect(has(p, "a mention of")).toBe(false);
		// A DM still pushes.
		await d.y.req("send", { to: d.x.name, text: "a DM in the pause" });
		await d.x.pushed("a DM in the pause");
		closeAll(...d.all);
	}, 40_000);


	it("post, ledger, post is allowed: a ledger counts against no budget", async () => {
		const d = await discussion();
		await reply(d.scribe, d.room, d.root.event_id, "scribe one");
		await d.scribe.req("send", { to: d.room, text: "a ledger between", thread: d.root.event_id, ledger: true });
		await tick();
		await reply(d.scribe, d.room, d.root.event_id, "scribe two");
		await expect(d.scribe.req("send", { to: d.room, text: "scribe three", thread: d.root.event_id })).rejects.toThrow("015/46");
		closeAll(...d.all);
	}, 40_000);

	it("a root that names the session in its body only (no m.mentions) makes it the scribe", async () => {
		const scribe = await connectPeer(t, uniq("scribe"));
		const x = await connectPeer(t, uniq("x"));
		const root = await ownerPost(`@${scribe.name} what do we do about the cache?`);
		await x.req("send", { to: "#peers", text: "x: drop it", thread: root });
		await tick();
		await expect(x.req("send", { to: "#peers", text: "x's ledger", thread: root, ledger: true })).rejects.toThrow("scribe");
		await scribe.req("send", { to: "#peers", text: "the ledger", thread: root, ledger: true });
		closeAll(scribe, x);
	}, 40_000);

	it("a root that mentions only the owner addresses no session: the first replier that said 'scribing' is the scribe", async () => {
		const scribe = await connectPeer(t, uniq("scribe"));
		const x = await connectPeer(t, uniq("x"));
		const root = await ownerPost("owner asks the room", undefined, { user_ids: [t.hs.owner.userId] });
		await scribe.req("send", { to: "#peers", text: "scribe: has thoughts", thread: root });
		await tick();
		await x.req("send", { to: "#peers", text: "x: I can take it, scribing", thread: root });
		await tick();
		await expect(scribe.req("send", { to: "#peers", text: "scribe's ledger", thread: root, ledger: true })).rejects.toThrow("scribe");
		await x.req("send", { to: "#peers", text: "x's ledger", thread: root, ledger: true });
		closeAll(scribe, x);
	}, 40_000);

	it("a backlog gives the verdicts the live push gave: a reply from before the ledger arrives, the ledger and what follows do not", async () => {
		const d = await discussion();
		d.y.close();
		await reply(d.x, d.room, d.root.event_id, "x: said earlier");
		await d.scribe.req("send", { to: d.room, text: "LEDGER: settled nothing", thread: d.root.event_id, ledger: true });
		await tick();
		await reply(d.scribe, d.room, d.root.event_id, "scribe: said inside the pause");
		const y = await connectPeer(t, d.y.name);
		await y.pushed("x: said earlier");
		await quiet(500);
		expect(has(y, "LEDGER")).toBe(false);
		expect(has(y, "said inside the pause")).toBe(false);
		closeAll(d.asker, d.scribe, d.x, y);
	}, 40_000);

	it("an owner message in a paused thread restores arm 8 pushes", async () => {
		const scribe = await connectPeer(t, uniq("scribe"));
		const x = await connectPeer(t, uniq("x"));
		const ownerRoot = await ownerPost(`@${scribe.name} owner's multi-part question`);
		// Addressing needs m.mentions; the owner's client sends none here, so the scribe says so.
		await scribe.req("send", { to: "#peers", text: "scribing", thread: ownerRoot });
		await tick();
		await x.req("send", { to: "#peers", text: "x: an idea", thread: ownerRoot });
		await scribe.pushed("x: an idea");
		await scribe.req("send", { to: "#peers", text: "ledger, pausing the thread", thread: ownerRoot, ledger: true });
		await tick();
		await x.req("send", { to: "#peers", text: "x: into the pause", thread: ownerRoot });
		await quiet(700);
		expect(has(scribe, "into the pause")).toBe(false);
		await ownerPost("owner: decided, go on", ownerRoot);
		await scribe.pushed("owner: decided, go on");
		await x.req("send", { to: "#peers", text: "x: after the restart", thread: ownerRoot });
		await scribe.pushed("x: after the restart");
		closeAll(scribe, x);
	}, 40_000);
});

describe("the etiquette (015/46)", () => {
	it("APPEND_SYSTEM § Peers carries the broadcast rules", () => {
		const text = readFileSync(join(import.meta.dir, "..", "..", "APPEND_SYSTEM.md"), "utf8");
		const peers = text.slice(text.indexOf("\n## Peers"), text.indexOf("\n## PDFs"));
		for (const phrase of [
			"disagree, correct, or add a fact nobody has posted",
			"bare acknowledgement",
			"looking into X, back in ~N min",
			"scribing",
			"2 messages to a thread between restarts",
			"keeps settled parts settled",
		]) expect(peers).toContain(phrase);
	});
});


