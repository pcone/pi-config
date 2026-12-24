/**
 * Pins pi-config#74: the footer quota key memo is keyed by provider alone, so
 * a key resolved through one model registry answers another registry's lookup
 * for the same provider name. That makes the full suite red: an earlier file
 * (tests/spend-pace-footer.test.ts) resolves `openai` to a key, and
 * tests/spend-pace-estimate.test.ts's no-key row never reaches its stub and
 * sees a spend snapshot instead of undefined.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedQuotaSnapshot, refreshQuotaNow } from "../extensions/footer-session-id.ts";

import { planStateDir, writeAnchor } from "../extensions/lib/spend-pace/index.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "quota-key-leak-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

describe("the footer quota key memo across model registries", () => {
	it("a key memoised through one registry does not stand in for another registry's no-key lookup", async () => {
		const dir = tempDir();
		const saved = process.env.SPEND_PACE_DIR;
		process.env.SPEND_PACE_DIR = dir;
		writeAnchor(planStateDir(dir, "openai"), {
			at: Date.now(),
			weekly: { percent: 40, resetsAtMs: Date.now() + 3 * 86_400_000 },
		});
		try {
			// An earlier test file's openai row: its registry returns a key.
			await refreshQuotaNow(
				{ model: { provider: "openai", id: "astra-1" }, modelRegistry: { getApiKeyForProvider: async () => "key" } } as any,
				undefined,
			);
			// This row's registry has no key; it must be asked, and no row may remain.
			let lookups = 0;
			await refreshQuotaNow(
				{
					model: { provider: "openai", id: "astra-1" },
					modelRegistry: {
						getApiKeyForProvider: async () => {
							lookups += 1;
							return undefined;
						},
					},
				} as any,
				undefined,
			);
			expect(lookups).toBe(1);
			expect(cachedQuotaSnapshot()).toBeUndefined();
		} finally {
			if (saved === undefined) delete process.env.SPEND_PACE_DIR;
			else process.env.SPEND_PACE_DIR = saved;
		}
	});
});
