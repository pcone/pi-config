/**
 * The `chat` CLI against chatd and a real Tuwunel (WO-2026-107 § Behaviour
 * rows 6, 13, 21; row 22 is in tests/chat-behaviour/claude.test.ts). The CLI runs under a stand-in `claude` process, as
 * Claude Code's hooks and Bash tool run it.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { MatrixEvent } from "../../apps/chatd/matrix.ts";
import type { PeerEntry } from "../../apps/chatd/protocol.ts";
import { dmMail } from "../chat-behaviour/bus.ts";
import { ClaudeProcess } from "../chat-behaviour/claude-process.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";

import { childEnv, scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { asCall, connectPeer, q, quiet, uniq } from "./harness.ts";

/** The pinned Tuwunel runs on Linux x86_64 only; elsewhere these rows skip. */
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

async function claude(): Promise<{ proc: ClaudeProcess; sid: string; name: string; hook: (event: string, extra?: Record<string, unknown>) => ReturnType<ClaudeProcess["run"]> }> {
	const proc = await ClaudeProcess.start(CLI, childEnv({ CHATD_SOCKET: t.socket }));
	procs.push(proc);
	const sid = crypto.randomUUID();
	const hook = (event: string, extra: Record<string, unknown> = {}) =>
		proc.run(["hook", event], JSON.stringify({ session_id: sid, cwd: "/w", hook_event_name: event, ...extra }));
	const start = await hook("session-start");
	expect(start.code).toBe(0);
	return { proc, sid, name: `claude-${sid}`, hook };
}

chatRows("row 6: a reply-wait ends per 015/33", () => {
	it("on the reply to its event", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const waiter = c.proc.spawn(["send", "--from", c.name, "--wait", "1", p.name, "which branch?"]);
		const ask = await p.pushed("which branch?");
		await p.req("send", { to: "#peers", text: "unrelated chatter" });
		await p.req("send", { to: c.name, text: "main", replyTo: ask.event_id });
		const r = await waiter.exited;
		expect(r.code).toBe(0);
		expect(r.out).toMatch(dmMail(`peer:${p.name}`, "main", false));
	}, 30_000);

	// 015/47 (owner 2026-11-30): a third peer cannot reply into another pair's DM, and the target's answer in a room
	// reaches the waiter as the pointer DM.
	it("on the pointer DM to a question answered in a room; a third peer's reply to it is refused", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const relay = await connectPeer(t, uniq("relay"));
		const waiter = c.proc.spawn(["send", "--from", c.name, "--wait", "1", p.name, "route this"]);
		const ask = await p.pushed("route this");
		await expect(relay.req("send", { to: "#peers", text: "p says: main", replyTo: ask.event_id })).rejects.toThrow(`event ${ask.event_id} is not in #peers or in a DM of ${relay.name}`);
		await p.req("send", { to: "#peers", text: "main, in the room", replyTo: ask.event_id });
		const r = await waiter.exited;
		expect(r.code).toBe(0);
		expect(r.out).toContain("replied in #peers: https://matrix.to/#/");
	}, 30_000);

	it("on a DM from the target, with no reply stamp", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const waiter = c.proc.spawn(["send", "--from", c.name, "--wait", "1", p.name, "status?"]);
		await p.pushed("status?");
		await p.req("send", { to: c.name, text: "all green" });
		const r = await waiter.exited;
		expect(r.code).toBe(0);
		expect(r.out).toContain("all green");
	}, 30_000);

	it("not on the target's post in a group room", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const waiter = c.proc.spawn(["send", "--from", c.name, "--wait", "0.05", p.name, "status?"]);
		await p.pushed("status?");
		await p.req("send", { to: "#peers", text: `@${c.name} answering in the room` });
		const r = await waiter.exited;
		expect(r.code).toBe(4);
		expect(r.out).not.toContain("answering in the room");
	}, 30_000);

	it("on a reply sent while chatd was down, after the wait reconnects", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const waiter = c.proc.spawn(["send", "--from", c.name, "--wait", "1", p.name, "during the outage?"]);
		const ask = await p.pushed("during the outage?");
		await t.kill();
		await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(ask.room_id)}/send/m.room.message/gap${Date.now()}`, p.userId, {
			msgtype: "m.text",
			body: "answered in the gap",
			"m.relates_to": { "m.in_reply_to": { event_id: ask.event_id } },
		});
		await t.start();
		const r = await waiter.exited;
		expect(r.code).toBe(0);
		expect(r.out).toContain("answered in the gap");
		// The reconnect registered the session it had attached to, under the same name.
		const watcher = await connectPeer(t, uniq("w"));
		const entry = (await watcher.req<PeerEntry[]>("who")).find((e) => e.name === c.name);
		watcher.close();
		expect(entry).toMatchObject({ online: true, session: c.sid });
	}, 60_000);
});

chatRows("threads in the CLI (015/43)", () => {
	it("send --thread replies in the thread; read shows the thread collapsed and read --thread opens it", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const root = await p.req<{ event_id: string }>("send", { to: "#peers", text: "cli thread root" });
		const sent = await c.proc.run(["send", "--from", c.name, "--thread", root.event_id, "#peers", "cli thread reply"]);
		expect(sent.code).toBe(0);
		const list = await c.proc.run(["read", "--from", c.name, "#peers", "--limit", "200"]);
		expect(list.code).toBe(0);
		expect(list.out).toContain(`cli thread root [${root.event_id}]`);
		expect(list.out).not.toContain("cli thread reply");
		expect(list.out).toMatch(/\n  thread: 1 reply, 2 participants, last \d{4}-\d\d-\d\dT[\d:.]+Z\n/);
		const opened = await c.proc.run(["read", "--from", c.name, "#peers", "--thread", root.event_id]);
		expect(opened.code).toBe(0);
		expect(opened.out).toStartWith("#peers (2):\n");
		expect(opened.out).toContain("cli thread root");
		expect(opened.out).toContain("cli thread reply");
	}, 30_000);

	it("send --thread and read --thread without an event id exit 1; a thread outside the room fails naming both", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const bare = await c.proc.run(["send", "--from", c.name, "#peers", "x", "--thread"]);
		expect(bare.code).toBe(1);
		expect(bare.err).toContain("--thread needs an event id");
		expect((await c.proc.run(["read", "--from", c.name, "#peers", "--thread"])).err).toContain("--thread needs an event id");
		const dm = await p.req<{ event_id: string }>("send", { to: c.name, text: "private" });
		const outside = await c.proc.run(["send", "--from", c.name, "--thread", dm.event_id, "#peers", "x"]);
		expect(outside.code).toBe(1);
		expect(outside.err).toContain(`event ${dm.event_id} is not in #peers`);
	}, 30_000);

	it("a pushed thread reply reaches the prompt whole, naming its thread", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		const root = await p.req<{ event_id: string }>("send", { to: "#peers", text: `@${c.name} cli root` });
		const long = `@${c.name} cli reply ${"words ".repeat(700)}end`;
		const reply = await p.req<{ event_id: string }>("send", { to: "#peers", text: long, thread: root.event_id });
		const out = JSON.parse((await c.hook("prompt")).out).hookSpecificOutput.additionalContext as string;
		expect(out).toContain(`[peer:${p.name} in #peers, ${reply.event_id}, thread ${root.event_id}] ${long}`);
		expect(out).toContain(`[peer:${p.name} in #peers, ${root.event_id}] @${c.name} cli root`);
	}, 30_000);
});

chatRows("row 13: what wakes a watch", () => {
	it("a room post at all messages leaves it blocked; an @mention or a DM wakes it", async () => {
		const c = await claude();
		const p = await connectPeer(t, uniq("p"));
		for (const wake of [`@${c.name} look here`, "a direct word"]) {
			const watcher = c.proc.spawn(["watch", "--from", c.name]);
			await quiet(800);
			await p.req("send", { to: "#peers", text: "room traffic, no mention" });
			const blocked = await Promise.race([watcher.exited, Bun.sleep(1_500).then(() => "blocked" as const)]);
			expect(blocked).toBe("blocked");
			await p.req("send", wake.startsWith("@") ? { to: "#peers", text: wake } : { to: c.name, text: wake });
			const r = await watcher.exited;
			expect(r.code).toBe(0);
			expect(r.out).toContain(wake);
			expect(r.out).not.toContain("room traffic");
		}
	}, 40_000);
});

chatRows("row 21: the notification hook", () => {
	it("permission_prompt DMs the owner once; a second before the next prompt does not; after it, one more", async () => {
		const c = await claude();
		const user = `@pi-claude-${c.sid}:${t.hs.serverName}`;
		const ownerDm = async (): Promise<string[]> => {
			const direct = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(user)}/account_data/m.direct`, user)).json;
			const room = direct[t.hs.owner.userId]?.[0];
			if (!room) return [];
			const msgs = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=50`, user)).json.chunk as MatrixEvent[];
			return msgs.filter((e) => e.type === "m.room.message").map((e) => String(e.content.body));
		};
		const note = { notification_type: "permission_prompt", message: "Claude needs your permission" };
		expect((await c.hook("notification", note)).code).toBe(0);
		expect((await c.hook("notification", note)).code).toBe(0);
		const once = await ownerDm();
		expect(once).toHaveLength(1);
		expect(once[0]).toMatch(/^w claude( \d+)? is waiting: Claude needs your permission$/);
		expect((await c.hook("notification", { notification_type: "auth_success", message: "x" })).code).toBe(0);
		expect(await ownerDm()).toHaveLength(1);
		await c.hook("prompt");
		await c.hook("notification", note);
		expect(await ownerDm()).toHaveLength(2);
		// Once per type, not per session: each waiting type sends its own. idle_prompt is not one (owner 2026-12-01).
		await c.hook("notification", { notification_type: "idle_prompt", message: "Claude is waiting for your input" });
		await c.hook("notification", { notification_type: "elicitation_dialog", message: "an MCP server asks" });
		const all = await ownerDm();
		expect(all).toHaveLength(3);
		expect(all.some((m) => m.endsWith("is waiting: Claude is waiting for your input"))).toBe(false);
		expect(all.some((m) => m.endsWith("is waiting: an MCP server asks"))).toBe(true);
	}, 30_000);
});
