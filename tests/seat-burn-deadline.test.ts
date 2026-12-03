/**
 * `tests/seat-burn.test.ts`'s row must carry its own deadline: bun's 5 s default
 * is shorter than the selftest's wall time on a loaded box (pi-config#34). This
 * runs that row under a runner default below the child's CPU floor, so only the
 * row's own declaration keeps it alive.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");

describe("seat-burn's row deadline", () => {
	it("the selftest row outlives a runner default below its child's floor", { timeout: 120_000 }, () => {
		const r = spawnSync(process.execPath, ["test", "tests/seat-burn.test.ts", "--timeout=1500"], {
			cwd: REPO,
			encoding: "utf8",
			timeout: 120_000,
			env: childEnv(),
		});
		const report = `${r.stdout ?? ""}${r.stderr ?? ""}`;
		const failed = report.split("\n").filter((line) => line.includes("timed out") || line.startsWith("(fail)"));
		expect({ status: r.status, failed }).toEqual({ status: 0, failed: [] });
	});
});
