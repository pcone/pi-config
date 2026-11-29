/**
 * WO-chat-clean-restarts (015/41, sessions/005): a rename hands its rooms and
 * mail to the new name and the old account leaves; an unnamed Claude session
 * finishes when it is quit; display names follow the current members; a Claude
 * session survives a chatd restart. Each row runs against the local test
 * homeserver, the CLI under a stand-in `claude` process as Claude Code runs it.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { PeerEntry } from "../../apps/chatd/protocol.ts";
import { ClaudeProcess } from "../chat-behaviour/claude-process.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { childEnv, scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { asCall, connectPeer, puppet, q, uniq } from "./harness.ts";

const chatRows = TUWUNEL_PLATFORM_OK ? describe : describe.skip;

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

const CLI = join(import.meta.dir, "..", "..", "apps", "chatd", "cli.ts");

let t: TestChatd;
const procs: ClaudeProcess[] = [];
beforeAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	t = await startChatdWithHomeserver();
}, 60_000);
afterAll(async () => {
	if (!TUWUNEL_PLATFORM_OK) return;
	for (const p of procs) p.dispose();
	await t.dispose();
});

type Run = ReturnType<ClaudeProcess["run"]>;

/** A Claude session on `chat`: `title` is the `session_title` its start and prompt hooks carry; `cwd` names its repo in a display name. */
async function session(chat: TestChatd, title?: string, cwd = "/w") {
	const proc = await ClaudeProcess.start(CLI, childEnv({ CHATD_SOCKET: chat.socket }));
	procs.push(proc);
	const sid = crypto.randomUUID();
	let titled = title;
	const hook = (event: string, extra: Record<string, unknown> = {}): Run =>
		proc.run(["hook", event], JSON.stringify({ session_id: sid, cwd, hook_event_name: event, ...(titled !== undefined && (event === "session-start" || event === "prompt") ? { session_title: titled } : {}), ...extra }));
	const start = await hook("session-start");
	expect(start.code).toBe(0);
	return { proc, sid, hook, rename: (to: string) => (titled = to) };
}

const user = (name: string, chat: TestChatd = t) => puppet(chat, name);
const sys = (chat: TestChatd = t) => `@pi-system:${chat.hs.serverName}`;

async function joined(name: string, chat: TestChatd = t): Promise<string[]> {
	return ((await asCall(chat, "GET", "/_matrix/client/v3/joined_rooms", user(name, chat))).json.joined_rooms as string[]).sort();
}

async function peersRoom(chat: TestChatd = t): Promise<string> {
	return (await asCall(chat, "GET", `/_matrix/client/v3/directory/room/${q(`#peers:${chat.hs.serverName}`)}`)).json.room_id;
}

/** `who`'s entry for a name: undefined when it is not in `#peers`. */
async function peerEntry(name: string, chat: TestChatd = t): Promise<PeerEntry | undefined> {
	const watcher = await connectPeer(chat, uniq("w"));
	const who = await watcher.req<PeerEntry[]>("who");
	watcher.close();
	return who.find((p) => p.name === name);
}

/** A user's member event in a room, read as `as` (who must be a member). */
async function memberOf(room: string, target: string, as: string, chat: TestChatd = t): Promise<{ membership?: string; reason?: string }> {
	const r = await asCall(chat, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.member/${q(target)}`, as);
	return r.status === 200 ? r.json : {};
}

async function profileOf(name: string, chat: TestChatd = t): Promise<Record<string, unknown>> {
	return (await asCall(chat, "GET", `/_matrix/client/v3/profile/${q(user(name, chat))}`, user(name, chat))).json;
}

async function until<T>(what: string, probe: () => Promise<T | undefined | false>, ms = 15_000): Promise<T> {
	const deadline = Date.now() + ms;
	for (;;) {
		const v = await probe();
		if (v) return v;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(50);
	}
}

chatRows("a rename hands over (sessions/005, 015/41)", () => {
	it("the new name holds the old name's rooms, and the old account has left every room with `session finished`", async () => {
		const tag = uniq("ho").toLowerCase();
		const c = await session(t, `Old ${tag}`);
		const oldName = `old-${tag}`;
		const newName = `new-${tag}`;
		// The old puppet's rooms: one it created, a DM a peer opened with it, and the owner DM its notification opened.
		const created = await c.proc.run(["rooms", "--from", oldName, "create", `room-${tag}`]);
		expect(created.code).toBe(0);
		const made = (JSON.parse(created.out) as { room_id: string }).room_id;
		const p = await connectPeer(t, uniq("p"));
		const sent = await p.req<{ room: string }>("send", { to: oldName, text: `dm before rename ${tag}` });
		expect((await c.hook("notification", { notification_type: "permission_prompt", message: "ok?" })).code).toBe(0);
		const peers = await peersRoom();
		const directOf = async (name: string) => (await asCall(t, "GET", `/_matrix/client/v3/user/${q(user(name))}/account_data/m.direct`, user(name))).json as Record<string, string[]>;
		const oldDirect = await directOf(oldName);
		expect(Object.keys(oldDirect).sort()).toEqual([t.hs.owner.userId, user(p.name)].sort());
		const before = await joined(oldName);
		expect(before).toEqual(expect.arrayContaining([made, sent.room, peers]));
		expect(before.length).toBe(4);

		c.rename(`New ${tag}`);
		const prompt = await c.hook("prompt");
		expect(prompt.code).toBe(0);
		expect(prompt.out).toContain(`this session is now \`${newName}\` (it was \`${oldName}\`)`);

		// Every room the old name was in, the new name is in; the old account is in none.
		expect(await joined(newName)).toEqual(before);
		expect(await joined(oldName)).toEqual([]);
		// The old account left `#peers` and the rooms with the finish reason, so it is not listed.
		expect(await memberOf(peers, user(oldName), sys())).toMatchObject({ membership: "leave", reason: "session finished" });
		expect(await memberOf(made, user(oldName), user(newName))).toMatchObject({ membership: "leave", reason: "session finished" });
		expect(await memberOf(sent.room, user(oldName), user(newName))).toMatchObject({ membership: "leave", reason: "session finished" });
		expect(await peerEntry(oldName)).toBeUndefined();
		expect(await peerEntry(newName)).toMatchObject({ online: true, session: c.sid });
		// The direct chats carry over: the new name's `m.direct` is the old name's, so a send to the peer or the owner reuses the room.
		expect(await directOf(newName)).toEqual(oldDirect);
		// The old puppet's profile is empty (a finished account).
		expect((await profileOf(oldName))["dev.pi.kind"] ?? "").toBe("");
		p.close();
	}, 60_000);

	it("a rename between two named sessions hands over too: named does not mean the old account stays", async () => {
		const tag = uniq("nn").toLowerCase();
		const c = await session(t, `Left ${tag}`);
		c.rename(`Right ${tag}`);
		expect((await c.hook("prompt")).code).toBe(0);
		expect(await peerEntry(`left-${tag}`)).toBeUndefined();
		expect(await peerEntry(`right-${tag}`)).toMatchObject({ online: true });
	}, 40_000);

	it("mail that reaches both names during the hand-over is shown once", async () => {
		const c2 = await startChatdWithHomeserver({ TEST_BACKLOG_HOLD_MS: "2500" });
		try {
			const tag = uniq("dup").toLowerCase();
			// With the hold, session-start takes 2.5 s: register the old name before the rename's hello.
			const s = await session(c2, `Before ${tag}`);
			const p = await connectPeer(c2, uniq("p"));
			s.rename(`After ${tag}`);
			const held = () => c2.log().split("holding the backlog of").length - 1;
			const before = held();
			const prompt = s.hook("prompt");
			// The new puppet has joined every room and its backlog is held: mail now reaches both names.
			await until("the rename's backlog to be held", async () => held() > before);
			await p.req("send", { to: "#peers", text: `@room in the window ${tag}` });
			const out = (await prompt).out;
			expect(out.split(`in the window ${tag}`).length - 1).toBe(1);
			p.close();
		} finally {
			await c2.dispose();
		}
	}, 90_000);
});

chatRows("a hand-over whose finish fails", () => {
	it("leaves the old account for the superseded sweep, which finishes it on the next presence pass", async () => {
		const c2 = await startChatdWithHomeserver({ TEST_FAIL_HANDOVER_FINISH: "1" });
		try {
			const tag = uniq("sf").toLowerCase();
			const s = await session(c2, `Gone ${tag}`);
			const oldName = `gone-${tag}`;
			const newName = `stays-${tag}`;
			const peers = await peersRoom(c2);
			s.rename(`Stays ${tag}`);
			const prompt = await s.hook("prompt");
			// The hello fails naming the old account, and the new name stays registered.
			expect(prompt.code).toBe(1);
			expect(prompt.err).toContain(`finishing the old account ${user(oldName, c2)} failed`);
			expect(await peerEntry(newName, c2)).toMatchObject({ online: true, session: s.sid });
			expect(await memberOf(peers, user(oldName, c2), sys(c2), c2)).toMatchObject({ membership: "join" });

			expect(await c2.control("presence")).toBe("presence done");
			expect(await memberOf(peers, user(oldName, c2), sys(c2), c2)).toMatchObject({ membership: "leave", reason: "session finished" });
			expect(await joined(oldName, c2)).toEqual([]);
			expect(await peerEntry(newName, c2)).toMatchObject({ online: true });
		} finally {
			await c2.dispose();
		}
	}, 60_000);
});

chatRows("an unnamed Claude session's quit (015/41)", () => {
	it("an unnamed session is finished by session-end; a named one only ends its registration and stays in #peers", async () => {
		const unnamed = await session(t);
		const unnamedName = `claude-${unnamed.sid}`;
		const named = await session(t, `Seat ${uniq("sn")}`);
		const namedName = (await peerEntryBySession(named.sid))!.name;
		const peers = await peersRoom();
		expect(await peerEntry(unnamedName)).toMatchObject({ online: true });

		expect((await unnamed.hook("session-end")).code).toBe(0);
		expect((await named.hook("session-end")).code).toBe(0);

		expect(await memberOf(peers, user(unnamedName), sys())).toMatchObject({ membership: "leave", reason: "session finished" });
		expect(await joined(unnamedName)).toEqual([]);
		expect(await peerEntry(unnamedName)).toBeUndefined();
		expect(await memberOf(peers, user(namedName), sys())).toMatchObject({ membership: "join" });
		expect(await peerEntry(namedName)).toMatchObject({ online: false });
	}, 60_000);

	it("a resumed unnamed session rejoins #peers at its first prompt", async () => {
		const c = await session(t);
		const name = `claude-${c.sid}`;
		await c.hook("session-end");
		expect(await peerEntry(name)).toBeUndefined();
		expect((await c.hook("prompt")).code).toBe(0);
		expect(await peerEntry(name)).toMatchObject({ online: true });
	}, 40_000);

	it("an unnamed session whose process dies without its hook is not finished by the exit sweep: the 3-day mark stays its backstop", async () => {
		const c = await session(t);
		const name = `claude-${c.sid}`;
		await c.proc.exit();
		expect(await t.control("presence")).toBe("presence done");
		expect(await t.control("finish")).toBe("finish done");
		expect(await memberOf(await peersRoom(), user(name), sys())).toMatchObject({ membership: "join" });
	}, 40_000);
});

async function peerEntryBySession(sid: string): Promise<PeerEntry | undefined> {
	const watcher = await connectPeer(t, uniq("w"));
	const who = await watcher.req<PeerEntry[]>("who");
	watcher.close();
	return who.find((p) => p.session === sid);
}

chatRows("display names follow the current members (015/20)", () => {
	it("a suffix drops at the next hello once its base is free", async () => {
		const repo = uniq("repo");
		const a = await session(t, undefined, `/x/${repo}`);
		const b = await session(t, undefined, `/x/${repo}`);
		expect((await peerEntryBySession(a.sid))?.displayName).toBe(`${repo} claude`);
		expect((await peerEntryBySession(b.sid))?.displayName).toBe(`${repo} claude 2`);

		await a.hook("session-end");
		expect((await b.hook("prompt")).code).toBe(0);
		expect((await peerEntryBySession(b.sid))?.displayName).toBe(`${repo} claude`);
	}, 60_000);
});

chatRows("a chatd restart (015/41)", () => {
	it("a live Claude session records its process, and its --from commands work after a restart without a prompt", async () => {
		const tag = uniq("rs").toLowerCase();
		const c = await session(t, `Live ${tag}`);
		const name = `live-${tag}`;
		const prof = await profileOf(name);
		expect(prof["dev.pi.pid"]).toBe(String(c.proc.pid));
		expect(String(prof["dev.pi.pid_start"])).not.toBe("");

		await t.restart();
		const who = await c.proc.run(["who", "--from", name]);
		expect(who.code).toBe(0);
		expect(who.out).toContain(`${name} (online, claude`);
		expect(t.log()).toContain(`restored ${name}`);
		const p = await connectPeer(t, uniq("p"));
		const sent = await c.proc.run(["send", "--from", name, p.name, "after the restart"]);
		expect(sent.code).toBe(0);
		expect((await p.pushed("after the restart")).sender).toBe(name);
		p.close();
	}, 90_000);

	it("a running watch reconnects when chatd restarts and still delivers mail", async () => {
		const tag = uniq("wr").toLowerCase();
		const c = await session(t, `Watch ${tag}`);
		const name = `watch-${tag}`;
		const watcher = c.proc.spawn(["watch", "--from", name]);
		await until("the watch to be live", async () => {
			const client = await t.client();
			try {
				await client.request("hello", { peer: name, kind: "claude", session: c.sid, cwd: "/w", claudePid: c.proc.pid, register: false });
				return (await client.request<{ watchLive: boolean }>("pending")).watchLive;
			} finally {
				client.close();
			}
		});
		await t.restart();
		const p = await connectPeer(t, uniq("p"));
		// The restarted chatd has restored the session; the watch is attached again once a send lands in its queue.
		await until("the mail to reach the reconnected watch", async () => {
			await p.req("send", { to: name, text: `mail after restart ${tag}` });
			const done = await Promise.race([watcher.exited, Bun.sleep(400).then(() => undefined)]);
			return done;
		}, 30_000).then((r) => {
			expect(r.code).toBe(0);
			expect(r.out).toContain(`mail after restart ${tag}`);
		});
		p.close();
	}, 90_000);

	it("a Claude session whose process has gone is not restored", async () => {
		const tag = uniq("dead").toLowerCase();
		const c = await session(t, `Dead ${tag}`);
		const name = `dead-${tag}`;
		await c.proc.exit();
		await t.restart();
		// Not attempted at all: neither restored nor a failed restore.
		expect(t.log()).not.toMatch(new RegExp(`restor(ed|e) ${name}`));
		expect(await peerEntry(name)).toMatchObject({ online: false });
	}, 60_000);
});
