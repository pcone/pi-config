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

describe("seat_burn.py --selftest", () => {
	it("passes every fixture case and the live-table case", () => {
		const r = spawnSync("python3", [join(REPO, "docs", "data", "seat_burn.py"), "--selftest"], {
			cwd: REPO,
			encoding: "utf8",
			timeout: 120_000,
			env: childEnv(),
		});
		const failed = (r.stdout + r.stderr).split("\n").filter((line) => line.startsWith("FAIL"));
		expect({ status: r.status, failed }).toEqual({ status: 0, failed: [] });
	});
});
