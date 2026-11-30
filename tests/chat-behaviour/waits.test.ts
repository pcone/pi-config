/**
 * Row provenance: `// inventory:` lines name the old suite's row, listed in
 * ~/Developer/notes/stage3/peer-link-rows.md.
 *
 * An unanswered reply request is a derived `peer` wait (decision
 * checkpoint/003; docs/design/checkpoint-waits.md). The checkpoint's reading of the wait
 * stays there; these rows pin the wait itself.
 *
 * The wait registry keeps one source per extension, the last registered, so
 * the waiting session connects last in every row.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { scrubSubagentEnv } from "../helpers/subagent-env.ts";
import { ADAPTERS } from "./adapters/index.ts";
import { type Bus, fresh, injectedWith, until } from "./bus.ts";

const restoreSubagentEnv = scrubSubagentEnv();
afterAll(restoreSubagentEnv);

for (const adapter of ADAPTERS) {
	describe(`${adapter.name}: reply waits`, () => {
		let bus: Bus;
		beforeAll(async () => {
			bus = await adapter.setup();
		}, 60_000);
		afterAll(async () => {
			await bus.dispose();
		});
		beforeEach(async () => {
			await bus.reset();
		});

		// inventory: checkpoint-waits.test.ts:583
		it("an unanswered expectReply is a wait naming the peer and the ask; the reply ends it", async () => {
			const bob = await bus.connect(fresh("bob"), "pi");
			const alice = await bus.connect(fresh("alice"), "pi");
			await bus.send(alice, bob.name, "which branch is main?", { expectReply: true });
			const [wait] = alice.waits();
			expect(wait.kind).toBe("peer");
			expect(wait.reason).toBe(`reply from ${bob.name} "which branch is main?"`);
			await injectedWith(bob, "which branch is main?");
			await bus.send(bob, alice.name, "main, and here is why");
			await injectedWith(alice, "main, and here is why");
			await until(() => (alice.waits().length === 0 ? true : undefined), 10_000, "the wait to end");
		}, 40_000);

		// 015/33 (owner 2026-11-28), replacing :617 and :663: a reply to the asking
		// event from anyone, or a DM from the target sent after it; a target's post
		// in a group room does not end the wait.
		it("015/33: a wait ends on a later DM from the target, not on its group-room post or another peer's DM", async () => {
			const claude = await bus.connect(crypto.randomUUID(), "claude");
			const bob = await bus.connect(fresh("bob"), "pi");
			const alice = await bus.connect(fresh("alice"), "pi");
			await bus.send(alice, claude.name, "which branch is main?", { expectReply: true });
			await bus.send(alice, claude.name, "and which is release?", { expectReply: true });
			expect(alice.waits()).toHaveLength(2);

			await bus.send(bob, alice.name, "unrelated question");
			await injectedWith(alice, "unrelated question");
			await bus.send(claude, "#peers", `@${alice.name} answering in the room`);
			await injectedWith(alice, "answering in the room");
			await Bun.sleep(300);
			expect(alice.waits()).toHaveLength(2);

			await bus.send(claude, alice.name, "main, and release-2");
			await injectedWith(alice, "main, and release-2");
			await until(() => (alice.waits().length === 0 ? true : undefined), 10_000, "both waits to end");
		}, 40_000);

		// inventory: checkpoint-waits.test.ts:689, reshaped by 015/47 (owner 2026-11-30): a reply stays in the
		// question's room, so a DM question answered in a room ends the wait through chatd's pointer DM.
		it("a DM question answered in a room ends the wait it names, through the pointer DM", async () => {
			const bob = await bus.connect(fresh("bob"), "pi");
			const alice = await bus.connect(fresh("alice"), "pi");
			await bus.send(alice, bob.name, "which branch, answer in #peers?", { expectReply: true });
			const ask = await bus.sentId(alice, bob.name);
			expect(alice.waits()).toHaveLength(1);
			await bus.send(bob, "#peers", "main, answered in the room", { replyTo: ask });
			await injectedWith(alice, "replied in #peers: https://matrix.to/#/");
			await until(() => (alice.waits().length === 0 ? true : undefined), 10_000, "the wait to end");
		}, 40_000);
	});
}
