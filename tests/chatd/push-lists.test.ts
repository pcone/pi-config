/**
 * What the owner's 2026-11-29 ruling adds to the push rule (work-orders/
 * WO-chat-rooms.md, the `requireOnline` bullet): a room's list of seats pushed
 * every message (`#bug-triage` pushes `bug-triage`), a thread reply pushed to
 * its thread's participants, and `requireOnline` for DMs only.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { ReadResult } from "../../apps/chatd/protocol.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { type SocketPeer, asCall, connectPeer, ownedRoom, q, quiet, uniq } from "./harness.ts";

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

/** `#bug-triage` is invite-only: the owner's tooling invites a reporter, which then joins. */
async function joinBugTriage(peer: SocketPeer): Promise<void> {
	const room = await ownedRoom(t, "bug-triage");
	const sys = `@pi-system:${t.hs.serverName}`;
	await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/invite`, sys, { user_id: peer.userId });
	await peer.req("rooms", { action: "join", room: "#bug-triage" });
}

async function offline(observer: SocketPeer, peer: SocketPeer): Promise<void> {
	peer.close();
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
		await joinBugTriage(reporter);
		await offline(reporter, triage);
		const report = `reported while you were away ${uniq("r")}`;
		await reporter.req("send", { to: "#bug-triage", text: report });
		const back = await connectPeer(t, "bug-triage");
		expect((await back.pushed(report)).room).toBe("#bug-triage");
		back.close();
		reporter.close();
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
