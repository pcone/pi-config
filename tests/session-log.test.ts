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
import { basename, join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const SESSION_LOG = join(REPO, "docs", "data", "testdata", "session_log");
const DRIVER = join(SESSION_LOG, "scan_driver.py");
const ITER_DRIVER = join(SESSION_LOG, "iter_driver.py");
const SEAT_BURN = join(REPO, "docs", "data", "seat_burn.py");
const META = join(REPO, "docs", "data", "testdata", "seat_burn", "meta");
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

/** `[sid, file, entry type, entry id, line]`; type and id are null for a bad line. */
type Iter = { entries: [string, string, string | null, string | null, number][]; counters: Record<string, unknown> };

function iterate(dir: string): Iter {
	const r = spawnSync("python3", [ITER_DRIVER, dir], {
		cwd: REPO,
		encoding: "utf8",
		timeout: 60_000,
		env: childEnv(),
	});
	expect({ status: r.status, stderr: r.stderr }).toEqual({ status: 0, stderr: "" });
	return JSON.parse(r.stdout);
}

/** The counters `iter_entries` owns, as scan_sessions recorded them. */
const ITER_COUNTERS = ["bad_lines", "dup_ids_dropped", "entries_by_type", "files_scanned", "files_skipped_pre", "files_unreadable"];

function iterCounters(scanCounters: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(ITER_COUNTERS.filter((k) => k in scanCounters).map((k) => [k, scanCounters[k]]));
}

describe("iter_entries (R5)", () => {
	it("case05: each replayed assistant id is yielded once, the later copies counted as dropped", () => {
		const it5 = iterate(join(LOGS, "case05"));
		const ids = it5.entries.filter((e) => e[2] === "message").map((e) => e[3]);
		expect(ids).toEqual(["dup-a", "dup-b"]);
		expect(it5.counters.dup_ids_dropped).toBe(3);
		expect(it5.counters).toEqual(iterCounters(GOLDEN.case05.counters));
	});

	it("case08: unknown entry types are yielded and counted as scan_sessions counted them", () => {
		const it8 = iterate(join(LOGS, "case08"));
		const types = it8.entries.map((e) => e[2]);
		expect(types).toContain("custom");
		expect(types).toContain("custom_message");
		expect(types).toContain("session_info");
		expect(it8.counters).toEqual(iterCounters(GOLDEN.case08.counters));
	});

	it("case01: a .pre- backup yields nothing and is counted as skipped", () => {
		const it1 = iterate(join(LOGS, "case01"));
		expect(it1.counters.files_skipped_pre).toBe(1);
		expect(it1.entries.some((e) => e[1].includes(".pre-"))).toBe(false);
	});

	it("a bad line is counted as bad and yields an entry with no type or id, at its line number", () => {
		const dir = mkdtempSync(join(tmpdir(), "session-log-"));
		try {
			cpSync(join(LOGS, "case08"), dir, { recursive: true });
			const file = join(dir, "2026-05-01T14-00-00-000Z_aaaa0008-0000-0000-0000-000000000008.jsonl");
			const before = readFileSync(file, "utf8").split("\n").length - 1;
			appendFileSync(file, "{not json\n[1,2]\n");
			const withBad = iterate(dir);
			const clean = iterate(join(LOGS, "case08"));
			expect(withBad.counters).toEqual({ ...clean.counters, bad_lines: 2 });
			expect(withBad.entries.filter((e) => e[2] !== null)).toEqual(clean.entries);
			expect(withBad.entries.filter((e) => e[2] === null).map((e) => [e[1], e[3], e[4]])).toEqual([
				[basename(file), null, before + 1],
				[basename(file), null, before + 2],
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("chat_turns.py --selftest (R6 to R15)", () => {
	it("passes every fixture row", () => {
		const r = spawnSync("python3", [join(REPO, "docs", "data", "chat_turns.py"), "--selftest"], {
			cwd: REPO,
			encoding: "utf8",
			timeout: 60_000,
			env: childEnv(),
		});
		const failed = (r.stdout + r.stderr).split("\n").filter((line) => line.startsWith("FAIL"));
		expect({ status: r.status, failed }).toEqual({ status: 0, failed: [] });
	});
});

type Report = { data_quality: { bad_lines: number; messages_without_usage: number; entries_by_type: Record<string, number> } } & Record<string, unknown>;

function seatBurn(sessions: string): Report {
	const r = spawnSync("python3", [SEAT_BURN, "--sessions-dir", sessions, "--meta-dir", META, "--since", SINCE, "--until", UNTIL, "--json"], {
		cwd: REPO,
		encoding: "utf8",
		timeout: 120_000,
		env: childEnv(),
	});
	expect({ status: r.status, stderr: r.stderr }).toEqual({ status: 0, stderr: "" });
	return JSON.parse(r.stdout);
}

/** The report with the one counter a chat entry may move taken out. */
function withoutCustom(rep: Report): Report {
	const copy = structuredClone(rep);
	delete copy.data_quality.entries_by_type.custom;
	return copy;
}

describe("seat_burn over chat entries (R27)", () => {
	it("chat-injection and chat-broadcast entries move only entries_by_type.custom, by their count", () => {
		const dir = mkdtempSync(join(tmpdir(), "session-log-r27-"));
		try {
			cpSync(LOGS, join(dir, "logs"), { recursive: true });
			const base = seatBurn(join(dir, "logs"));
			const added = [
				{ type: "custom", customType: "chat-injection", id: "ci-r27-1", timestamp: "2026-05-01T02:30:00.000Z",
					data: { events: [{ id: "ev-r27-1", from: "owner", room: "owner", kind: "direct", dm: true }], delivery: "direct" } },
				{ type: "custom", customType: "chat-injection", id: "ci-r27-2", timestamp: "2026-05-01T02:31:00.000Z",
					data: { events: [{ id: "ev-r27-2", from: "scout", room: "general", kind: "room", dm: false }], delivery: "group" } },
				{ type: "custom", customType: "chat-broadcast", id: "cb-r27-1", timestamp: "2026-05-01T02:31:00.000Z",
					data: { room_id: "!r27:example.invalid", thread: null, events: ["ev-r27-2"], replied: false } },
			];
			appendFileSync(join(dir, "logs", "case01", "2026-05-01T02-00-00-000Z_aaaa0001-0000-0000-0000-000000000001.jsonl"),
				added.map((e) => `${JSON.stringify(e)}\n`).join(""));
			const after = seatBurn(join(dir, "logs"));
			expect(after.seats).toEqual(base.seats);
			expect(after.models).toEqual(base.models);
			expect(after.totals).toEqual(base.totals);
			expect(after.data_quality.messages_without_usage).toBe(base.data_quality.messages_without_usage);
			expect(after.data_quality.bad_lines).toBe(base.data_quality.bad_lines);
			expect(after.data_quality.entries_by_type.custom - base.data_quality.entries_by_type.custom).toBe(added.length);
			expect(withoutCustom(after)).toEqual(withoutCustom(base));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
