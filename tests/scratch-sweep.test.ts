/**
 * bin/scratch-sweep: removes the top-level entries of the heavy scratch dir whose
 * mtime is over 24 h old. Design: README.md § heavy.slice.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const SWEEP = join(import.meta.dir, "..", "bin", "scratch-sweep");
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

function ageHours(path: string, hours: number): void {
	const t = (Date.now() - hours * 3600_000) / 1000;
	utimesSync(path, t, t);
}

describe("bin/scratch-sweep — age rule", () => {
	it("removes an entry 25 h old and keeps one 1 h old", () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "scratch");
		mkdirSync(join(scratch, "old-dir"), { recursive: true });
		writeFileSync(join(scratch, "old-dir", "f"), "x");
		writeFileSync(join(scratch, "old-file"), "x");
		mkdirSync(join(scratch, "new-dir"));
		writeFileSync(join(scratch, "new-file"), "x");
		ageHours(join(scratch, "old-dir"), 25);
		ageHours(join(scratch, "old-file"), 25);
		ageHours(join(scratch, "new-dir"), 1);
		ageHours(join(scratch, "new-file"), 1);
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: childEnv({ HEAVY_SCRATCH: scratch }) });
		expect(r.status).toBe(0);
		expect(existsSync(join(scratch, "old-dir"))).toBe(false);
		expect(existsSync(join(scratch, "old-file"))).toBe(false);
		expect(existsSync(join(scratch, "new-dir"))).toBe(true);
		expect(existsSync(join(scratch, "new-file"))).toBe(true);
	}, 20_000);

	it("says so and exits 0 when the scratch dir is missing", () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "sweep-test-")));
		roots.push(root);
		const scratch = join(root, "absent");
		const r = spawnSync(SWEEP, [], { encoding: "utf-8", env: childEnv({ HEAVY_SCRATCH: scratch }) });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain(`${scratch} does not exist; nothing to sweep`);
	}, 20_000);
});
