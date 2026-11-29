/**
 * `OwnedRooms` against a stub `Core`: the paths of `undoRemoval` that need a
 * failing homeserver or a member event no real removal produces (015/41).
 */

import { describe, expect, it } from "bun:test";
import type { MatrixEvent } from "../../apps/chatd/matrix.ts";
import { OwnedRooms } from "../../apps/chatd/owned.ts";
import { type Core, FINISH_REASON } from "../../apps/chatd/types.ts";

const SERVER = "test.local";
const SYSTEM = `@pi-system:${SERVER}`;
const OWNER = `@scott:${SERVER}`;
const PUPPET = `@pi-puppet:${SERVER}`;

/**
 * A Core whose homeserver records the calls `ensurePeers` makes; `failEnsure` makes its first read throw, and `failAlert` makes the post to `#ops` throw.
 * `bannedRooms` makes the member read of those rooms `ban`; `did` records each invite, join and unban with its room, and `posts` each `#ops` body.
 */
function stubCore(opts: { failEnsure?: boolean; failAlert?: boolean; failFor?: string; failMembers?: boolean; state?: string; bannedRooms?: string[]; members?: Record<string, { membership: string; sender: string; reason?: string }> } = {}) {
	const calls: string[] = [];
	const logs: string[] = [];
	const did: string[] = [];
	const posts: string[] = [];
	const hs = {
		stateEvent: async (_as: string, room: string, _type: string, user: string) => {
			calls.push(`state ${user}`);
			if (opts.failEnsure || user === opts.failFor) throw new Error("homeserver down");
			return { membership: opts.bannedRooms?.includes(room) ? "ban" : (opts.state ?? "leave") };
		},
		memberships: async () => {
			if (opts.failMembers) throw new Error("members down");
			return opts.members ?? {};
		},
		invite: async (_as: string, room: string) => {
			calls.push("invite");
			did.push(`invite ${room}`);
		},
		join: async (_user: string, room: string) => {
			calls.push("join");
			did.push(`join ${room}`);
		},
		unban: async (_as: string, room: string) => {
			calls.push("unban");
			did.push(`unban ${room}`);
		},
		// The only send is the alert to `#ops`.
		send: async (_as: string, _room: string, content: { body: string }) => {
			calls.push("alert");
			posts.push(content.body);
			if (opts.failAlert) throw new Error("no ops post");
		},
	};
	const core = {
		hs,
		config: { owner: OWNER, serverName: SERVER },
		systemUser: SYSTEM,
		peersRoom: "!peers:test.local",
		log: (line: string) => logs.push(line),
		serial: <T>(_key: string, fn: () => Promise<T>) => fn(),
		roomId: (alias: string) => `!${alias}:test.local`,
		ownedAlias: (room: string) => room.replace(/^!/, "").split(":")[0],
		senderLabel: (id: string) => id,
		deps: {},
	} as unknown as Core;
	return { owned: new OwnedRooms(core), calls, logs, did, posts };
}

const member = (user: string, membership: string, sender: string, reason?: string): MatrixEvent =>
	({ event_id: "$e", room_id: "!peers:test.local", sender, type: "m.room.member", state_key: user, origin_server_ts: 1, content: { membership, ...(reason ? { reason } : {}) } }) as MatrixEvent;

describe("OwnedRooms.undoRemoval", () => {
	it("a failed rejoin whose alert also fails is logged and does not throw", async () => {
		const { owned, calls, logs } = stubCore({ failEnsure: true, failAlert: true });
		await owned.undoRemoval(member(PUPPET, "leave", OWNER));
		expect(calls).toEqual([`state ${PUPPET}`, "alert"]);
		expect(logs.some((l) => l.includes("could not put") && l.includes("homeserver down"))).toBe(true);
		expect(logs.some((l) => l.includes("could not alert #ops") && l.includes("no ops post"))).toBe(true);
	});

	it("a leave carrying the finish reason is a finish whether `@pi-system` kicked or the puppet left itself; any other leave is undone", async () => {
		for (const sender of [SYSTEM, PUPPET]) {
			const { owned, calls } = stubCore();
			await owned.undoRemoval(member(PUPPET, "leave", sender, FINISH_REASON));
			expect(calls).toEqual([]);
		}
		for (const [sender, reason] of [[PUPPET, undefined], [OWNER, FINISH_REASON], [SYSTEM, "other"]] as const) {
			const { owned, calls } = stubCore();
			await owned.undoRemoval(member(PUPPET, "leave", sender, reason));
			expect(calls).toEqual([`state ${PUPPET}`, "invite", "join"]);
		}
	});
});

describe("OwnedRooms.undoRemoval of the owner", () => {
	it("an owner banned from #peers while chatd runs is unbanned and re-invited, not joined; his leave is re-invited", async () => {
		const banned = stubCore({ state: "ban" });
		await banned.owned.undoRemoval(member(OWNER, "ban", SYSTEM));
		expect(banned.calls).toEqual([`state ${OWNER}`, "unban", "invite"]);
		const left = stubCore();
		await left.owned.undoRemoval(member(OWNER, "leave", OWNER));
		expect(left.calls).toEqual([`state ${OWNER}`, "invite"]);
	});
});

describe("OwnedRooms.reconcilePeers", () => {
	it("chatd does not start when the member list of #peers cannot be read, and says why", async () => {
		const { owned } = stubCore({ failMembers: true });
		await expect(owned.reconcilePeers()).rejects.toThrow("chatd cannot start: the member list of #peers could not be read: members down");
	});

	it("a puppet whose rejoin fails is alerted and skipped, and the next one is still put back", async () => {
		const other = `@pi-other:${SERVER}`;
		const members = { [PUPPET]: { membership: "leave", sender: PUPPET }, [other]: { membership: "leave", sender: other } };
		const { owned, calls, logs } = stubCore({ members, failFor: PUPPET });
		await owned.reconcilePeers();
		expect(calls).toEqual([`state ${PUPPET}`, "alert", `state ${other}`, "invite", "join"]);
		expect(logs.some((l) => l.includes(PUPPET) && l.includes("at start") && l.includes("homeserver down"))).toBe(true);
	});
});

describe("OwnedRooms.ensurePuppet", () => {
	it("a hello lifts a ban in #peers, and leaves a ban in #general in place and tells #ops", async () => {
		const { owned, did, posts } = stubCore({ bannedRooms: ["!peers:test.local", "!general:test.local"] });
		await owned.ensurePuppet(PUPPET);
		expect(did).toEqual(["unban !peers:test.local", "invite !peers:test.local", "join !peers:test.local"]);
		expect(posts).toEqual([`${PUPPET} is banned from #general, so its hello did not put it back there (only the owner, or whoever banned it, lifts a ban).`]);
	});
});
