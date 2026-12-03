/**
 * `docs/data/seat_burn.py --selftest`, run by pi-config's suite. The fixture cases
 * run against testdata/seat_burn/signature.json; the one live-table case reads
 * agents/*.md and settings.json. The row is the selftest's exit status.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");

// The child's ceiling; the row outlives it, so a child killed at the ceiling
// reports its own failure rather than the row's timeout.
const CHILD_TIMEOUT_MS = 120_000;
const ROW_TIMEOUT_MS = CHILD_TIMEOUT_MS + 30_000;

describe("seat_burn.py --selftest", () => {
	it("passes every fixture case and the live-table case", { timeout: ROW_TIMEOUT_MS }, () => {
		const r = spawnSync("python3", [join(REPO, "docs", "data", "seat_burn.py"), "--selftest"], {
			cwd: REPO,
			encoding: "utf8",
			timeout: CHILD_TIMEOUT_MS,
			env: childEnv(),
		});
		const failed = (r.stdout + r.stderr).split("\n").filter((line) => line.startsWith("FAIL"));
		expect({ status: r.status, failed }).toEqual({ status: 0, failed: [] });
	});
});
