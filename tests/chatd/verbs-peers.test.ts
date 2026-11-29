/**
 * `send` to `#peers` against a stub `Core`: `ensurePeers` is the one path into
 * `#peers` (015/40), so a mention there invites no one, while a mention in any
 * other room still invites a `#peers` member who is not in it.
 */

import { describe, expect, it } from "bun:test";
import { Verbs } from "../../apps/chatd/verbs.ts";
import type { Core, Registration } from "../../apps/chatd/types.ts";

const SERVER = "test.local";
const PEERS = "!peers:test.local";
const OTHER = "!other:test.local";
const BOB = `@pi-bob:${SERVER}`;
const reg = { userId: `@pi-alice:${SERVER}`, peer: "alice" } as unknown as Registration;

function stub(room: { joined: string[]; alias: "peers" | "general" } | undefined = undefined) {
	const invited: [string, string][] = [];
	const core = {
		hs: {
			resolveAlias: async (alias: string) => (alias.startsWith("#peers") ? PEERS : OTHER),
			joinedRooms: async () => room?.joined ?? [PEERS, OTHER],
			joinedMembers: async () => ({}),
			invite: async (_as: string, room: string, user: string) => void invited.push([room, user]),
			send: async () => "$sent",
		},
		config: { owner: `@scott:${SERVER}`, serverName: SERVER },
		peersRoom: PEERS,
		ownedAlias: (id: string) => (room ? (id === (room.alias === "peers" ? PEERS : OTHER) ? room.alias : undefined) : id === PEERS ? "peers" : undefined),
		peerNames: async () => new Map([["bob", BOB]]),
	} as unknown as Core;
	return { verbs: new Verbs(core, { refuseBanned: async () => {} } as never), invited };
}

describe("a send by a session missing from a room every puppet is in", () => {
	for (const alias of ["peers", "general"] as const) {
		it(`#${alias}: a broken invariant, not a join by need`, async () => {
			const { verbs } = stub({ joined: [], alias });
			await expect(verbs.send(reg, { to: `#${alias}`, text: "hi" })).rejects.toThrow(`alice is not in #${alias}, which every puppet is in`);
		});
	}
});

describe("send and the #peers invite path", () => {
	it("a mention in #peers invites no one; a mention in another room invites the mentioned peer", async () => {
		const { verbs, invited } = stub();
		await verbs.send(reg, { to: "#peers", text: "hello @bob" });
		expect(invited).toEqual([]);
		await verbs.send(reg, { to: "#other", text: "hello @bob" });
		expect(invited).toEqual([[OTHER, BOB]]);
	});
});
