/**
 * WO-2026-108: a session handed a push shows as typing in its room until it
 * posts there or its turn ends (015/35, docs/design/chat.md § Typing notices).
 * The homeserver rows read the typing set from a member's sync; the timing rows
 * drive `Typing` with the clock as a seam.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Pushed } from "../../apps/chatd/protocol.ts";
import { TYPING_CAP_MS, TYPING_REFRESH_MS, TYPING_TIMEOUT_MS, Typing } from "../../apps/chatd/typing.ts";
import { until } from "../chat-behaviour/bus.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { type SocketPeer, asCall, connectPeer, q, quiet, uniq } from "./harness.ts";

const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

let t: TestChatd;
beforeAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	t = await startChatdWithHomeserver();
}, 60_000);
afterAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	await t.dispose();
});

interface Sent {
	event_id: string;
	room: string;
}

/** The accounts typing in `room`, as `as` (a member) syncs it. */
async function typingIn(room: string, as: SocketPeer): Promise<string[]> {
	const s = await asCall(t, "GET", "/_matrix/client/v3/sync?timeout=0", as.userId);
	const typing = (s.json.rooms?.join?.[room]?.ephemeral?.events ?? []).find((e: { type: string }) => e.type === "m.typing");
	return typing?.content.user_ids ?? [];
}

const roomIdOf = async (alias: string) => (await asCall(t, "GET", `/_matrix/client/v3/directory/room/${q(`${alias}:${t.hs.serverName}`)}`)).json.room_id as string;

async function pair(kind: "pi" | "claude" = "pi"): Promise<{ a: SocketPeer; b: SocketPeer; alias: string; room: string }> {
	const a = await connectPeer(t, uniq("a"));
	const b = await connectPeer(t, uniq("b"), kind);
	const name = uniq("typing");
	await a.req("rooms", { action: "create", name, invite: [b.name] });
	await b.req("rooms", { action: "join", room: `#${name}` });
	return { a, b, alias: `#${name}`, room: await roomIdOf(`#${name}`) };
}

/** A pi peer takes its pushes into a turn: it acks them all, in delivery order. */
const takeAll = (p: SocketPeer) => p.ack(...p.pushes);

const typingNow = (room: string, observer: SocketPeer, who: SocketPeer) =>
	until(async () => ((await typingIn(room, observer)).includes(who.userId) ? true : undefined), 5_000, `${who.name} typing`);
const typingStopped = (room: string, observer: SocketPeer, who: SocketPeer) =>
	until(async () => (!(await typingIn(room, observer)).includes(who.userId) ? true : undefined), 5_000, `${who.name} no longer typing`);

chatRows("typing notices at the homeserver", () => {
	it("a push sets typing in its room for the recipient's account: a pi session's ack, a Claude prompt hook's mail and watch answer", async () => {
		const { a, b, alias, room } = await pair();
		expect(await typingIn(room, a)).not.toContain(b.userId);
		await a.req("send", { to: alias, text: `@${b.name} over to you` });
		await b.pushed("over to you");
		// On its connection, not yet in a turn (owner 2026-11-30: pi starts when it reads it).
		await quiet(500);
		expect(await typingIn(room, a)).not.toContain(b.userId);
		await takeAll(b);
		await typingNow(room, a, b);

		const c = await pair("claude");
		await c.a.req("send", { to: c.alias, text: `@${c.b.name} your turn` });
		await quiet(500);
		// Queued is not handed: the hook's mail is.
		expect(await typingIn(c.room, c.a)).not.toContain(c.b.userId);
		const mail = await c.b.req<{ events: Pushed[] }>("pending", { prompt: true });
		expect(mail.events.some((e) => e.body.includes("your turn"))).toBe(true);
		await typingNow(c.room, c.a, c.b);

		// A Claude watch's answer.
		const w = await pair("claude");
		const watch = await t.client();
		await watch.request("hello", { peer: w.b.name, kind: "claude", claudePid: process.pid, register: false });
		await w.b.ack(...(await w.b.req<{ events: Pushed[] }>("pending")).events);
		const woke = watch.request<{ events: Pushed[] }>("watch");
		await w.a.req("send", { to: w.alias, text: `@${w.b.name} wake up` });
		expect((await woke).events.some((e) => e.body.includes("wake up"))).toBe(true);
		await typingNow(w.room, w.a, w.b);
		watch.close();
		for (const p of [a, b, c.a, c.b, w.a, w.b]) p.close();
	}, 30_000);

	it("a held broadcast sends nothing until its release", async () => {
		const { a, b, alias, room } = await pair();
		const root = await a.req<Sent>("send", { to: alias, text: "a root" });
		await b.req("send", { to: alias, text: "b is in the thread", thread: root.event_id });
		await t.control("hold 1500");
		try {
			await a.req("send", { to: alias, text: "held for b", thread: root.event_id });
			await quiet(600);
			expect(has(b, "held for b")).toBe(false);
			expect(await typingIn(room, a)).not.toContain(b.userId);
			await b.pushed("held for b", 6_000);
			await takeAll(b);
			await typingNow(room, a, b);
		} finally {
			await t.control("hold 0");
		}
		a.close();
		b.close();
	}, 30_000);

	it("a post by the session in the room sends typing false", async () => {
		const { a, b, alias, room } = await pair();
		await a.req("send", { to: alias, text: `@${b.name} a question` });
		await b.pushed("a question");
		await takeAll(b);
		await typingNow(room, a, b);
		await b.req("send", { to: alias, text: "an answer" });
		await typingStopped(room, a, b);
		a.close();
		b.close();
	}, 30_000);

	it("a turn-end report sends typing false in every room the session is typing in", async () => {
		const one = await pair();
		const b = one.b;
		const other = uniq("typing2");
		await one.a.req("rooms", { action: "create", name: other, invite: [b.name] });
		await b.req("rooms", { action: "join", room: `#${other}` });
		const otherRoom = await roomIdOf(`#${other}`);
		await one.a.req("send", { to: one.alias, text: `@${b.name} in the first room` });
		await one.a.req("send", { to: `#${other}`, text: `@${b.name} in the second room` });
		await b.pushed("in the second room");
		await takeAll(b);
		await typingNow(one.room, one.a, b);
		await typingNow(otherRoom, one.a, b);
		await b.req("turn_end");
		await typingStopped(one.room, one.a, b);
		await typingStopped(otherRoom, one.a, b);
		one.a.close();
		b.close();
	}, 30_000);
});

chatRows("typing notices: invites and a registration's end (owner 2026-11-30)", () => {
	it("an invite starts no typing: the prompt hook hands it, and nothing is sent for its room", async () => {
		const a = await connectPeer(t, uniq("a"));
		const cl = await connectPeer(t, uniq("cl"), "claude");
		const name = uniq("invite");
		await a.req("rooms", { action: "create", name, invite: [cl.name] });
		const room = await roomIdOf(`#${name}`);
		const mail = await until(async () => {
			const r = await cl.req<{ events: Pushed[] }>("pending", { prompt: true });
			return r.events.some((e) => e.what === "invite" && e.room_id === room) ? r : undefined;
		}, 5_000, "the invite in the hook's mail");
		expect(mail.events.length).toBeGreaterThan(0);
		await quiet(500);
		expect(await typingIn(room, a)).not.toContain(cl.userId);
		// A call for the room it is not in would fail, and the failure is logged.
		expect(t.log()).not.toContain(`typing true for ${cl.userId} in ${room}`);
		a.close();
		cl.close();
	}, 20_000);

	it("a closed connection and a bye clear the session's typing", async () => {
		const { a, b, alias, room } = await pair();
		await a.req("send", { to: alias, text: `@${b.name} then you go` });
		await b.pushed("then you go");
		await takeAll(b);
		await typingNow(room, a, b);
		b.close();
		await typingStopped(room, a, b);

		const c = await pair("claude");
		await c.a.req("send", { to: c.alias, text: `@${c.b.name} before you leave` });
		await until(async () => ((await c.b.req<{ events: Pushed[] }>("pending", { prompt: true })).events.some((e) => e.body.includes("before you leave")) ? true : undefined), 5_000, "the hook's mail");
		await typingNow(c.room, c.a, c.b);
		await c.b.req("bye");
		await typingStopped(c.room, c.a, c.b);
		for (const p of [a, c.a, c.b]) p.close();
	}, 30_000);
});

chatRows("typing notices: a turn end that overtakes its ack", () => {
	it("a turn_end sent while the ack before it is still running waits for it: no notice stands after the turn", async () => {
		// Each ack waits 800 ms before it runs: the turn_end arrives inside that wait.
		const slow = await startChatdWithHomeserver({ TEST_ACK_DELAY_MS: "800" });
		try {
			const a = await connectPeer(slow, uniq("a"));
			const b = await connectPeer(slow, uniq("b"));
			const name = uniq("race");
			await a.req("rooms", { action: "create", name, invite: [b.name] });
			await b.req("rooms", { action: "join", room: `#${name}` });
			const room = (await asCall(slow, "GET", `/_matrix/client/v3/directory/room/${q(`#${name}:${slow.hs.serverName}`)}`)).json.room_id as string;
			await a.req("send", { to: `#${name}`, text: `@${b.name} quick one` });
			await b.pushed("quick one");
			const acked = b.ack(...b.pushes);
			await b.req("turn_end");
			await acked;
			await quiet(800);
			const s2 = await asCall(slow, "GET", "/_matrix/client/v3/sync?timeout=0", a.userId);
			const typing = (s2.json.rooms?.join?.[room]?.ephemeral?.events ?? []).find((e: { type: string }) => e.type === "m.typing");
			expect(typing?.content.user_ids ?? []).not.toContain(b.userId);
			a.close();
			b.close();
		} finally {
			await slow.dispose();
		}
	}, 90_000);
});

const has = (p: SocketPeer, needle: string) => p.pushes.some((x) => x.body.includes(needle));

describe("Typing with the clock as a seam", () => {
	function harness() {
		let now = 0;
		const timers: { at: number; fn: () => void; cancelled: boolean }[] = [];
		const puts: { at: number; user: string; room: string; typing: boolean }[] = [];
		const typing = new Typing({
			put: async (user, room, on) => {
				puts.push({ at: now, user, room, typing: on });
			},
			after: (ms, fn) => {
				const timer = { at: now + ms, fn, cancelled: false };
				timers.push(timer);
				return () => {
					timer.cancelled = true;
				};
			},
			log: () => {},
		});
		/** Let the queued writes go out: each waits for the previous answer, which the stub delivers at once. */
		const drain = async () => {
			for (let i = 0; i < 20; i++) await Promise.resolve();
		};
		/** Move the clock to `to`, firing each timer due on the way, in order, with its writes answered between them. */
		const advance = async (to: number) => {
			for (;;) {
				const due = timers.filter((x) => !x.cancelled && x.at <= to).sort((x, y) => x.at - y.at)[0];
				if (!due) break;
				due.cancelled = true;
				now = due.at;
				due.fn();
				await drain();
			}
			now = to;
		};
		return { typing, puts, advance, drain };
	}

	it("asks 30 s at a time, and the notice is re-sent every 25 s, plain, never false then true; a second push restarts nothing", async () => {
		expect(TYPING_TIMEOUT_MS).toBe(30_000);
		expect(TYPING_REFRESH_MS).toBe(25_000);
		const h = harness();
		h.typing.start("@b", "!r");
		await h.advance(10_000);
		h.typing.start("@b", "!r");
		await h.advance(80_000);
		await h.drain();
		expect(h.puts.map((p) => [p.at, p.typing])).toEqual([
			[0, true],
			[25_000, true],
			[50_000, true],
			[75_000, true],
		]);
	});

	it("at 10 minutes the notice is cleared, and no refresh follows", async () => {
		expect(TYPING_CAP_MS).toBe(600_000);
		const h = harness();
		h.typing.start("@b", "!r");
		await h.advance(599_999);
		await h.drain();
		expect(h.puts.at(-1)?.typing).toBe(true);
		await h.advance(700_000);
		await h.drain();
		expect(h.puts.at(-1)).toEqual({ at: 600_000, user: "@b", room: "!r", typing: false });
		expect(h.puts.filter((p) => p.at > 600_000)).toEqual([]);
	});

	it("a turn end's false goes out after the true before it, so a slow true never lands last", async () => {
		// The server applies a typing write when it answers, so two writes in flight at once land in
		// whatever order the network gives: the row holds the first until the second is asked for.
		const applied: boolean[] = [];
		const gates: (() => void)[] = [];
		const typing = new Typing({
			put: (_user, _room, on) =>
				new Promise<void>((release) => {
					gates.push(() => {
						applied.push(on);
						release();
					});
				}),
			after: () => () => {},
			log: () => {},
		});
		typing.start("@b", "!r");
		typing.turnEnded("@b");
		expect(gates).toHaveLength(1);
		gates[0]();
		await Promise.resolve();
		await Promise.resolve();
		expect(gates).toHaveLength(2);
		gates[1]();
		await Promise.resolve();
		await Promise.resolve();
		expect(applied).toEqual([true, false]);
	});

	it("a turn end clears every room of that session and no other session's; a post clears its room only", async () => {
		const h = harness();
		h.typing.start("@b", "!r1");
		h.typing.start("@b", "!r2");
		h.typing.start("@c", "!r1");
		h.typing.posted("@b", "!r2");
		h.typing.turnEnded("@b");
		await h.drain();
		// One room's writes are ordered; two rooms' are not each other's business, so the set is what holds.
		expect(h.puts.filter((p) => !p.typing).map((p) => `${p.user} ${p.room}`).sort()).toEqual(["@b !r1", "@b !r2"]);
		await h.advance(30_000);
		await h.drain();
		expect(h.puts.filter((p) => p.at === 25_000).map((p) => `${p.user} ${p.room}`)).toEqual(["@c !r1"]);
	});
});
