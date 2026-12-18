/**
 * The spend pace's state dir in a test env is the preload's temp dir, never
 * under ~/.cache (tests/preload-subagent-roots.ts sets SPEND_PACE_DIR).
 */
import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spendPaceDir } from "../extensions/lib/spend-pace/index.ts";

describe("spend pace hermeticity", () => {
	it("the resolved state dir is the preload's temp dir, not under ~/.cache", () => {
		const dir = spendPaceDir();
		expect(dir).toBe(process.env.SPEND_PACE_DIR!);
		expect(dir.startsWith(join(homedir(), ".cache"))).toBe(false);
	});

	it("the spend-pace session helper's relative imports resolve", async () => {
		// Bun elides the unused helper import at runtime, so only a static walk catches the dead path.
		const file = join(import.meta.dir, "helpers", "spend-pace-session.ts");
		const source = await Bun.file(file).text();
		const unresolved = [...source.matchAll(/\bfrom\s+["'](\.\.?\/[^"']+)["']/g)]
			.map((m) => m[1]!)
			.filter((spec) => !existsSync(resolve(dirname(file), spec)));
		expect(unresolved).toEqual([]);
	});
});
