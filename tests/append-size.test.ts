/**
 * Size ceiling on the global instruction files (WO-append-system-split stage 3,
 * owner 2026-12-08). Each ceiling is the post-trim size plus 10%. To raise one,
 * change it here in its own visible commit; trimming is the first answer.
 *
 * Run: bun test tests/append-size.test.ts
 */
import { describe, expect, it } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

// Post-trim sizes at dbd01b7: 26,628 and 11,327 bytes. APPEND_ORCHESTRATE raised to 12,935 + 10%
// for the measure-first rule (owner 2026-12-14: "would rather raise the length limit than cut important info").
const CEILING_BYTES: Record<string, number> = {
	"APPEND_SYSTEM.md": 29_291,
	"APPEND_ORCHESTRATE.md": 14_228,
};

describe("global instruction files stay under their size ceiling", () => {
	it.each(Object.entries(CEILING_BYTES))("%s is at most %d bytes", (file, ceiling) => {
		expect(statSync(join(ROOT, file)).size).toBeLessThanOrEqual(ceiling);
	});
});
