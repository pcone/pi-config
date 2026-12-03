/**
 * `tests/seat-burn.test.ts`'s row must carry its own deadline: bun's 5 s default
 * is shorter than the selftest's wall time on a loaded box (pi-config#34). This
 * runs that row under a runner default far below the child's floor (1.86 s CPU,
 * 2.0 s wall at light load), so only the row's own declaration keeps it alive.
 * The duration check keeps the pin from going quietly vacuous if the child gets
 * faster than the default: then the row would pass without a deadline of its own.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const RUNNER_DEFAULT_MS = 100;
const SPAWN_TIMEOUT_MS = 120_000;
const ROW_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 30_000;
const ROW = "seat_burn.py --selftest > passes every fixture case and the live-table case";

describe("seat-burn's row deadline", () => {
	it("the selftest row outlives a runner default below its child's floor", { timeout: ROW_TIMEOUT_MS }, () => {
		const r = spawnSync(process.execPath, ["test", "tests/seat-burn.test.ts", `--timeout=${RUNNER_DEFAULT_MS}`], {
			cwd: REPO,
			encoding: "utf8",
			timeout: SPAWN_TIMEOUT_MS,
			env: childEnv(),
		});
		const report = `${r.stdout ?? ""}${r.stderr ?? ""}`;
		expect(r.status).toBe(0);
		const rowLine = report.split("\n").find((line) => line.startsWith("(pass)") && line.includes(ROW));
		expect(rowLine).toBeDefined();
		const ranMs = Number(/\[(\d+(?:\.\d+)?)ms\]/.exec(rowLine ?? "")?.[1]);
		expect(ranMs).toBeGreaterThan(RUNNER_DEFAULT_MS);
	});
});
