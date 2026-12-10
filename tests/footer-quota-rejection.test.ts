/**
 * A failed quota cycle must not end the process.
 *
 * `extensions/footer-session-id.ts` starts its cycle with `void refreshQuotaNow(…)` from a
 * timer and two handlers (the cycle is fire-and-forget by design), so a rejection from the
 * cycle is an unhandled rejection, and bun ends the process on one. A blank `SPEND_PACE_DIR`
 * is enough: the anchor's `mkdirSync` throws inside the cycle.
 *
 * The row runs the shape in a child because the failure mode *is* the process exiting.
 *
 * Failing pin for pi-config#49.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { childEnv } from "./helpers/subagent-env.ts";

const ROOT = path.resolve(import.meta.dir, "..");

describe("a failed quota cycle", () => {
	it("does not end the process with an unhandled rejection", () => {
		const script = `
			process.env.SPEND_PACE_DIR = "";
			const { refreshQuotaNow } = await import(${JSON.stringify(path.join(ROOT, "extensions/footer-session-id.ts"))});
			void refreshQuotaNow({ model: { provider: "opencode-go", id: "m" }, modelRegistry: { getApiKeyForProvider: async () => "k" } }, null);
			await Bun.sleep(300);
			console.log("still alive");
		`;
		const run = spawnSync(process.execPath, ["-e", script], {
			cwd: ROOT,
			env: childEnv({ HOME: "/tmp/footer-rejection-home" }),
			encoding: "utf8",
			timeout: 30_000,
		});
		expect(run.status, `child died: ${String(run.error)}\n${(run.stderr || "").slice(-600)}`).toBe(0);
		expect(run.stdout).toContain("still alive");
	}, 40_000);
});
