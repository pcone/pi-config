/**
 * WO-chat-discussion-chain: an `@room` wakes its recipients one at a time
 * (docs/design/chat.md § Group discussion, § Turn end). The test chatd's
 * chain waits 0 ms unless a row sets `chainwait`, so the other suites see an
 * `@room` reach everyone at once.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CHAIN_QUORUM, CHAIN_WAIT_MS, type ChainHost, type Link, WakeChains } from "../../apps/chatd/chain.ts";
import type { MatrixEvent } from "../../apps/chatd/matrix.ts";
import type { Pushed } from "../../apps/chatd/protocol.ts";
import type { Queued, Registration } from "../../apps/chatd/types.ts";
import chat from "../../extensions/chat/index.ts";
import { pendingWaits } from "../../extensions/lib/waits.ts";
import { type PiPeer, until } from "../chat-behaviour/bus.ts";
import { makePiPeer, type PiStandin } from "../chat-behaviour/adapters/pi-standin.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { type SocketPeer, connectPeer, quiet, uniq } from "./harness.ts";

const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

let t: TestChatd;
const standins: PiStandin[] = [];
beforeAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	t = await startChatdWithHomeserver();
}, 60_000);
afterAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	for (const s of standins) await s.shutdown();
	await t.dispose();
});

interface Sent {
	event_id: string;
	room: string;
	thread?: string;
}

/** An asker and `n` recipients in a room of their own. */
async function room(n: number, kind: "pi" | "claude" = "pi"): Promise<{ a: SocketPeer; rs: SocketPeer[]; room: string }> {
	const a = await connectPeer(t, uniq("ask"));
	const rs: SocketPeer[] = [];
	for (let i = 0; i < n; i++) rs.push(await connectPeer(t, uniq(`r${i}`), kind));
	const name = uniq("chain");
	await a.req("rooms", { action: "create", name, invite: rs.map((r) => r.name) });
	for (const r of rs) await r.req("rooms", { action: "join", room: `#${name}` });
	return { a, rs, room: `#${name}` };
}

/** A Claude peer's visible mail. */
const pendingOf = async (p: SocketPeer) => (await p.req<{ events: Pushed[] }>("pending")).events;
const hasPi = (p: SocketPeer, needle: string) => p.pushes.some((x) => x.body.includes(needle));
const hasClaude = async (p: SocketPeer, needle: string) => (await pendingOf(p)).some((x) => x.body.includes(needle));

/** Claude peers seen holding a push, by needle: an acked push leaves `pending`, and a woken session stays woken. */
const seen = new Map<string, Set<SocketPeer>>();

/** The recipients that have been released the push. */
async function woken(rs: SocketPeer[], needle: string, kind: "pi" | "claude" = "pi"): Promise<SocketPeer[]> {
	const held = seen.get(needle) ?? new Set<SocketPeer>();
	seen.set(needle, held);
	for (const r of rs) if (kind === "pi" ? hasPi(r, needle) : await hasClaude(r, needle)) held.add(r);
	return rs.filter((r) => held.has(r));
}

/** Wait until `count` recipients hold the push, then check no more arrive within a quiet spell. */
async function exactly(rs: SocketPeer[], needle: string, count: number, kind: "pi" | "claude" = "pi"): Promise<SocketPeer[]> {
	await until(async () => ((await woken(rs, needle, kind)).length >= count ? true : undefined), 8_000, `${count} woken by "${needle}"`);
	await quiet(500);
	const now = await woken(rs, needle, kind);
	expect(now).toHaveLength(count);
	return now;
}

/** Ack a pi peer's pushes up to the one holding `needle`, in delivery order (the room's invite notice comes first). */
async function ackThrough(p: SocketPeer, needle: string): Promise<void> {
	const target = await p.pushed(needle);
	await p.ack(...p.pushes.slice(0, p.pushes.indexOf(target) + 1));
}

/** A pi recipient handles the push: it acks, posts in the thread or stays silent, and reports its turn end. */
async function turn(p: SocketPeer, needle: string, root: string, room: string, answer: boolean): Promise<void> {
	await ackThrough(p, needle);
	if (answer) await p.req("send", { to: room, text: `${p.name} answers`, thread: root });
	await p.req("turn_end");
}

const closeAll = (...peers: SocketPeer[]) => {
	for (const p of peers) p.close();
};

async function withWait<T>(ms: number, fn: () => Promise<T>): Promise<T> {
	await t.control(`chainwait ${ms}`);
	try {
		return await fn();
	} finally {
		await t.control("chainwait 0");
	}
}

chatRows("the wake chain", () => {
	it("an @room releases one recipient; the next only after the first one's turn-end report, and only once the broadcast was shown", async () => {
		const { a, rs, room: r } = await room(3);
		await withWait(60_000, async () => {
			await a.req<Sent>("send", { to: r, text: "@room one at a time?" });
			const [first] = await exactly(rs, "one at a time?", 1);
			// A turn that ended before the broadcast was acked did not show it.
			await first.req("turn_end");
			await exactly(rs, "one at a time?", 1);
			// Acked, the turn is still under way.
			await ackThrough(first, "one at a time?");
			await exactly(rs, "one at a time?", 1);
			await first.req("turn_end");
			const two = await exactly(rs, "one at a time?", 2);
			expect(two).toContain(first);
		});
		closeAll(a, ...rs);
	}, 40_000);

	it(`the chain stops after ${CHAIN_QUORUM} replying sessions; an unreleased recipient gets no push for that root, and read still shows it`, async () => {
		const { a, rs, room: r } = await room(CHAIN_QUORUM + 1);
		await withWait(60_000, async () => {
			const root = await a.req<Sent>("send", { to: r, text: "@room who answers?" });
			const done: SocketPeer[] = [];
			for (let i = 1; i <= CHAIN_QUORUM; i++) {
				const now = await exactly(rs, "who answers?", i);
				const next = now.find((p) => !done.includes(p))!;
				await turn(next, "who answers?", root.event_id, r, true);
				done.push(next);
			}
			await exactly(rs, "who answers?", CHAIN_QUORUM);
			const left = rs.find((p) => !done.includes(p))!;
			const read = await left.req<{ events: { event_id: string }[] }>("read", { room: r });
			expect(read.events.map((e) => e.event_id)).toContain(root.event_id);
		});
		closeAll(a, ...rs);
	}, 60_000);

	it(`a silent recipient advances the chain without counting toward the ${CHAIN_QUORUM}`, async () => {
		const { a, rs, room: r } = await room(CHAIN_QUORUM + 1);
		await withWait(60_000, async () => {
			const root = await a.req<Sent>("send", { to: r, text: "@room quiet ones?" });
			const done: SocketPeer[] = [];
			for (let i = 1; i <= CHAIN_QUORUM + 1; i++) {
				const now = await exactly(rs, "quiet ones?", i);
				const next = now.find((p) => !done.includes(p))!;
				// The first stays silent: three answers still need every recipient.
				await turn(next, "quiet ones?", root.event_id, r, i > 1);
				done.push(next);
			}
		});
		closeAll(a, ...rs);
	}, 60_000);

	it("a recipient with no turn end within the wait is passed over, and still has the broadcast at its turn boundary", async () => {
		const { a, rs, room: r } = await room(2, "claude");
		await withWait(800, async () => {
			await a.req<Sent>("send", { to: r, text: "@room anyone there?" });
			const [first] = await exactly(rs, "anyone there?", 1, "claude");
			await until(async () => ((await woken(rs, "anyone there?", "claude")).length === 2 ? true : undefined), 5_000, "the pass-over");
			// The first did nothing, and its mail is still there for its next prompt or watch.
			expect(await hasClaude(first, "anyone there?")).toBe(true);
		});
		closeAll(a, ...rs);
	}, 40_000);

	it("a thread reply's delivery is unchanged: every participant has it, with no turn end", async () => {
		const { a, rs, room: r } = await room(3);
		await withWait(60_000, async () => {
			const root = await a.req<Sent>("send", { to: r, text: "a plain root" });
			for (const p of rs) await p.req("send", { to: r, text: `${p.name} is in`, thread: root.event_id });
			await a.req("send", { to: r, text: "to every participant", thread: root.event_id });
			await exactly(rs, "to every participant", 3);
		});
		closeAll(a, ...rs);
	}, 40_000);

	it("a Claude session's next watch start or send advances the chain", async () => {
		const { a, rs, room: r } = await room(3, "claude");
		await withWait(60_000, async () => {
			const root = await a.req<Sent>("send", { to: r, text: "@room claude turns" });
			const [first] = await exactly(rs, "claude turns", 1, "claude");
			// Its watch takes the mail and acks it, as the CLI does; the watch's own start ended the turn before.
			const w = await t.client();
			await w.request("hello", { peer: first.name, kind: "claude", claudePid: process.pid, register: false });
			const got = await w.request<{ events: Pushed[] }>("watch");
			await w.request("ack", { event_ids: got.events.map((e) => e.event_id) });
			w.close();
			await exactly(rs, "claude turns", 1, "claude");
			// Its send ends the turn.
			await first.req("send", { to: r, text: "first answers", thread: root.event_id });
			const two = await exactly(rs, "claude turns", 2, "claude");
			const second = two.find((p) => p !== first)!;
			await second.ack(...(await pendingOf(second)));
			// Its next watch start ends the turn.
			const w2 = await t.client();
			await w2.request("hello", { peer: second.name, kind: "claude", claudePid: process.pid, register: false });
			void w2.request("watch").catch(() => {});
			await exactly(rs, "claude turns", 3, "claude");
			w2.close();
		});
		closeAll(a, ...rs);
	}, 40_000);

	it("pi reports its turn end from agent_settled, after the ack of what it was shown", async () => {
		const a = await connectPeer(t, uniq("ask"));
		const b = await connectPeer(t, uniq("b"));
		const s = await makePiPeer({
			factory: (api: ExtensionAPI) => chat(api),
			envName: uniq("pi"),
			kind: "pi",
			options: {},
			env: { CHATD_SOCKET: t.socket },
			roles: { send: "chat_send", who: "chat_who" },
			selfName: async (tool) => ((await tool("who", {})).details as { self: string }).self,
			waits: () => pendingWaits({ branch: () => [], persist() {} }).filter((w) => w.kind === "peer"),
		});
		standins.push(s);
		const p: PiPeer = s.peer;
		const name = uniq("pichain");
		await a.req("rooms", { action: "create", name, invite: [b.name, p.name] });
		await b.req("rooms", { action: "join", room: `#${name}` });
		await p.tool("chat_rooms", { action: "join", room: `#${name}` });
		await t.control("chaindraw 0");
		try {
			await withWait(60_000, async () => {
				// A draw of 0 puts each newcomer first: the pi session, offered last, is released first.
				await a.req("send", { to: `#${name}`, text: "@room pi goes first" });
				await until(() => p.injected.find((m) => m.text.includes("pi goes first")), 8_000, "the pi session's injection");
				await quiet(500);
				expect(hasPi(b, "pi goes first")).toBe(false);
				await p.emit("agent_settled");
				await b.pushed("pi goes first", 8_000);
			});
		} finally {
			await t.control("chaindraw random");
		}
		closeAll(a, b);
	}, 40_000);

	it("turn_end is a pi session's report: a Claude session is refused", async () => {
		const pi = await connectPeer(t, uniq("pi"));
		const cl = await connectPeer(t, uniq("cl"), "claude");
		await expect(cl.req("turn_end")).rejects.toThrow("turn_end is a pi session's report");
		expect(await pi.req("turn_end")).toEqual({});
		closeAll(pi, cl);
	}, 20_000);

	it("a restart starts a fresh chain from the backlog", async () => {
		const { a, rs, room: r } = await room(3);
		await t.control("chainwait 60000");
		await a.req<Sent>("send", { to: r, text: "@room across a restart" });
		const [first] = await exactly(rs, "across a restart", 1);
		await ackThrough(first, "across a restart");
		closeAll(a, ...rs);
		await t.restart();
		await t.control("chainwait 60000");
		try {
			const again = [];
			for (const p of rs.filter((x) => x !== first)) again.push(await connectPeer(t, p.name));
			// The acked one is not offered it again; of the other two, the fresh chain wakes one.
			const [one] = await exactly(again, "across a restart", 1);
			await ackThrough(one, "across a restart");
			await one.req("turn_end");
			await exactly(again, "across a restart", 2);
			closeAll(...again);
		} finally {
			await t.control("chainwait 0");
		}
	}, 60_000);
});

describe("WakeChains with the clock and the draw as seams", () => {
	const event = (id: string): MatrixEvent => ({ event_id: id, room_id: "!r", sender: "@ask:t", type: "m.room.message", origin_server_ts: 1, content: { body: "@room" } });
	const reg = (peer: string) => ({ peer }) as Registration;

	function harness(draws: number[], posters = () => 0) {
		const timers: { ms: number; fn: () => void; cancelled: boolean }[] = [];
		const released: string[] = [];
		const withdrawn: string[] = [];
		const host: ChainHost = {
			live: () => true,
			posters: async () => posters(),
			release: async (l: Link) => {
				released.push(l.reg.peer);
				return true;
			},
			withdraw: (l: Link) => withdrawn.push(l.reg.peer),
			dropUnreleased: () => {
				throw new Error("no release fails here");
			},
			after: (ms, fn) => {
				const timer = { ms, fn, cancelled: false };
				timers.push(timer);
				return () => {
					timer.cancelled = true;
				};
			},
			waitMs: () => CHAIN_WAIT_MS,
			random: () => draws.shift() ?? 0,
			log: () => {},
		};
		return { chains: new WakeChains(host), timers, released, withdrawn };
	}
	const settle = () => Bun.sleep(0);

	it("the order is the draw's: each recipient goes in at a random place among those not released", async () => {
		const h = harness([0, 0, 0]);
		const e = event("$e");
		const qs = ["b", "c", "d"].map((p) => ({ reg: reg(p), q: { event: e, kind: "room", held: { by: "chain" } } as Queued }));
		// Each draw of 0 puts the newcomer first: d, c, b.
		for (const { reg: r, q } of qs) h.chains.add(r, q);
		h.chains.startIdle();
		await settle();
		expect(h.released).toEqual(["d"]);
		h.chains.shown(qs[2].q);
		h.chains.turnEnded(qs[2].reg);
		await settle();
		expect(h.released).toEqual(["d", "c"]);
	});

	it("a released recipient has 2 minutes; then the chain moves on and nothing is taken from it", async () => {
		const h = harness([0.99, 0.99]);
		const e = event("$e");
		const b = { reg: reg("b"), q: { event: e, kind: "room", held: { by: "chain" } } as Queued };
		const c = { reg: reg("c"), q: { event: e, kind: "room", held: { by: "chain" } } as Queued };
		h.chains.add(b.reg, b.q);
		h.chains.add(c.reg, c.q);
		h.chains.startIdle();
		await settle();
		expect(h.released).toEqual(["b"]);
		expect(h.timers.map((x) => x.ms)).toEqual([120_000]);
		h.timers[0].fn();
		await settle();
		expect(h.released).toEqual(["b", "c"]);
		expect(h.withdrawn).toEqual([]);
	});

	it(`at ${CHAIN_QUORUM} posters the recipients still waiting are withdrawn`, async () => {
		let n = 0;
		const h = harness([0.99, 0.99, 0.99], () => n);
		const e = event("$e");
		const links = ["b", "c", "d"].map((p) => ({ reg: reg(p), q: { event: e, kind: "room", held: { by: "chain" } } as Queued }));
		for (const l of links) h.chains.add(l.reg, l.q);
		h.chains.startIdle();
		await settle();
		n = CHAIN_QUORUM;
		h.chains.shown(links[0].q);
		h.chains.turnEnded(links[0].reg);
		await settle();
		expect(h.released).toEqual(["b"]);
		expect(h.withdrawn).toEqual(["c", "d"]);
	});
});
