/**
 * Seat names (WO-seat-names): a Claude session named with `claude --name` or
 * `/rename` registers under that name, and everything that acts for it finds
 * the registration by the name or the session id. The CLI runs under a
 * stand-in `claude` process, as Claude Code's hooks and Bash tool run it.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { PeerEntry } from "../../apps/chatd/protocol.ts";
import type { MatrixEvent } from "../../apps/chatd/matrix.ts";
import { ClaudeProcess } from "../chat-behaviour/claude-process.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { childEnv, scrubSubagentEnv } from "../helpers/subagent-env.ts";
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

/** A Claude session whose hooks carry `session_title` as Claude Code gives it: on the start and prompt hooks only. */
async function session(title?: string): Promise<{
	proc: ClaudeProcess;
	sid: string;
	start: Awaited<Run>;
	hook: (event: string, extra?: Record<string, unknown>) => Run;
	/** `/rename`: the title the next start or prompt hook carries. */
	rename: (to: string) => void;
}> {
	const proc = await ClaudeProcess.start(CLI, childEnv({ CHATD_SOCKET: t.socket }));
	procs.push(proc);
	const sid = crypto.randomUUID();
	let titled = title;
	const hook = (event: string, extra: Record<string, unknown> = {}) =>
		proc.run(["hook", event], JSON.stringify({ session_id: sid, cwd: "/w", hook_event_name: event, ...(titled !== undefined && (event === "session-start" || event === "prompt") ? { session_title: titled } : {}), ...extra }));
	const start = await hook("session-start");
	return { proc, sid, start, hook, rename: (to) => (titled = to) };
}

async function peerEntry(name: string): Promise<PeerEntry | undefined> {
	const watcher = await connectPeer(t, uniq("w"));
	const who = await watcher.req<PeerEntry[]>("who");
	watcher.close();
	return who.find((p) => p.name === name);
}

async function ownerDmBodies(user: string): Promise<string[]> {
	const direct = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(user)}/account_data/m.direct`, user)).json;
	const room = direct[t.hs.owner.userId]?.[0];
	if (!room) return [];
	const msgs = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=50`, user)).json.chunk as MatrixEvent[];
	return msgs.filter((e) => e.type === "m.room.message").map((e) => String(e.content.body));
}

chatRows("a Claude session named with --name", () => {
	it("registers as its slugged session_title, and shows that name", async () => {
		const tag = uniq("mf");
		const c = await session(`My Feature ${tag}`);
		const name = `my-feature-${tag}`;
		expect(c.start.code).toBe(0);
		expect(c.start.out).toContain(`this session is \`${name}\``);
		expect(await peerEntry(name)).toMatchObject({ kind: "claude", online: true, displayName: name, session: c.sid });
	}, 30_000);

	it("an unnamed one is claude-<session id>, shown as <repo> claude", async () => {
		const c = await session();
		const entry = await peerEntry(`claude-${c.sid}`);
		expect(entry).toMatchObject({ online: true, displayName: "w claude" });
	}, 30_000);

	it("session-end and notification, which carry no session_title, reach the registration by session id", async () => {
		const tag = uniq("end");
		const c = await session(`Lane ${tag}`);
		const name = `lane-${tag}`;
		expect(await ownerDmBodies(puppet(t, name))).toEqual([]);
		const note = await c.hook("notification", { notification_type: "permission_prompt", message: "run rm?" });
		expect(note.code).toBe(0);
		expect((await ownerDmBodies(puppet(t, name))).join("\n")).toContain(`${name} is waiting: run rm?`);
		const end = await c.hook("session-end");
		expect(end.code).toBe(0);
		expect(await peerEntry(name)).toMatchObject({ online: false });
	}, 30_000);

	it("a session-end for a session that never registered fails, naming the session", async () => {
		const c = await session();
		const stray = await c.proc.run(["hook", "session-end"], JSON.stringify({ session_id: crypto.randomUUID(), cwd: "/w" }));
		expect(stray.code).toBe(1);
		expect(stray.err).toContain("no registration for Claude session");
	}, 30_000);

	it("--from <name> acts as the named session: send, who, rooms", async () => {
		const tag = uniq("from");
		const c = await session(`Charlie ${tag}`);
		const name = `charlie-${tag}`;
		const p = await connectPeer(t, uniq("p"));
		const sent = await c.proc.run(["send", "--from", name, p.name, "hello by name"]);
		expect(sent.code).toBe(0);
		expect((await p.pushed("hello by name")).sender).toBe(name);
		const who = await c.proc.run(["who", "--from", name]);
		expect(who.code).toBe(0);
		expect(who.out).toContain(`${name} (online, claude`);
		const rooms = await c.proc.run(["rooms", "--from", name]);
		expect(rooms.code).toBe(0);
		p.close();
	}, 30_000);

	it("--from a name nothing registered fails: there is no claude-<sid> to derive a session from", async () => {
		const c = await session();
		const r = await c.proc.run(["who", "--from", uniq("nobody")]);
		expect(r.code).toBe(1);
		expect(r.err).toContain("no registration for");
	}, 30_000);

	it("a restart under the same name registers once the first process is gone", async () => {
		const tag = uniq("rs");
		const first = await session(`Restart ${tag}`);
		expect(first.start.code).toBe(0);
		await first.proc.exit();
		const second = await session(`Restart ${tag}`);
		expect(second.start.code).toBe(0);
		expect(await peerEntry(`restart-${tag}`)).toMatchObject({ online: true, session: second.sid });
	}, 30_000);

	it("a name another live Claude session holds is refused at hello", async () => {
		const tag = uniq("dup");
		const first = await session(`Dup ${tag}`);
		expect(first.start.code).toBe(0);
		const second = await session(`Dup ${tag}`);
		expect(second.start.code).toBe(1);
		expect(second.start.err).toContain(`dup-${tag} is already connected (Claude session ${first.sid})`);
	}, 30_000);

	it("a session_title that slugs to nothing fails the hook, naming it", async () => {
		const c = await session("!!!");
		expect(c.start.code).toBe(1);
		expect(c.start.err).toContain('Claude session_title "!!!" slugs to nothing');
	}, 30_000);
});

chatRows("/rename mid-session", () => {
	it("the next prompt hook ends the old registration and registers the new name; the old account hands its rooms over and leaves (sessions/005, 2026-11-29)", async () => {
		const tag = uniq("rn");
		const c = await session(`First ${tag}`);
		const oldName = `first-${tag}`;
		const newName = `second-${tag}`;
		const joined = async (name: string) => (await asCall(t, "GET", "/_matrix/client/v3/joined_rooms", puppet(t, name))).json.joined_rooms as string[];
		const rooms = await joined(oldName);
		expect(rooms.length).toBeGreaterThan(0);

		c.rename(`Second ${tag}`);
		const prompt = await c.hook("prompt");
		expect(prompt.code).toBe(0);
		expect(prompt.out).toContain(`this session is now \`${newName}\` (it was \`${oldName}\`)`);

		expect(await peerEntry(newName)).toMatchObject({ online: true, session: c.sid });
		expect(await peerEntry(oldName)).toBeUndefined();
		expect(await joined(oldName)).toEqual([]);
		expect(await joined(newName)).toEqual(rooms);

		const stale = await c.proc.run(["who", "--from", oldName]);
		expect(stale.code).toBe(1);
		expect((await c.proc.run(["who", "--from", newName])).code).toBe(0);
		const end = await c.hook("session-end");
		expect(end.code).toBe(0);
		expect(await peerEntry(newName)).toMatchObject({ online: false });
	}, 40_000);

	it("the old name's unread mail goes to the renamed session at its first prompt, and acking it moves the new puppet's marker", async () => {
		const tag = uniq("um");
		const c = await session(`Before ${tag}`);
		const oldName = `before-${tag}`;
		const p = await connectPeer(t, uniq("p"));
		const sent = await p.req<{ event_id: string; room: string }>("send", { to: oldName, text: `unread at rename ${tag}` });
		// chatd has queued it for the old registration once the old name's attach sees it.
		const attach = await t.client();
		await attach.request("hello", { kind: "claude", session: c.sid, cwd: "/w", claudePid: c.proc.pid, register: false });
		for (let i = 0; i < 100; i++) {
			const { events } = await attach.request<{ events: unknown[] }>("pending", {});
			if (events.length > 0) break;
			await Bun.sleep(50);
		}
		attach.close();
		c.rename(`After ${tag}`);
		const prompt = await c.hook("prompt");
		expect(prompt.code).toBe(0);
		expect(prompt.out).toContain(`unread at rename ${tag}`);
		// The old account is finished at the rename, so the marker is the new puppet's.
		const newUser = puppet(t, `after-${tag}`);
		const marker = await asCall(t, "GET", `/_matrix/client/v3/user/${q(newUser)}/rooms/${q(sent.room)}/account_data/dev.pi.pushed`, newUser);
		expect(marker.json).toEqual({ event_id: sent.event_id });
		const again = await c.hook("prompt");
		expect(again.out).not.toContain("unread at rename");
		p.close();
	}, 40_000);

	it("a watch started under the old name exits 3 when the rename registers", async () => {
		const tag = uniq("rw");
		const c = await session(`Old ${tag}`);
		const watcher = c.proc.spawn(["watch", "--from", `old-${tag}`]);
		await Bun.sleep(800);
		c.rename(`New ${tag}`);
		await c.hook("prompt");
		const r = await watcher.exited;
		expect(r.code).toBe(3);
		expect(r.out).toContain("renamed to");
	}, 40_000);
});

chatRows("hello with register: false", () => {
	it("needs a peer or a Claude session id", async () => {
		const client = await t.client();
		await expect(client.request("hello", { kind: "claude", cwd: "/w", claudePid: process.pid, register: false })).rejects.toThrow(/needs a peer, or a Claude session id/);
		client.close();
	}, 30_000);

	it("a registering hello of any kind needs its session id, naming the peer", async () => {
		const extra = { pi: {}, subagent: { pid: process.pid }, claude: { claudePid: process.pid } } as const;
		for (const kind of ["pi", "subagent", "claude"] as const) {
			const client = await t.client();
			const peer = uniq(kind);
			await expect(client.request("hello", { peer, kind, cwd: "/w", ...extra[kind] })).rejects.toThrow(`${kind} peer "${peer}" registers without a session id`);
			client.close();
		}
	}, 30_000);
});

chatRows("display names", () => {
	it("a named pi session shows its name; an unnamed one (pi-<session id>) and a subagent show <repo> <kind>", async () => {
		const named = await connectPeer(t, uniq("delta"));
		expect((await peerEntry(named.name))?.displayName).toBe(named.name);
		const unnamed = await connectPeer(t, `pi-${crypto.randomUUID()}`);
		expect((await peerEntry(unnamed.name))?.displayName).toMatch(/^w pi( \d+)?$/);
		const sub = await connectPeer(t, uniq("subagent"), "subagent");
		expect((await peerEntry(sub.name))?.displayName).toMatch(/^w subagent( \d+)?$/);
		for (const p of [named, unnamed, sub]) p.close();
	}, 30_000);
});
