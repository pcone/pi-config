/**
 * WO-peers-membership (015/40, 015/41): `#peers` holds every puppet of a
 * session that is not finished, the owner holds an invite whenever he is not
 * a member, and a finished session's account leaves. Each row runs against the
 * local test homeserver; the owner acts through his own login.
 *
 * A row about "the same transaction" crafts the transaction itself and asserts
 * right after its PUT returns, with no polling: the homeserver's own delivery
 * of the same removal may race it, and either path leaves the puppet joined
 * only if chatd undoes the removal.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { childEnv, scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK, ownerLogin } from "../helpers/tuwunel.ts";
import { asCall, connectPeer, ownerCall, q, uniq } from "./harness.ts";

const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;
const DAY_MS = 86_400_000;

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

const sys = (c: TestChatd = t) => `@pi-system:${c.hs.serverName}`;

async function peersRoom(c: TestChatd = t): Promise<string> {
	return (await asCall(c, "GET", `/_matrix/client/v3/directory/room/${q(`#peers:${c.hs.serverName}`)}`)).json.room_id;
}

/** A user's current member event in `#peers`, read as `@pi-system`. */
async function member(user: string, c: TestChatd = t): Promise<{ membership?: string; reason?: string; sender?: string }> {
	const state = await asCall(c, "GET", `/_matrix/client/v3/rooms/${q(await peersRoom(c))}/state`, sys(c));
	const ev = (state.json as { type: string; state_key: string; sender: string; content: { membership: string; reason?: string } }[]).find((e) => e.type === "m.room.member" && e.state_key === user);
	return ev ? { membership: ev.content.membership, reason: ev.content.reason, sender: ev.sender } : {};
}
const membership = async (user: string, c: TestChatd = t) => (await member(user, c)).membership;

async function until(what: string, ok: () => Promise<boolean>, ms = 10_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!(await ok())) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(50);
	}
}

/** The owner joins `#peers` and holds power 100 there, so he can kick and ban. */
async function ownerTakesPeers(): Promise<string> {
	const room = await peersRoom();
	if ((await membership(t.hs.owner.userId)) !== "join") {
		expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/join/${q(room)}`, {})).status).toBe(200);
	}
	const pl = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.power_levels`, sys())).json;
	pl.users = { ...pl.users, [t.hs.owner.userId]: 100 };
	expect((await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.power_levels`, sys(), pl)).status).toBe(200);
	return room;
}

/** PUT a transaction to chatd as the homeserver does; the status is chatd's answer. */
async function transaction(events: object[]): Promise<number> {
	const url = `http://127.0.0.1:${t.hs.appservicePort}/_matrix/app/v1/transactions/${uniq("txn")}?access_token=${t.hs.hsToken}`;
	const r = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) });
	return r.status;
}

async function memberEvent(user: string, membership: string, extra: Record<string, unknown> = {}): Promise<object> {
	return {
		event_id: `$${uniq("synthetic")}`,
		room_id: await peersRoom(),
		sender: t.hs.owner.userId,
		type: "m.room.member",
		state_key: user,
		origin_server_ts: Date.now(),
		content: { membership, ...extra },
	};
}

const joinedRooms = async (user: string) => (await asCall(t, "GET", "/_matrix/client/v3/joined_rooms", user)).json.joined_rooms as string[];
const profile = async (user: string, c: TestChatd = t) => (await asCall(c, "GET", `/_matrix/client/v3/profile/${q(user)}`, sys(c))).json as Record<string, unknown>;
const accountData = async (user: string, type: string) => (await asCall(t, "GET", `/_matrix/client/v3/user/${q(user)}/account_data/${type}`, user)).json;

/** Waits until chatd has seen the peer's connection close: an observer's `who` shows it offline. */
async function offline(name: string, c: TestChatd = t): Promise<void> {
	const watcher = await connectPeer(c, uniq("watcher"));
	try {
		await until(`${name} to show offline`, async () => (await watcher.req<{ name: string; online: boolean }[]>("who")).find((p) => p.name === name)?.online === false);
	} finally {
		watcher.close();
	}
}

/** A long-lived process a session's hello can name; kill it to end the session's process. */
function sleeper() {
	return Bun.spawn(["sleep", "300"], { env: childEnv() });
}

/** A subagent with a DM with the owner and a room of its own, whose process then exits and whose finish has run. */
async function finishedSubagent(): Promise<{ user: string; name: string }> {
	const name = `subagent-${randomUUID()}`;
	const proc = sleeper();
	const s = await connectPeer(t, name, "subagent", { pid: proc.pid });
	await s.req("send", { to: "owner", text: "working" });
	await s.req("rooms", { action: "create", name: uniq("sub-own") });
	s.close();
	await offline(name);
	proc.kill();
	await proc.exited;
	expect(await t.control("presence")).toBe("presence done");
	return { user: s.userId, name };
}

chatRows("015/40: #peers membership", () => {
	it("a puppet's rooms leave #peers is refused, by alias or by id, and it is still a member", async () => {
		const a = await connectPeer(t, uniq("a"));
		const room = await peersRoom();
		await expect(a.req("rooms", { action: "leave", room: "#peers" })).rejects.toThrow("015/40");
		await expect(a.req("rooms", { action: "leave", room })).rejects.toThrow("015/40");
		expect(await membership(a.userId)).toBe("join");
		expect(await joinedRooms(a.userId)).toContain(room);
		a.close();
	}, 30_000);

	it("a puppet kicked or banned from #peers is a member again before chatd answers that transaction", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const room = await ownerTakesPeers();
		expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/rooms/${q(room)}/kick`, { user_id: a.userId })).status).toBe(200);
		expect(await transaction([await memberEvent(a.userId, "leave")])).toBe(200);
		expect(await membership(a.userId)).toBe("join");
		expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/rooms/${q(room)}/ban`, { user_id: b.userId })).status).toBe(200);
		expect(await transaction([await memberEvent(b.userId, "ban")])).toBe(200);
		expect(await membership(b.userId)).toBe("join");
		a.close();
		b.close();
	}, 30_000);

	it("a rejoin that fails alerts the owner, answers the transaction, and a later event in it is still delivered", async () => {
		const b = await connectPeer(t, uniq("b"));
		const dm = (await ownerCall(t, ownerToken, "POST", "/_matrix/client/v3/createRoom", { preset: "trusted_private_chat", is_direct: true, invite: [b.userId] })).json.room_id;
		await until("chatd to join the DM", async () => (await joinedRooms(b.userId)).includes(dm));
		// A localpart the homeserver refuses to invite (over 255 characters).
		const ghost = `@pi-${"g".repeat(300)}:${t.hs.serverName}`;
		const body = `after the failed rejoin ${uniq("m")}`;
		const message = { event_id: `$${uniq("m")}`, room_id: dm, sender: t.hs.owner.userId, type: "m.room.message", origin_server_ts: Date.now(), content: { msgtype: "m.text", body } };
		expect(await transaction([await memberEvent(ghost, "ban"), message])).toBe(200);
		await b.pushed(body);
		const sysRoom = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys())}/account_data/m.direct`, sys())).json[t.hs.owner.userId][0];
		const said = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(sysRoom)}/messages?dir=b&limit=50`, sys())).json.chunk.map((e: { content: { body?: string } }) => e.content.body ?? "");
		expect(said.some((m: string) => m.includes(ghost) && m.includes("could not put"))).toBe(true);
		b.close();
	}, 30_000);

	it("puppets that left, were banned or were left in invite while chatd was down are members after start; a finished one is not", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const c = await connectPeer(t, uniq("c"));
		const done = await finishedSubagent();
		const room = await peersRoom();
		a.close();
		b.close();
		c.close();
		await t.stop();
		try {
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/leave`, a.userId, {})).status).toBe(200);
			await ownerTakesPeers();
			expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/rooms/${q(room)}/ban`, { user_id: b.userId })).status).toBe(200);
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/leave`, c.userId, {})).status).toBe(200);
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/invite`, sys(), { user_id: c.userId })).status).toBe(200);
			expect(await membership(a.userId)).toBe("leave");
			expect(await membership(b.userId)).toBe("ban");
			expect(await membership(c.userId)).toBe("invite");
		} finally {
			await t.start();
		}
		// start() returns once chatd listens, after the reconcile that precedes it: no polling.
		expect(await membership(a.userId)).toBe("join");
		expect(await membership(b.userId)).toBe("join");
		expect(await membership(c.userId)).toBe("join");
		expect((await member(done.user)).membership).toBe("leave");
	}, 60_000);

	it("the owner who left #peers holds an invite at once, and after a leave while chatd was down, after the next start", async () => {
		const room = await ownerTakesPeers();
		expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/rooms/${q(room)}/leave`, {})).status).toBe(200);
		expect(await transaction([await memberEvent(t.hs.owner.userId, "leave")])).toBe(200);
		expect(await membership(t.hs.owner.userId)).toBe("invite");
		await ownerTakesPeers();
		await t.stop();
		try {
			expect((await ownerCall(t, ownerToken, "POST", `/_matrix/client/v3/rooms/${q(room)}/leave`, {})).status).toBe(200);
			expect(await membership(t.hs.owner.userId)).toBe("leave");
		} finally {
			await t.start();
		}
		expect(await membership(t.hs.owner.userId)).toBe("invite");
	}, 60_000);

	it("an owner banned from #peers while chatd was down holds an invite after the next start", async () => {
		const room = await ownerTakesPeers();
		await t.stop();
		try {
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/ban`, sys(), { user_id: t.hs.owner.userId })).status).toBe(200);
			expect(await membership(t.hs.owner.userId)).toBe("ban");
		} finally {
			await t.start();
		}
		expect(await membership(t.hs.owner.userId)).toBe("invite");
	}, 60_000);
});

chatRows("015/41: a finished session's account leaves", () => {
	it("a subagent whose process has exited is out of every room, removed with 'session finished', its profile and account data empty, and a start does not rejoin it", async () => {
		const name = `subagent-${randomUUID()}`;
		const proc = sleeper();
		const s = await connectPeer(t, name, "subagent", { pid: proc.pid });
		const owned = await s.req<{ room_id: string }>("rooms", { action: "create", name: uniq("sub-own") });
		await s.req("send", { to: "owner", text: "working" });
		expect(await joinedRooms(s.userId)).toContain(owned.room_id);
		expect((await profile(s.userId))["dev.pi.kind"]).toBe("subagent");
		expect((await profile(s.userId))["dev.pi.pid"]).toBe(String(proc.pid));
		expect(Object.keys(await accountData(s.userId, "m.direct"))).not.toHaveLength(0);
		// Set what chatd keeps on a puppet, so the clearing is not read off an empty value.
		const put = (type: string, body: unknown) => asCall(t, "PUT", `/_matrix/client/v3/user/${q(s.userId)}/account_data/${type}`, s.userId, body);
		expect((await put("dev.pi.pushed", { event_id: "$old" })).status).toBe(200);
		expect((await put("dev.pi.invites_pushed", { rooms: ["!x:test.local"] })).status).toBe(200);
		expect((await put("dev.pi.last_correspondent", { peer: "someone" })).status).toBe(200);
		expect((await put("dev.pi.autoreply", { on: false })).status).toBe(200);
		// The process is alive and the connection drops: not finished. Then the process exits.
		s.close();
		await offline(name);
		expect(await t.control("presence")).toBe("presence done");
		expect(await membership(s.userId)).toBe("join");
		proc.kill();
		await proc.exited;
		expect(await t.control("presence")).toBe("presence done");
		expect(await joinedRooms(s.userId)).toEqual([]);
		const sync = (await asCall(t, "GET", "/_matrix/client/v3/sync?timeout=0", s.userId)).json;
		expect(Object.keys(sync.rooms?.invite ?? {})).toEqual([]);
		expect(await member(s.userId)).toEqual({ membership: "leave", reason: "session finished", sender: sys() });
		const p = await profile(s.userId);
		for (const k of ["dev.pi.kind", "dev.pi.session", "dev.pi.session_file", "dev.pi.cwd", "dev.pi.model", "dev.pi.last_seen", "dev.pi.pid", "dev.pi.pid_start"]) expect(p[k] ?? "").toBe("");
		for (const type of ["m.direct", "dev.pi.invites_pushed", "dev.pi.pushed", "dev.pi.last_correspondent", "dev.pi.autoreply"]) {
			// Cleared is empty or absent; the values set above show it was not empty before.
			expect(Object.entries(await accountData(s.userId, type)).filter(([k]) => k !== "errcode" && k !== "error")).toEqual([]);
		}
		await t.restart();
		expect((await member(s.userId)).membership).toBe("leave");
	}, 60_000);

	it("a hello whose pid has no readable start token is refused, and a subagent's hello needs a pid", async () => {
		const gone = `subagent-${randomUUID()}`;
		await expect(connectPeer(t, gone, "subagent", { pid: 2_147_483_000 })).rejects.toThrow("no start token can be read for pid 2147483000");
		const bare = `subagent-${randomUUID()}`;
		const c = await t.client();
		await expect(c.request("hello", { peer: bare, kind: "subagent", session: "s", cwd: "/w" })).rejects.toThrow("a subagent needs pid");
		const script = `pi-${randomUUID()}`;
		await expect(connectPeer(t, script, "pi", { pid: 2_147_483_000 })).rejects.toThrow("no start token");
		const watcher = await connectPeer(t, uniq("watcher"));
		const names = (await watcher.req<{ name: string }[]>("who")).map((p) => p.name);
		expect([gone, bare, script].filter((n) => names.includes(n))).toEqual([]);
		c.close();
		watcher.close();
	}, 30_000);

	it("an unnamed scripted session is finished when its process has exited, not when its connection drops; a named one never", async () => {
		const sleeper = Bun.spawn(["sleep", "120"], { env: childEnv() });
		const named = await connectPeer(t, uniq("named-script"), "pi", { pid: 2_147_483_000 });
		const script = await connectPeer(t, `pi-${randomUUID()}`, "pi", { pid: sleeper.pid });
		const reused = await connectPeer(t, `pi-${randomUUID()}`, "pi", { pid: sleeper.pid });
		try {
			expect((await profile(script.userId))["dev.pi.pid"]).toBe(String(sleeper.pid));
			expect((await profile(named.userId))["dev.pi.pid"] ?? "").toBe("");
			// A pid that now belongs to another process: its start token no longer matches the one the hello recorded.
			expect((await asCall(t, "PUT", `/_matrix/client/v3/profile/${q(reused.userId)}/dev.pi.pid_start`, reused.userId, { "dev.pi.pid_start": "not-this-process" })).status).toBe(200);
			script.close();
			named.close();
			reused.close();
			await offline(reused.name);
			await offline(script.name);
			await offline(named.name);
			expect(await t.control("presence")).toBe("presence done");
			expect((await member(reused.userId)).reason).toBe("session finished");
			expect(await membership(script.userId)).toBe("join");
			sleeper.kill();
			await sleeper.exited;
			expect(await t.control("presence")).toBe("presence done");
			expect((await member(script.userId)).reason).toBe("session finished");
			expect((await profile(script.userId))["dev.pi.pid"] ?? "").toBe("");
			expect(await membership(named.userId)).toBe("join");
		} finally {
			sleeper.kill();
		}
	}, 60_000);

	it("a finished session that resumes rejoins #peers at its hello", async () => {
		const done = await finishedSubagent();
		expect((await member(done.user)).membership).toBe("leave");
		const again = await connectPeer(t, done.name, "subagent");
		expect(await membership(again.userId)).toBe("join");
		expect((await profile(again.userId))["dev.pi.kind"]).toBe("subagent");
		again.close();
	}, 30_000);

	it("a sweep that meets a bad last_seen fails that puppet alone: the next one is still finished", async () => {
		const c = await startChatdWithHomeserver();
		try {
			const bad = await connectPeer(c, `pi-${randomUUID()}`, "pi");
			const old = await connectPeer(c, `pi-${randomUUID()}`, "pi");
			bad.close();
			old.close();
			await offline(bad.name, c);
			await offline(old.name, c);
			expect((await asCall(c, "PUT", `/_matrix/client/v3/profile/${q(bad.userId)}/dev.pi.last_seen`, bad.userId, { "dev.pi.last_seen": "yesterday" })).status).toBe(200);
			await c.control("skew " + 4 * DAY_MS);
			expect(await c.control("finish")).toBe("finish done");
			expect(c.log()).toContain(`finish sweep (stale) of ${bad.userId} failed`);
			expect(c.log()).toContain("dev.pi.last_seen is not a number");
			expect(await membership(bad.userId, c)).toBe("join");
			expect((await member(old.userId, c)).reason).toBe("session finished");
		} finally {
			await c.dispose();
		}
	}, 120_000);

	it("a session that was connected when chatd died is out of contact from its connect", async () => {
		const c = await startChatdWithHomeserver();
		try {
			const lost = await connectPeer(c, `pi-${randomUUID()}`, "pi");
			await c.restart({ TEST_NOW_OFFSET_MS: String(3.1 * DAY_MS) });
			expect(await c.control("finish")).toBe("finish done");
			expect((await member(lost.userId, c)).reason).toBe("session finished");
			lost.close();
		} finally {
			await c.dispose();
		}
	}, 60_000);

	it("an unnamed session is finished 3 days after its last contact, connect or disconnect: not at 2.9 days, at 3.1", async () => {
		const c = await startChatdWithHomeserver();
		try {
			const unnamed = () => `pi-${randomUUID()}`;
			const seenAt = async (user: string) => String((await profile(user, c))["dev.pi.last_seen"] ?? "");
			// `quiet` last contacted chatd at its connect; `lingering` stayed connected and disconnected 2.9 days in.
			const quiet = await connectPeer(c, unnamed(), "pi");
			quiet.close();
			const lingering = await connectPeer(c, unnamed(), "pi");
			const connectedStamp = await seenAt(lingering.userId);
			const live = await connectPeer(c, unnamed(), "pi");
			await offline(quiet.name, c);
			await c.control(`skew ${2.9 * DAY_MS}`);
			lingering.close();
			await until("the disconnect to be stamped", async () => (await seenAt(lingering.userId)) !== connectedStamp, 10_000);
			expect(await c.control("finish")).toBe("finish done");
			expect(await membership(quiet.userId, c)).toBe("join");
			expect(await membership(lingering.userId, c)).toBe("join");
			await c.control(`skew ${0.2 * DAY_MS}`);
			expect(await c.control("finish")).toBe("finish done");
			// 3.1 days from `quiet`'s connect: finished. 0.2 days from `lingering`'s disconnect: not.
			expect((await member(quiet.userId, c)).reason).toBe("session finished");
			expect(await membership(lingering.userId, c)).toBe("join");
			await c.control(`skew ${2.9 * DAY_MS}`);
			expect(await c.control("finish")).toBe("finish done");
			expect((await member(lingering.userId, c)).reason).toBe("session finished");
			// A connected session and a named one are never finished by the clock.
			expect(await membership(live.userId, c)).toBe("join");
			live.close();
			const named = await connectPeer(c, "named-session-x", "pi");
			named.close();
			await offline(named.name, c);
			await c.control(`skew ${30 * DAY_MS}`);
			await c.control("finish");
			expect(await membership(named.userId, c)).toBe("join");
		} finally {
			await c.dispose();
		}
	}, 120_000);

	it("a hello and a finish of one name meet on the finish key: a finish holding it finishes first and the hello rejoins; a hello holding it first is not finished", async () => {
		const c = await startChatdWithHomeserver({ TEST_KEY_HOLD_MS: "1500" });
		const procs: ReturnType<typeof sleeper>[] = [];
		const held = () => c.log().split("holding the finish key").length - 1;
		try {
			const name = `subagent-${randomUUID()}`;
			const first = sleeper();
			procs.push(first);
			const gone = await connectPeer(c, name, "subagent", { pid: first.pid });
			gone.close();
			await offline(name, c);
			first.kill();
			await first.exited;

			// A: the exit sweep takes the key and holds it; the hello arrives and waits for it.
			const before = held();
			const sweep = c.control("presence");
			await until("the finish to hold the key", async () => held() > before);
			const second = sleeper();
			procs.push(second);
			const again = await connectPeer(c, name, "subagent", { pid: second.pid });
			expect(await sweep).toBe("presence done");
			expect(await membership(again.userId, c)).toBe("join");
			expect((await profile(again.userId, c))["dev.pi.pid"]).toBe(String(second.pid));
			expect((await profile(again.userId, c))["dev.pi.kind"]).toBe("subagent");

			// B: the hello takes the key first; the sweep, which saw no registration, finds one when its turn comes and does nothing.
			again.close();
			await offline(name, c);
			second.kill();
			await second.exited;
			const third = sleeper();
			procs.push(third);
			const mark = held();
			const hello = connectPeer(c, name, "subagent", { pid: third.pid });
			await until("the hello to hold the key", async () => held() > mark);
			const queued = c.control("presence");
			const back = await hello;
			expect(await queued).toBe("presence done");
			expect(await membership(back.userId, c)).toBe("join");
			expect((await profile(back.userId, c))["dev.pi.kind"]).toBe("subagent");
			back.close();
		} finally {
			for (const proc of procs) proc.kill();
			await c.dispose();
		}
	}, 120_000);

	it("an exit sweep that is still running makes the next one skip, so passes never stack", async () => {
		const c = await startChatdWithHomeserver({ TEST_KEY_HOLD_MS: "1500", TEST_PRESENCE_PASS_MS: "100" });
		const procs: ReturnType<typeof sleeper>[] = [];
		const held = () => c.log().split("holding the finish key").length - 1;
		try {
			const name = `subagent-${randomUUID()}`;
			const proc = sleeper();
			procs.push(proc);
			const gone = await connectPeer(c, name, "subagent", { pid: proc.pid });
			gone.close();
			await offline(name, c);
			const before = held();
			proc.kill();
			await proc.exited;
			// Passes tick every 100 ms while the first one holds the key for 1.5 s.
			await until("the puppet to be finished", async () => (await member(gone.userId, c)).reason === "session finished", 20_000);
			expect(await c.control("presence")).toBe("presence done");
			// One finish took the key; no later pass queued another.
			expect(held() - before).toBe(1);
		} finally {
			for (const proc of procs) proc.kill();
			await c.dispose();
		}
	}, 120_000);

	it("exits are checked in every presence pass, and the 3-day mark by its own timer, with no control line", async () => {
		const c = await startChatdWithHomeserver({ TEST_PRESENCE_PASS_MS: "200", TEST_STALE_SWEEP_MS: "200" });
		const procs: ReturnType<typeof sleeper>[] = [];
		try {
			const dying = `subagent-${randomUUID()}`;
			const proc = sleeper();
			procs.push(proc);
			const exiting = await connectPeer(c, dying, "subagent", { pid: proc.pid });
			exiting.close();
			await offline(dying, c);
			// A session last in contact at day 0; chatd restarts with its clock 4 days on.
			const old = await connectPeer(c, `pi-${randomUUID()}`, "pi");
			old.close();
			await c.restart({ TEST_PRESENCE_PASS_MS: "200", TEST_STALE_SWEEP_MS: "200", TEST_NOW_OFFSET_MS: String(4 * DAY_MS) });
			await until("the stale session to be finished by the timer", async () => (await member(old.userId, c)).reason === "session finished");
			expect(await membership(exiting.userId, c)).toBe("join");
			proc.kill();
			await proc.exited;
			await until("the exited subagent to be finished by the presence pass", async () => (await member(exiting.userId, c)).reason === "session finished");
		} finally {
			for (const proc of procs) proc.kill();
			await c.dispose();
		}
	}, 120_000);

	it("a recorded pid with no start token is reported for that puppet, neither finished nor kept alive by a default", async () => {
		const proc = sleeper();
		const s = await connectPeer(t, `subagent-${randomUUID()}`, "subagent", { pid: proc.pid });
		try {
			expect((await asCall(t, "PUT", `/_matrix/client/v3/profile/${q(s.userId)}/dev.pi.pid_start`, s.userId, { "dev.pi.pid_start": "" })).status).toBe(200);
			s.close();
			await offline(s.name);
			proc.kill();
			await proc.exited;
			expect(await t.control("presence")).toBe("presence done");
			expect(t.log()).toContain(`finish sweep (exits) of ${s.userId} failed`);
			expect(t.log()).toContain("no recorded start token");
			expect(await membership(s.userId)).toBe("join");
		} finally {
			proc.kill();
		}
	}, 30_000);

	(existsSync("/proc/self/stat") ? it : it.skip)("a zombie process counts as exited: its pid exists, but nothing runs", async () => {
		// The parent forks a child that exits at once and then sleeps without waiting: the child is a zombie.
		const parent = Bun.spawn(["python3", "-I", "-c", "import os,sys,time\npid=os.fork()\nif pid==0: os._exit(0)\nprint(pid,flush=True)\ntime.sleep(300)"], { stdout: "pipe", env: childEnv() });
		try {
			const first = await parent.stdout.getReader().read();
			const zombie = Number(new TextDecoder().decode(first.value).trim());
			expect(zombie).toBeGreaterThan(0);
			const name = `subagent-${randomUUID()}`;
			const s = await connectPeer(t, name, "subagent", { pid: zombie });
			s.close();
			await offline(name);
			expect(await t.control("presence")).toBe("presence done");
			expect((await member(s.userId)).reason).toBe("session finished");
		} finally {
			parent.kill();
		}
	}, 30_000);

	it("a disconnect stamped behind a finish does not re-stamp the finished puppet", async () => {
		const c = await startChatdWithHomeserver({ TEST_KEY_HOLD_MS: "1500" });
		const procs: ReturnType<typeof sleeper>[] = [];
		const held = () => c.log().split("holding the finish key").length - 1;
		try {
			const proc = sleeper();
			procs.push(proc);
			const script = await connectPeer(c, `pi-${randomUUID()}`, "pi", { pid: proc.pid });
			proc.kill();
			await proc.exited;
			// The session is still registered, its process dead: the sweep takes the key and holds it.
			const before = held();
			const sweep = c.control("presence");
			await until("the finish to hold the key", async () => held() > before);
			// The disconnect queues its stamp behind the finish.
			script.close();
			expect(await sweep).toBe("presence done");
			await until("the puppet to be finished", async () => (await member(script.userId, c)).reason === "session finished");
			await until("the stamp to skip the finished puppet", async () => c.log().includes(`${script.userId} is not in #peers; its last_seen is not stamped`));
			expect((await profile(script.userId, c))["dev.pi.last_seen"] ?? "").toBe("");
		} finally {
			for (const proc of procs) proc.kill();
			await c.dispose();
		}
	}, 120_000);
});
