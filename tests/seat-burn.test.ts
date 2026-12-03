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

// The child's ceiling, and a row deadline above it: a child killed at the
// ceiling reports its own failure rather than the row's timeout. The 30 s covers
// the SIGTERM and the child's report coming back.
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

	// The ordering is the mechanism: at or below the ceiling, a child killed at
	// its ceiling dies as the row's timeout and the row cannot say why. This reads
	// the constants, so a literal deadline on the row above is not observable here.
	it("the row deadline sits above the child's ceiling", () => {
		expect(ROW_TIMEOUT_MS).toBeGreaterThan(CHILD_TIMEOUT_MS);
	});
});
