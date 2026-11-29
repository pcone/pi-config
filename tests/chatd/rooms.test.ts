/**
 * WO-chat-rooms build 1 (015/42, 015/45): the table of owned rooms, the owner's
 * power in each, `#general` membership, the alerts that post to `#ops`, and the
 * disk watch. Each row runs against the local test homeserver. The disk rows set
 * the percent used through the test entry's `statfs` seam, never the host's disk.
 */

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../apps/chatd/config.ts";
import { Chatd } from "../../apps/chatd/daemon.ts";
import { DISK_PASS_MS, DiskWatch } from "../../apps/chatd/disk.ts";
import type { OwnedRooms } from "../../apps/chatd/owned.ts";
import type { Core } from "../../apps/chatd/types.ts";
import { OWNED_ALIASES } from "../../apps/chatd/rooms.ts";
import { type TestChatd, startChatdWithHomeserver } from "../helpers/chatd.ts";
import { childEnv, scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { TUWUNEL_PLATFORM_OK } from "../helpers/tuwunel.ts";
import { asCall, connectPeer, ownedRoom, q, roomPosts, uniq } from "./harness.ts";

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

const sys = () => `@pi-system:${t.hs.serverName}`;
const owner = () => t.hs.owner.userId;

async function until(what: string, ok: () => Promise<boolean>, ms = 10_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!(await ok())) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(50);
	}
}

async function member(room: string, user: string): Promise<{ membership?: string; reason?: string }> {
	const r = await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.member/${q(user)}`, sys());
	return r.status === 200 ? r.json : {};
}

async function powerLevels(room: string): Promise<{ users?: Record<string, number>; users_default?: number }> {
	return (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.power_levels`, sys())).json;
}

/** The posts of a chatd-owned room that contain `needle`, newest first. */
async function postsWith(alias: string, needle: string): Promise<{ body: string; mentions?: { user_ids?: string[] } }[]> {
	return (await roomPosts(t, alias)).filter((p) => p.body.includes(needle));
}

describe("the table of owned rooms: no entry means no answer", () => {
	const chatd = () => {
		const dir = mkdtempSync(join(tmpdir(), "chatd-roomid-"));
		try {
			const tokens = join(dir, "tokens");
			writeFileSync(tokens, "AS_TOKEN=a\nHS_TOKEN=h\n");
			return new Chatd(loadConfig({ CHATD_TOKENS: tokens, CHATD_SOCKET: join(dir, "s.sock") }), { checkCertificate: async () => new Date() });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};

	it("a room asked for before the start has found the rooms throws, naming it", () => {
		expect(() => chatd().roomId("ops")).toThrow("room #ops is not set up");
		expect(() => chatd().peersRoom).toThrow("room #peers is not set up");
	});

	it("an alias outside the table throws once the table is set", () => {
		const c = chatd() as unknown as { roomIds: Record<string, string>; roomId(alias: string): string };
		c.roomIds = Object.fromEntries(OWNED_ALIASES.map((a) => [a, `!${a}:x`]));
		expect(c.roomId("ops")).toBe("!ops:x");
		expect(() => c.roomId("nonesuch")).toThrow("room #nonesuch is not set up");
	});
});

chatRows("the table of owned rooms (015/42)", () => {
	it("one table creates or finds all eight rooms, each with the owner invited at power 100", async () => {
		expect([...OWNED_ALIASES].sort()).toEqual(["bug-triage", "dm-mirror", "general", "landings", "ops", "owner-asks", "owner-asks-answered", "peers"]);
		for (const alias of OWNED_ALIASES) {
			const room = await ownedRoom(t, alias);
			expect((await member(room, owner())).membership).toBe("invite");
			expect((await powerLevels(room)).users?.[owner()]).toBe(100);
		}
		// Created at 100, so the start's check had nothing to raise (this is the file's first start).
		expect(t.log()).not.toContain("raised the owner");
	}, 30_000);

	it("a start raises the owner to 100 in each owned room where he is lower, and leaves 100 alone", async () => {
		const ops = await ownedRoom(t, "ops");
		const general = await ownedRoom(t, "general");
		const dmMirror = await ownedRoom(t, "dm-mirror");
		const lower = async (room: string, mutate: (pl: { users?: Record<string, number> }) => void) => {
			const pl = await powerLevels(room);
			mutate(pl);
			expect((await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(room)}/state/m.room.power_levels`, sys(), pl)).status).toBe(200);
		};
		await lower(ops, (pl) => (pl.users![owner()] = 50));
		await lower(general, (pl) => delete pl.users![owner()]);
		expect((await powerLevels(ops)).users?.[owner()]).toBe(50);
		expect((await powerLevels(general)).users?.[owner()]).toBeUndefined();
		await t.restart();
		for (const room of [ops, general, dmMirror]) expect((await powerLevels(room)).users?.[owner()]).toBe(100);
	}, 60_000);

	it("a start never lowers anyone: the owner above 100 and another user keep their levels", async () => {
		const landings = await ownedRoom(t, "landings");
		const other = `@someone:${t.hs.serverName}`;
		const pl = await powerLevels(landings);
		pl.users = { ...pl.users, [owner()]: 150, [other]: 60 };
		expect((await asCall(t, "PUT", `/_matrix/client/v3/rooms/${q(landings)}/state/m.room.power_levels`, sys(), pl)).status).toBe(200);
		await t.restart();
		const after = (await powerLevels(landings)).users;
		expect(after?.[owner()]).toBe(150);
		expect(after?.[other]).toBe(60);
	}, 60_000);
});

chatRows("#general membership (015/42)", () => {
	it("a hello puts the puppet in #general, joined", async () => {
		const a = await connectPeer(t, uniq("a"));
		const general = await ownedRoom(t, "general");
		expect((await member(general, a.userId)).membership).toBe("join");
		expect(((await asCall(t, "GET", "/_matrix/client/v3/joined_rooms", a.userId)).json.joined_rooms as string[])).toContain(general);
		a.close();
	}, 30_000);

	it("a start puts back a puppet that left #general, or both rooms, while chatd was down; a puppet absent from #general since before is added", async () => {
		const a = await connectPeer(t, uniq("a"));
		const b = await connectPeer(t, uniq("b"));
		const general = await ownedRoom(t, "general");
		const peers = await ownedRoom(t, "peers");
		a.close();
		b.close();
		await t.stop();
		try {
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(general)}/leave`, a.userId, {})).status).toBe(200);
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(general)}/leave`, b.userId, {})).status).toBe(200);
			expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(peers)}/leave`, b.userId, {})).status).toBe(200);
			expect((await member(general, a.userId)).membership).toBe("leave");
			expect((await member(peers, b.userId)).membership).toBe("leave");
		} finally {
			await t.start();
		}
		// start() returns once chatd listens, after the reconcile that precedes it.
		for (const p of [a, b]) {
			expect((await member(general, p.userId)).membership).toBe("join");
			expect((await member(peers, p.userId)).membership).toBe("join");
		}
	}, 60_000);

	it("a finish removes the puppet from #general with its other rooms, and a start does not put it back", async () => {
		const name = `subagent-${randomUUID()}`;
		const proc = Bun.spawn(["sleep", "300"], { env: childEnv() });
		const s = await connectPeer(t, name, "subagent", { pid: proc.pid });
		const general = await ownedRoom(t, "general");
		expect((await member(general, s.userId)).membership).toBe("join");
		s.close();
		// chatd must have seen the connection close before the process exit counts.
		const watcher = await connectPeer(t, uniq("watcher"));
		await until(`${name} to show offline`, async () => (await watcher.req<{ name: string; online: boolean }[]>("who")).find((p) => p.name === name)?.online === false);
		watcher.close();
		proc.kill();
		await proc.exited;
		await until("the finish", async () => {
			expect(await t.control("presence")).toBe("presence done");
			return (await member(general, s.userId)).membership === "leave";
		});
		expect(await member(general, s.userId)).toMatchObject({ membership: "leave", reason: "session finished" });
		await t.restart();
		expect((await member(general, s.userId)).membership).toBe("leave");
	}, 60_000);
});

chatRows("a hello skips a ban outside #peers (015/40)", () => {
	it("a puppet banned from #general stays banned after its hello; #ops names it, and the hello still joins #peers", async () => {
		const a = await connectPeer(t, uniq("a"));
		const general = await ownedRoom(t, "general");
		const peers = await ownedRoom(t, "peers");
		expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(general)}/ban`, sys(), { user_id: a.userId })).status).toBe(200);
		a.close();
		const back = await connectPeer(t, a.name);
		expect((await member(general, a.userId)).membership).toBe("ban");
		expect((await member(peers, a.userId)).membership).toBe("join");
		expect(await postsWith("ops", `${a.name} is banned from #general, so its hello did not put it back there`)).toHaveLength(1);
		// Left banned, the next start's reconcile posts this line too, which the start-line row's #ops seam would catch.
		expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(general)}/unban`, sys(), { user_id: a.userId })).status).toBe(200);
		back.close();
	}, 30_000);

	it("bug-triage banned from #bug-triage stays banned after its hello; #ops names it", async () => {
		const triage = await connectPeer(t, "bug-triage");
		const room = await ownedRoom(t, "bug-triage");
		expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/ban`, sys(), { user_id: triage.userId })).status).toBe(200);
		triage.close();
		const back = await connectPeer(t, "bug-triage");
		expect((await member(room, triage.userId)).membership).toBe("ban");
		expect(await postsWith("ops", "bug-triage is banned from #bug-triage, so its hello did not put it back there")).toHaveLength(1);
		expect((await asCall(t, "POST", `/_matrix/client/v3/rooms/${q(room)}/unban`, sys(), { user_id: triage.userId })).status).toBe(200);
		back.close();
	}, 30_000);
});

chatRows("alerts post to #ops (015/42)", () => {
	it("the certificate watch posts to #ops, not the owner's DM", async () => {
		const day = 86_400_000;
		await t.restart({ TEST_CERT_NOT_AFTER: new Date(Date.now() + 10 * day).toISOString() });
		await t.control("cert");
		await until("the certificate post", async () => (await postsWith("ops", "certificate expires")).length === 1);
		const direct = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys())}/account_data/m.direct`, sys())).json[owner()]?.[0] as string | undefined;
		if (direct) {
			const chunk = (await asCall(t, "GET", `/_matrix/client/v3/rooms/${q(direct)}/messages?dir=b&limit=100`, sys())).json.chunk as { content: { body?: string } }[];
			expect(chunk.filter((e) => String(e.content.body ?? "").includes("certificate"))).toEqual([]);
		}
		await t.restart({});
	}, 60_000);

	it("each start posts one line to #ops", async () => {
		const started = async () => (await postsWith("ops", "chatd started")).length;
		const before = await started();
		await t.restart();
		expect(await started()).toBe(before + 1);
		await t.restart();
		expect(await started()).toBe(before + 2);
	}, 60_000);
});

chatRows("the start line", () => {
	it("a failed start post fails the start before the socket exists", async () => {
		try {
			await expect(t.restart({ TEST_FAIL_OPS_POSTS: "1" })).rejects.toThrow("test seam: the #ops post fails");
			expect(existsSync(t.socket)).toBe(false);
		} finally {
			await t.kill();
		}
		await t.start({});
	}, 60_000);
});

chatRows("disk alerts (015/45)", () => {
	/** The lines posted about a path: its crossings, newest first. */
	const crossings = async (path: string) => (await roomPosts(t, "ops")).filter((p) => p.body.includes(`${path} is `) && p.body.includes("% full on "));
	const set = async (path: string, pct: number) => {
		expect(await t.control(`statfs ${path} ${pct}`)).toBe("statfs set");
		expect(await t.control("disk")).toBe("disk done");
	};

	it("posts at 80%, at 90% with the owner @mentioned, and once under 75%, each once per crossing and one line per filesystem", async () => {
		await t.restart({ TEST_STATFS: JSON.stringify({ "/": 10, "/tmp": 10 }) });
		await set("/", 79);
		expect(await crossings("/")).toHaveLength(0);
		await set("/", 81);
		await set("/", 83);
		let posts = await crossings("/");
		expect(posts).toHaveLength(1);
		expect(posts[0].body).toContain("at 80% or more");
		expect(posts[0].mentions?.user_ids ?? []).toEqual([]);
		await set("/", 91);
		await set("/", 95);
		posts = await crossings("/");
		expect(posts).toHaveLength(2);
		expect(posts[0].body).toContain("at 90% or more");
		expect(posts[0].body).toContain(owner());
		expect(posts[0].mentions?.user_ids).toEqual([owner()]);
		// Between the thresholds nothing is posted, and the 90% alert is not repeated.
		await set("/", 85);
		await set("/", 76);
		expect(await crossings("/")).toHaveLength(2);
		await set("/", 74);
		await set("/", 70);
		posts = await crossings("/");
		expect(posts).toHaveLength(3);
		expect(posts[0].body).toContain("back under 75%");
		// A new crossing after the clear is posted again.
		await set("/", 82);
		expect(await crossings("/")).toHaveLength(4);
		// One line per filesystem: /tmp stayed quiet, and its own crossing is its own line.
		expect(await crossings("/tmp")).toHaveLength(0);
		await set("/tmp", 88);
		expect(await crossings("/tmp")).toHaveLength(1);
		expect((await crossings("/")).length).toBe(4);
	}, 90_000);

	it("the level of each filesystem survives a restart: no repeat at the same level, one post when it later falls", async () => {
		await t.restart({ TEST_STATFS: JSON.stringify({ "/": 10, "/tmp": 10 }) });
		await set("/", 92);
		const before = (await crossings("/")).length;
		await t.restart({ TEST_STATFS: JSON.stringify({ "/": 92, "/tmp": 10 }) });
		expect(await t.control("disk")).toBe("disk done");
		expect((await crossings("/")).length).toBe(before);
		const stored = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys())}/account_data/dev.pi.disk_alerts`, sys())).json;
		expect(stored["/"]).toBe("critical");
		await set("/", 60);
		expect((await crossings("/")).length).toBe(before + 1);
	}, 90_000);

	it("the paths and thresholds come from chatd's config, and invalid ones fail the start", async () => {
		await t.restart({ CHATD_DISK_PATHS: "/data", CHATD_DISK_WARN_PCT: "50", CHATD_DISK_CRITICAL_PCT: "60", CHATD_DISK_CLEAR_PCT: "40", TEST_STATFS: JSON.stringify({ "/data": 10, "/": 99 }) });
		const slashBefore = (await crossings("/")).length;
		await set("/", 99);
		await set("/data", 55);
		const data = await crossings("/data");
		expect(data).toHaveLength(1);
		expect(data[0].body).toContain("at 50% or more");
		expect((await crossings("/")).length).toBe(slashBefore);
		await t.restart({});

		const dir = mkdtempSync(join(tmpdir(), "chatd-disk-config-"));
		try {
			const tokens = join(dir, "tokens");
			writeFileSync(tokens, "AS_TOKEN=a\nHS_TOKEN=h\n");
			const env = { CHATD_TOKENS: tokens, CHATD_SOCKET: join(dir, "s.sock") };
			expect(loadConfig(env).disk).toEqual({ paths: ["/", "/tmp"], warnPct: 80, criticalPct: 90, clearPct: 75 });
			expect(() => loadConfig({ ...env, CHATD_DISK_CLEAR_PCT: "85" })).toThrow("clear < warn < critical");
			expect(() => loadConfig({ ...env, CHATD_DISK_WARN_PCT: "ninety" })).toThrow("CHATD_DISK_WARN_PCT");
			expect(() => loadConfig({ ...env, CHATD_DISK_PATHS: "tmp" })).toThrow("absolute paths");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 90_000);

	it("the interval between passes is 10 minutes", () => {
		expect(DISK_PASS_MS).toBe(10 * 60 * 1000);
	});

	it("a pass runs at start, without waiting for the interval", async () => {
		// The interval is the production 10 minutes and no `disk` control line is sent: only the start's pass can post.
		await t.restart({ CHATD_DISK_PATHS: "/atstart", TEST_STATFS: JSON.stringify({ "/atstart": 85 }) });
		await until("the start's pass to post 80%", async () => (await crossings("/atstart")).length === 1);
		await t.restart({});
	}, 60_000);

	it("a pass runs on chatd's own timer", async () => {
		// A path no other row uses, so no stored level is in play; no `disk` control line is sent: only the start's pass and the timer run.
		await t.restart({ CHATD_DISK_PATHS: "/timer", TEST_STATFS: JSON.stringify({ "/timer": 85 }), TEST_DISK_PASS_MS: "300" });
		const posts = async () => (await crossings("/timer")).length;
		await until("the start's pass to post 80%", async () => (await posts()) === 1);
		expect(await t.control("statfs /timer 10")).toBe("statfs set");
		await until("the timer's pass to post the clear", async () => (await posts()) === 2);
		expect(await t.control("statfs /timer 93")).toBe("statfs set");
		await until("the timer's pass to post 90%", async () => (await posts()) === 3);
		await t.restart({});
	}, 60_000);

	it("a path whose statfs throws is logged and the other path still posts", async () => {
		await t.restart({ CHATD_DISK_PATHS: "/ok,/broken", TEST_STATFS: JSON.stringify({ "/ok": 10, "/broken": 10 }) });
		expect(await t.control("statfs-fail /broken")).toBe("statfs failing");
		await set("/ok", 85);
		expect(await crossings("/ok")).toHaveLength(1);
		expect(await crossings("/broken")).toHaveLength(0);
		expect(t.log()).toContain("statfs of /broken failed");
		await t.restart({});
	}, 60_000);

	it("a failed #ops post leaves the level unchanged, and the next pass retries the post", async () => {
		await t.restart({ CHATD_DISK_PATHS: "/failpost", TEST_STATFS: JSON.stringify({ "/failpost": 10 }) });
		const stored = async () => (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys())}/account_data/dev.pi.disk_alerts`, sys())).json["/failpost"];
		expect(await t.control("statfs /failpost 85")).toBe("statfs set");
		expect(await t.control("failops 1")).toBe("ops posts failing");
		expect(await t.control("disk")).toBe("disk done");
		expect(await crossings("/failpost")).toHaveLength(0);
		expect(await stored()).toBeUndefined();
		expect(t.log()).toContain("the post for /failpost failed");
		expect(await t.control("disk")).toBe("disk done");
		expect(await crossings("/failpost")).toHaveLength(1);
		expect(await stored()).toBe("warn");
		await t.restart({});
	}, 60_000);

	it("a stored level outside the table fails the start, naming it", async () => {
		await t.stop();
		const put = (content: unknown) => asCall(t, "PUT", `/_matrix/client/v3/user/${q(sys())}/account_data/dev.pi.disk_alerts`, sys(), content);
		const kept = (await asCall(t, "GET", `/_matrix/client/v3/user/${q(sys())}/account_data/dev.pi.disk_alerts`, sys())).json;
		expect((await put({ "/": "bogus" })).status).toBe(200);
		try {
			await expect(t.start()).rejects.toThrow('holds "bogus" for /, not a disk level');
		} finally {
			await t.kill();
			expect((await put(kept)).status).toBe(200);
		}
		await t.start();
	}, 60_000);

	it("a configured path whose statfs throws at start fails the start, naming the path", async () => {
		try {
			await expect(t.restart({ CHATD_DISK_PATHS: "/bad", TEST_STATFS_FAIL: JSON.stringify(["/bad"]) })).rejects.toThrow("statfs of /bad failed");
		} finally {
			await t.kill();
		}
		await t.start({});
	}, 60_000);
});

/** `DiskWatch` against a stub `Core`: the level of each configured path, and that a path without one is a failure. */
describe("DiskWatch units", () => {
	function stub(bfreeAvail: number) {
		const posts: string[] = [];
		const core = {
			systemUser: "@pi-system:x",
			config: { disk: { paths: ["/a"], warnPct: 80, criticalPct: 90, clearPct: 75 } },
			deps: { statfs: async () => ({ blocks: 1000, bfree: bfreeAvail, bavail: bfreeAvail }) },
			serial: <T>(_k: string, fn: () => Promise<T>) => fn(),
			hs: {
				accountData: async () => undefined,
				putAccountData: async () => {},
			},
		} as unknown as Core;
		const owned = { opsPost: async (text: string) => void posts.push(text) } as unknown as OwnedRooms;
		return { watch: new DiskWatch(core, owned), posts };
	}

	it("load gives each configured path the level ok, so the first reading above the warn threshold posts", async () => {
		const { watch, posts } = stub(151);
		await watch.load();
		expect(await watch.run(true)).toEqual([]);
		expect(posts).toHaveLength(1);
	});

	it("a path with no level is a failure, not a default", async () => {
		const { watch, posts } = stub(151);
		const failed = await watch.run(false);
		expect(failed).toHaveLength(1);
		expect(failed[0]).toContain("/a has no level");
		expect(posts).toEqual([]);
	});

	it("the percentage prints with one decimal, so it does not contradict the threshold beside it", async () => {
		// 849 of 1000 blocks used: 84.9%, which a rounded 85% would present as above a threshold it is under.
		const { watch, posts } = stub(151);
		await watch.load();
		await watch.run(true);
		expect(posts[0]).toContain("84.9% full");
	});
});
