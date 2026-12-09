/**
 * The spend recorder's hook list (extensions/lib/spend-recorder.ts). The gate's hooks are
 * spend-pace.ts's, so the recorder registering a gate hook fails here.
 */
import { describe, expect, it } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { installRecorder } from "../extensions/lib/spend-recorder.ts";

/** A fake `pi`: records each `on` and `events.on` name, and calls nothing. */
function fakePi(): { pi: ExtensionAPI; hooks: string[]; events: string[] } {
	const hooks: string[] = [];
	const events: string[] = [];
	const pi = {
		on: (name: string) => {
			hooks.push(name);
		},
		events: {
			on: (name: string) => {
				events.push(name);
			},
		},
	};
	return { pi: pi as unknown as ExtensionAPI, hooks, events };
}

describe("the spend recorder's hook list", () => {
	it("registers exactly its hooks and the fleet compaction event, and exports scanWarm and the input class", () => {
		const { pi, hooks, events } = fakePi();
		const handle = installRecorder(pi, () => undefined);
		expect([...hooks].sort()).toEqual(
			["agent_settled", "agent_start", "input", "message_end", "session_shutdown", "session_start", "session_tree"].sort(),
		);
		expect(events).toEqual([FLEET_COMPACTION_EVENT]);
		expect(typeof handle.scanWarm).toBe("function");
		expect(handle.inputClass()).toBe("seat");
	});
});
