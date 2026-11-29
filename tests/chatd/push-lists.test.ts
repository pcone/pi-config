/**
 * What the owner's 2026-11-29 ruling adds to the push rule (work-orders/
 * WO-chat-rooms.md, the `requireOnline` bullet): a room's list of seats pushed
 * every message (`#bug-triage` pushes `bug-triage`), a thread reply pushed to
 * its thread's participants, `requireOnline` for DMs only, and who posts in
 * a standing room (the last bullet: `posters`).
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ReadResult } from "../../apps/chatd/protocol.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { type SocketPeer, asCall, connectPeer, ownedRoom, q, quiet, roomPosts, uniq } from "./harness.ts";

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

const bodies = (r: ReadResult) => r.events.map((e) => e.body);

/** A room of its own: `maker` creates it and every other peer joins. */
async function roomOf(maker: SocketPeer, ...others: SocketPeer[]): Promise<string> {
	const name = uniq("room");
	await maker.req("rooms", { action: "create", name, invite: others.map((p) => p.name) });
	for (const p of others) await p.req("rooms", { action: "join", room: `#${name}` });
	return `#${name}`;
}

/** An invite-only room is joined by invitation: `@pi-system` invites the peer, which then joins. A send joins a poster by itself, so a row uses this only for a member it needs before any send. */
async function joinBugTriage(peer: SocketPeer): Promise<void> {
	const room = await ownedRoom(t, "bug-triage");
	const sys = `@pi-system:${t.hs.serverName}`;
	await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/invite`, sys, { user_id: peer.userId });
	await peer.req("rooms", { action: "join", room: "#bug-triage" });
}

async function offline(observer: SocketPeer, peer: SocketPeer): Promise<void> {
	peer.close();
	await goneFrom(observer, peer);
}

async function goneFrom(observer: SocketPeer, peer: SocketPeer): Promise<void> {
	const deadline = Date.now() + 10_000;
	while ((await observer.req<{ name: string; online: boolean }[]>("who")).find((p) => p.name === peer.name)?.online) {
		if (Date.now() > deadline) throw new Error(`${peer.name} stayed online`);
		await Bun.sleep(50);
	}
}

chatRows("a room's list of seats pushed every message", () => {
	it("an un-mentioned top-level post in #bug-triage reaches bug-triage, and no other member of the room", async () => {
		const triage = await connectPeer(t, "bug-triage");
		const reporter = await connectPeer(t, uniq("reporter"));
		const bystander = await connectPeer(t, uniq("bystander"));
		await joinBugTriage(reporter);
		await joinBugTriage(bystander);
		const report = `crash in the parser ${uniq("r")}`;
		await reporter.req("send", { to: "#bug-triage", text: report });
		const pushed = await triage.pushed(report);
		expect(pushed.room).toBe("#bug-triage");
		expect(pushed.thread).toBeUndefined();
		await quiet();
		expect(bystander.pushes.some((p) => p.body === report)).toBe(false);
		expect(reporter.pushes.some((p) => p.body === report)).toBe(false);
		triage.close();
		reporter.close();
		bystander.close();
	}, 30_000);

	it("bug-triage gets an un-mentioned report from its backlog after being offline", async () => {
		const triage = await connectPeer(t, "bug-triage");
		const reporter = await connectPeer(t, uniq("reporter"));
		await offline(reporter, triage);
		const report = `reported while you were away ${uniq("r")}`;
		await reporter.req("send", { to: "#bug-triage", text: report });
		const back = await connectPeer(t, "bug-triage");
		expect((await back.pushed(report)).room).toBe("#bug-triage");
		back.close();
		reporter.close();
	}, 30_000);
});

chatRows("who posts in a standing room (posters)", () => {
	it("a non-member posts a report in #bug-triage, joined by the send, and bug-triage gets it", async () => {
		const triage = await connectPeer(t, "bug-triage");
		const reporter = await connectPeer(t, uniq("reporter"));
		const report = `report from outside the room ${uniq("r")}`;
		await reporter.req("send", { to: "#bug-triage", text: report });
		expect((await triage.pushed(report)).sender).toBe(reporter.name);
		const room = await ownedRoom(t, "bug-triage");
		const members = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/joined_members`, reporter.userId);
		expect(Object.keys(members.json.joined)).toContain(reporter.userId);
		triage.close();
		reporter.close();
	}, 30_000);

	it("a session's send to #ops fails naming the room, and posts nothing", async () => {
		const a = await connectPeer(t, uniq("a"));
		const text = `not for ops ${uniq("x")}`;
		const err = await a.req("send", { to: "#ops", text }).catch((e) => e);
		expect(err.message).toContain("#ops is posted by @pi-system only");
		expect(err.code).toBe("refused");
		expect((await roomPosts(t, "ops")).map((p) => p.body)).not.toContain(text);
		a.close();
	}, 30_000);

	it("a banned sender's send fails naming the ban, posts nothing, and lifts nothing", async () => {
		const sys = `@pi-system:${t.hs.serverName}`;
		const a = await connectPeer(t, uniq("a"));
		for (const alias of ["bug-triage", "general"] as const) {
			const room = await ownedRoom(t, alias);
			await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/ban`, sys, { user_id: a.userId });
			const text = `sent while banned ${uniq("x")}`;
			const err = await a.req("send", { to: `#${alias}`, text }).catch((e) => e);
			expect(err.message).toContain(`is banned from #${alias}; only the owner, or whoever banned it, lifts a ban`);
			expect(err.code).toBe("refused");
			expect((await roomPosts(t, alias)).map((p) => p.body)).not.toContain(text);
			const state = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.member/${q(a.userId)}`, sys);
			expect(state.json.membership).toBe("ban");
		}
		a.close();
	}, 30_000);

	it("a member's send to #general still works", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const text = `@${b.name} hello general ${uniq("x")}`;
		const sent = await a.req<{ event_id: string }>("send", { to: "#general", text });
		expect((await b.pushed(text)).event_id).toBe(sent.event_id);
		a.close();
		b.close();
	}, 30_000);
});

chatRows("a thread reply pushes to the thread's participants", () => {
	it("reaches the root's sender and an earlier replier, and not a member who never posted in the thread", async () => {
		const [a, b, c, d] = await Promise.all(["a", "b", "c", "d"].map((n) => connectPeer(t, uniq(n))));
		const room = await roomOf(a, b, c, d);
		const root = await a.req<Sent>("send", { to: room, text: "the root" });
		await b.req<Sent>("send", { to: room, text: "first reply", thread: root.event_id });
		const second = await d.req<Sent>("send", { to: room, text: "second reply", thread: root.event_id });
		const reached = await a.pushed("second reply");
		expect(reached.thread).toBe(root.event_id);
		expect((await b.pushed("second reply")).event_id).toBe(second.event_id);
		// The root's sender was told of the first reply too.
		await a.pushed("first reply");
		await quiet();
		expect(c.pushes.some((p) => p.body.includes("reply"))).toBe(false);
		expect(d.pushes.some((p) => p.body.includes("second reply"))).toBe(false);
		for (const p of [a, b, c, d]) p.close();
	}, 30_000);

	it("a subagent that started the thread is pushed its replies, and one that never posted is not", async () => {
		const sub = await connectPeer(t, uniq("sub"), "subagent");
		const other = await connectPeer(t, uniq("othersub"), "subagent");
		const b = await connectPeer(t, uniq("b"));
		const room = await roomOf(b, sub, other);
		const root = await sub.req<Sent>("send", { to: room, text: "subagent root" });
		await b.req("send", { to: room, text: "answer to the subagent", thread: root.event_id });
		await sub.pushed("answer to the subagent");
		await quiet();
		expect(other.pushes.some((p) => p.body.includes("answer to the subagent"))).toBe(false);
		for (const p of [sub, other, b]) p.close();
	}, 30_000);
});

chatRows("a thread reply reaches a participant who was not connected for it", () => {
	it("catch-up: a participant offline during the reply is pushed it when it connects, and a member who never posted is not", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const c = await connectPeer(t, uniq("c"));
		const room = await roomOf(a, b, c);
		const root = await a.req<Sent>("send", { to: room, text: "catch-up root" });
		await offline(b, a);
		await offline(b, c);
		await b.req("send", { to: room, text: "reply while away", thread: root.event_id });
		const back = await connectPeer(t, a.name);
		const pushed = await back.pushed("reply while away");
		expect(pushed.thread).toBe(root.event_id);
		const bystander = await connectPeer(t, c.name);
		await quiet();
		expect(bystander.pushes.some((p) => p.body === "reply while away")).toBe(false);
		for (const p of [back, bystander, b]) p.close();
	}, 40_000);

	it("sync-buffer replay: a participant mid-sync is pushed a reply that reached it during its backlog hold", async () => {
		const c2 = await startChatdWithHomeserver({ TEST_BACKLOG_HOLD_MS: "1500" });
		try {
			const a = await connectPeer(c2, uniq("a"));
			const b = await connectPeer(c2, uniq("b"));
			const room = await roomOf(a, b);
			const root = await a.req<Sent>("send", { to: room, text: "mid-sync root" });
			await offline(b, a);
			const held = () => c2.log().split("holding the backlog of").length - 1;
			const before = held();
			const reconnect = connectPeer(c2, a.name);
			const deadline = Date.now() + 10_000;
			while (held() <= before) {
				if (Date.now() > deadline) throw new Error("the backlog hold never began");
				await Bun.sleep(25);
			}
			await b.req("send", { to: room, text: "reply during the sync", thread: root.event_id });
			const back = await reconnect;
			expect((await back.pushed("reply during the sync")).thread).toBe(root.event_id);
			back.close();
			b.close();
		} finally {
			await c2.dispose();
		}
	}, 60_000);
});

chatRows("requireOnline is for DMs only", () => {
	it("a room send with it fails naming the flag, and posts nothing", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const room = await roomOf(a, b);
		const text = `@${b.name} must be live ${uniq("x")}`;
		await expect(a.req("send", { to: room, text, requireOnline: true })).rejects.toThrow(`requireOnline applies to a DM to a peer, not to ${room}`);
		expect(bodies(await a.req<ReadResult>("read", { room }))).not.toContain(text);
		a.close();
		b.close();
	}, 30_000);

	it("a send to owner with it fails naming the flag, and posts nothing", async () => {
		const a = await connectPeer(t, uniq("a"));
		await a.req("send", { to: "owner", text: "first word" });
		const text = `status ${uniq("x")}`;
		await expect(a.req("send", { to: "owner", text, requireOnline: true })).rejects.toThrow("requireOnline applies to a DM to a peer, not to owner");
		expect(bodies(await a.req<ReadResult>("read", { room: "owner" }))).toEqual(["first word"]);
		a.close();
	}, 30_000);

	it("a DM to an offline peer still fails with offline, and to an online one sends", async () => {
		const a = await connectPeer(t, uniq("a"));
		const gone = await connectPeer(t, uniq("gone"));
		const here = await connectPeer(t, uniq("here"));
		await offline(a, gone);
		const err = await a.req("send", { to: gone.name, text: "dm", requireOnline: true }).catch((e) => e);
		expect(err.code).toBe("offline");
		expect(await a.req("send", { to: here.name, text: "dm", requireOnline: true })).toMatchObject({ to: here.name, online: true });
		a.close();
		here.close();
	}, 30_000);
});
