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

function stub() {
	const invited: [string, string][] = [];
	const core = {
		hs: {
			resolveAlias: async (alias: string) => (alias.startsWith("#peers") ? PEERS : OTHER),
			joinedRooms: async () => [PEERS, OTHER],
			joinedMembers: async () => ({}),
			invite: async (_as: string, room: string, user: string) => void invited.push([room, user]),
			send: async () => "$sent",
		},
		config: { owner: `@scott:${SERVER}`, serverName: SERVER },
		peersRoom: PEERS,
		ownedAlias: (room: string) => (room === PEERS ? "peers" : undefined),
		peerNames: async () => new Map([["bob", BOB]]),
	} as unknown as Core;
	return { verbs: new Verbs(core, {} as never), invited };
}

describe("send and the #peers invite path", () => {
	it("a mention in #peers invites no one; a mention in another room invites the mentioned peer", async () => {
		const { verbs, invited } = stub();
		await verbs.send(reg, { to: "#peers", text: "hello @bob" });
		expect(invited).toEqual([]);
		await verbs.send(reg, { to: "#other", text: "hello @bob" });
		expect(invited).toEqual([[OTHER, BOB]]);
	});
});
