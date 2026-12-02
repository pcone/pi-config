/**
 * The session-log reader, run through `testdata/session_log/scan_driver.py`, which
 * spawns the real python3 over seat_burn's fixture cases. `scan_sessions.golden.json`
 * is the scan's output before the entry loop moved to docs/data/session_log.py; the
 * rows below pin the counters each fixture README names, so a change to the reader
 * shows here before it shows in a report.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const SESSION_LOG = join(REPO, "docs", "data", "testdata", "session_log");
const DRIVER = join(SESSION_LOG, "scan_driver.py");
const LOGS = join(REPO, "docs", "data", "testdata", "seat_burn", "logs");
const GOLDEN = JSON.parse(readFileSync(join(SESSION_LOG, "scan_sessions.golden.json"), "utf8"));
const SINCE = "2026-05-01";
const UNTIL = "2026-05-03";

type Scan = {
	recs: { inp: number; out: number; sid: string }[];
	counters: Record<string, number | Record<string, number>>;
};

function scan(dir: string): Scan {
	const r = spawnSync("python3", [DRIVER, dir, SINCE, UNTIL], {
		cwd: REPO,
		encoding: "utf8",
		timeout: 60_000,
		env: childEnv(),
	});
	expect({ status: r.status, stderr: r.stderr }).toEqual({ status: 0, stderr: "" });
	return JSON.parse(r.stdout);
}

describe("scan_sessions over seat_burn fixtures (R4)", () => {
	for (const name of ["case01", "case05", "case06", "case08"]) {
		it(`${name}: records and counters match the pre-extraction golden`, () => {
			expect(scan(join(LOGS, name))).toEqual(GOLDEN[name]);
		});
	}
});

describe("scan_sessions counters (R5)", () => {
	it("case05: a replayed entry id is counted once and its later copies are dropped", () => {
		const s = scan(join(LOGS, "case05"));
		expect(s.counters.dup_ids_dropped).toBe(3);
		expect(s.recs.map((r) => r.inp)).toEqual([100, 100]);
	});

	it("case08: unknown entry types are counted by type; missing usage is skipped and counted", () => {
		const s = scan(join(LOGS, "case08"));
		expect(s.counters.entries_by_type).toEqual({
			custom: 1,
			custom_message: 1,
			message: 6,
			session: 1,
			session_info: 1,
		});
		expect(s.counters.no_usage).toBe(2);
		expect(s.counters.no_total_tokens).toBe(1);
		expect(s.counters.bad_lines).toBeUndefined();
	});

	it("case01: a .pre- backup is skipped, not parsed, and its 999,999-token message is absent", () => {
		const s = scan(join(LOGS, "case01"));
		expect(s.counters.files_skipped_pre).toBe(1);
		expect(s.counters.files_scanned).toBe(1);
		expect(s.recs.some((r) => r.inp === 999_999)).toBe(false);
	});

	it("a line that is not JSON, or not an object, counts as a bad line and is no entry", () => {
		const dir = mkdtempSync(join(tmpdir(), "session-log-"));
		try {
			cpSync(join(LOGS, "case08"), dir, { recursive: true });
			const file = join(dir, "2026-05-01T14-00-00-000Z_aaaa0008-0000-0000-0000-000000000008.jsonl");
			appendFileSync(file, "{not json\n[1,2]\n");
			const s = scan(dir);
			expect(s.counters).toEqual({ ...GOLDEN.case08.counters, bad_lines: 2 });
			expect(s.recs).toEqual(GOLDEN.case08.recs);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
