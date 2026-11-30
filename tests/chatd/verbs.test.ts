/**
 * Characterization rows for the verbs the chatd split (WO-peers-membership,
 * preparatory refactor) found without a row: `system_mail`, the argument
 * errors of `rooms` and `send`, the wait outcomes `offline` and `checkin`,
 * and the `notify` verb. They pass on the pre-split daemon unchanged.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { asCall, connectPeer, q, uniq } from "./harness.ts";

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

async function until(ok: () => Promise<boolean>, ms = 10_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!(await ok())) {
		if (Date.now() > deadline) throw new Error("timed out");
		await Bun.sleep(50);
	}
}

chatRows("system_mail and verb argument errors", () => {
	it("system_mail to a peer arrives from system; to the owner it lands in the owner's system DM", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const text = `mail ${uniq("m")}`;
		expect(await a.req("system_mail", { to: [b.name, "owner"], text })).toEqual({ sent: [b.name, "owner"] });
		expect((await b.pushed(text)).sender).toBe("system");
		const sys = `@pi-system:${t.hs.serverName}`;
		const direct = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys)}/account_data/m.direct`, sys)).json;
		const room = direct[t.hs.owner.userId][0];
		const seen = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=50`, sys)).json.chunk;
		expect(seen.some((e: { content: { body?: string } }) => e.content.body === text)).toBe(true);
		a.close();
		b.close();
	}, 30_000);

	it("system_mail refuses a session mailing itself, an empty list, an empty text and an unknown peer", async () => {
		const a = await connectPeer(t, uniq("a"));
		await expect(a.req("system_mail", { to: [a.name], text: "x" })).rejects.toThrow("a session never mails itself");
		await expect(a.req("system_mail", { to: [], text: "x" })).rejects.toThrow("to and text are required");
		await expect(a.req("system_mail", { to: ["owner"], text: "" })).rejects.toThrow("to and text are required");
		await expect(a.req("system_mail", { to: ["nobody-here-0"], text: "x" })).rejects.toThrow("no peer matches");
		a.close();
	}, 30_000);

	it("rooms refuses an unknown action and a bad room name; send refuses empty text", async () => {
		const a = await connectPeer(t, uniq("a"));
		await expect(a.req("rooms", { action: "dance", room: "owner" })).rejects.toThrow('rooms: unknown action "dance"');
		await expect(a.req("rooms", { action: "create", name: "Bad Name" })).rejects.toThrow("is not a room name");
		await expect(a.req("send", { to: "owner", text: "" })).rejects.toThrow("send: empty message");
		a.close();
	}, 30_000);

	it("wait with minutes: an offline target ends it as offline; an online target silent past the minutes ends it as a check-in", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const c = await connectPeer(t, uniq("c"));
		const toB = await a.req<{ event_id: string; room: string }>("send", { to: b.name, text: "ping b", expectReply: true });
		const toC = await a.req<{ event_id: string; room: string }>("send", { to: c.name, text: "ping c", expectReply: true });
		const live = a.req<{ outcome: string; target: string; status?: string }>("wait", { event_id: toC.event_id, room: toC.room, minutes: 0.01 });
		b.close();
		await until(async () => !(await a.req<{ online: boolean }[]>("who")).find((p) => p.name === b.name)?.online);
		const off = await a.req<{ outcome: string; target: string }>("wait", { event_id: toB.event_id, room: toB.room, minutes: 5 });
		expect(off).toEqual({ outcome: "offline", target: b.name });
		const checkin = await live;
		expect(checkin.outcome).toBe("checkin");
		expect(checkin.target).toBe(c.name);
		expect(typeof checkin.status).toBe("string");
		a.close();
		c.close();
	}, 30_000);

	it("notify sends the owner one DM per waiting type until the next prompt; idle_prompt and an unknown type send none", async () => {
		const a = await connectPeer(t, uniq("a"));
		expect(await a.req("notify", { type: "permission_prompt", message: "approve edit" })).toEqual({ sent: true });
		expect(await a.req("notify", { type: "permission_prompt", message: "again" })).toEqual({ sent: false });
		expect(await a.req("notify", { type: "elicitation_dialog", message: "an MCP server asks" })).toEqual({ sent: true });
		// Revert: put idle_prompt back in WAITING_TYPES → sent.
		expect(await a.req("notify", { type: "idle_prompt", message: "idle now" })).toEqual({ sent: false });
		expect(await a.req("notify", { type: "bogus", message: "x" })).toEqual({ sent: false });
		const owner = t.hs.owner.userId;
		const direct = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(a.userId)}/account_data/m.direct`, a.userId)).json;
		const room = direct[owner][0];
		const seen = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=50`, a.userId)).json.chunk.map(
			(e: { content: { body?: string } }) => e.content.body,
		);
		expect(seen).toEqual([`${a.name} is waiting: an MCP server asks`, `${a.name} is waiting: approve edit`]);
		await a.req("pending", { prompt: true });
		expect(await a.req("notify", { type: "permission_prompt", message: "after prompt" })).toEqual({ sent: true });
		a.close();
	}, 30_000);
});
