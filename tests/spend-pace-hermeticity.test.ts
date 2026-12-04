/**
 * The spend pace's state dir in a test env is the preload's temp dir, never
 * under ~/.cache (tests/preload-subagent-roots.ts sets SPEND_PACE_DIR).
 */
import { describe, expect, it } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { spendPaceDir } from "../extensions/lib/spend-pace/index.ts";

describe("spend pace hermeticity", () => {
	it("the resolved state dir is the preload's temp dir, not under ~/.cache", () => {
		const dir = spendPaceDir();
		expect(dir).toBe(process.env.SPEND_PACE_DIR!);
		expect(dir.startsWith(join(homedir(), ".cache"))).toBe(false);
	});
});
