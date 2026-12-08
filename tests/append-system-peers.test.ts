import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("the etiquette (015/46)", () => {
	it("APPEND_ORCHESTRATE § Peers carries the broadcast rules", () => {
		const text = readFileSync(join(import.meta.dir, "..", "APPEND_ORCHESTRATE.md"), "utf8");
		const peers = text.slice(text.indexOf("\n## Peers"), text.indexOf("\n## Subagents"));
		for (const phrase of [
			"disagree, correct, or add a fact nobody has posted",
			"bare acknowledgement",
			"looking into X, back in ~N min",
			"scribing",
			"2 messages to a thread between restarts",
			"keeps settled parts settled",
		]) expect(peers).toContain(phrase);
	});
});
