/**
 * Spend pace core (WO-rate-gate § Spend pace). Rows 1 to 5 of the S1 plan
 * (~/Developer/notes/spend-pace/plan.md § 4). The concurrency rows spawn
 * `bun -e` children, never pi, and work in temp dirs.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ANCHOR_MAX_AGE_MS,
	admit,
	anchorIsStale,
	dayAllowance,
	daysLeft,
	limitsFor,
	DAY_MS,
	Ledger,
	paceDayStart,
	periodDays,
	type Anchor,
	type PaceState,
	recordSpend,
	readAnchor,
	readLift,
	refreshAnchor,
	openDay,
	windowPercent,
	writeAnchor,
	writeLift,
} from "../extensions/lib/spend-pace/index.ts";

import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { installRecorder } from "../extensions/lib/spend-recorder.ts";

const LEDGER_MODULE = new URL("../extensions/lib/spend-pace/ledger.ts", import.meta.url).pathname;
const STATE_MODULE = new URL("../extensions/lib/spend-pace/state.ts", import.meta.url).pathname;

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-core-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const DAY0 = Date.parse("2026-12-04T00:00:00Z");
const RESETS = Date.parse("2026-12-16T21:19:11Z");
const NOW = Date.parse("2026-12-04T10:00:00Z");

/** A UUID-shaped session id, as a pi session has (docs/design/spend-pace.md § Ledger). */
const SID = "5f1c9b2e-7a3d-4c8e-9b1f-0a2d3e4f5a6b";
const SEAT = "fixture-seat";

describe("row 1: allowance, in percent of the month", () => {
	it("surplus case: the worked example, 2026-12-04, is 4.0 percent", () => {
		// 52 percent used so R=48, d=13 days left, L=30 real days.
		const got = dayAllowance({ periodDays: periodDays(RESETS), daysLeft: daysLeft(NOW, RESETS), remaining: 48 });
		expect(periodDays(RESETS)).toBe(30);
		expect(daysLeft(NOW, RESETS)).toBe(13);
		expect(got).toBeCloseTo(4.0, 6);
	});

	it("no-surplus case: remaining over days left (R=40, d=13, L=30 gives 3.0769)", () => {
		expect(dayAllowance({ periodDays: 30, daysLeft: 13, remaining: 40 })).toBeCloseTo(3.0769, 4);
	});

	it("continuity at surplus 0: R = 100*d/L gives 100/L", () => {
		const R = (100 * 13) / 30;
		expect(dayAllowance({ periodDays: 30, daysLeft: 13, remaining: R })).toBeCloseTo(3.3333, 4);
	});

	it("last day of the period (d=1) pays what is left", () => {
		expect(dayAllowance({ periodDays: 30, daysLeft: 1, remaining: 2.5 })).toBeCloseTo(2.5, 9);
	});

	it("first day of the period (d=L, R=100) is 100/L", () => {
		expect(dayAllowance({ periodDays: 30, daysLeft: 30, remaining: 100 })).toBeCloseTo(3.3333, 4);
	});

	it("L=28 and L=31 come from the renewal instant, not a literal 30", () => {
		expect(periodDays(Date.parse("2027-03-01T00:00:00Z"))).toBe(28);
		expect(periodDays(Date.parse("2026-08-01T00:00:00Z"))).toBe(31);
		// L=28, d=14, R=55: even 50, surplus 5: 100/28 + 5/7 = 4.2857
		expect(dayAllowance({ periodDays: 28, daysLeft: 14, remaining: 55 })).toBeCloseTo(4.2857, 4);
		// L=31, d=15, R=60: even 48.387, surplus 11.613: 100/31 + 11.613/7 = 4.8848
		expect(dayAllowance({ periodDays: 31, daysLeft: 15, remaining: 60 })).toBeCloseTo(4.8848, 4);
	});

	it("a period with no day left is an error, not an allowance", () => {
		expect(() => dayAllowance({ periodDays: 30, daysLeft: 0, remaining: 5 })).toThrow("0 days left");
	});
});

const FULL_USAGE = {
	rolling: { percent: 1, resetsAtMs: Date.parse("2026-12-04T15:00:00Z") },
	weekly: { percent: 17, resetsAtMs: Date.parse("2026-12-10T00:00:00Z") },
	monthly: { percent: 52, resetsAtMs: RESETS },
};

describe("the pace day starts at the renewal's time of day", () => {
	const R = Date.parse("2026-12-16T21:19:00Z");
	it("21:18:59.999 belongs to the pace day that began the day before at 21:19", () => {
		expect(paceDayStart(Date.parse("2026-12-15T21:18:59.999Z"), R)).toBe(Date.parse("2026-12-14T21:19:00.000Z"));
	});

	it("21:19:00.000 starts a pace day", () => {
		expect(paceDayStart(Date.parse("2026-12-15T21:19:00.000Z"), R)).toBe(Date.parse("2026-12-15T21:19:00.000Z"));
	});

	it("03:00 belongs to the pace day that began at 21:19 on the previous date", () => {
		expect(paceDayStart(Date.parse("2026-12-15T03:00:00Z"), R)).toBe(Date.parse("2026-12-14T21:19:00.000Z"));
	});

	it("daysLeft is exact across the day roll", () => {
		expect(daysLeft(Date.parse("2026-12-15T21:18:59.999Z"), R)).toBe(2);
		expect(daysLeft(Date.parse("2026-12-15T21:19:00Z"), R)).toBe(1);
	});
});

describe("row 2: windowPercent and the anchor", () => {
	const T = NOW;
	const anchor: Anchor = {
		at: T,
		rolling: { percent: 12, resetsAtMs: T + 3_600_000 },
		weekly: { percent: 17, resetsAtMs: T + 86_400_000 },
		monthly: { percent: 52, resetsAtMs: RESETS },
	};

	it("while the window runs it is the endpoint's percent, unchanged by the passing of time", () => {
		expect(windowPercent("monthly", anchor, T)).toBe(52);
		expect(windowPercent("monthly", anchor, T + 120_000)).toBe(52);
		expect(windowPercent("rolling", anchor, T + 3_599_999)).toBe(12);
	});

	it("at and after the window's reset the reading predates it: nothing used since", () => {
		expect(windowPercent("rolling", anchor, T + 3_600_000)).toBe(0);
		expect(windowPercent("weekly", anchor, T + 86_400_001)).toBe(0);
	});

	it("a window the anchor lacks is an error", () => {
		expect(() => windowPercent("weekly", { at: T, monthly: anchor.monthly }, T)).toThrow("no weekly window");
	});

	it("an anchor is refreshed only past 60 s: exactly 60 s is served without a fetch", async () => {
		expect(anchorIsStale(anchor, T + 60_000)).toBe(false);
		expect(anchorIsStale(anchor, T + 60_001)).toBe(true);
		const dir = tempDir();
		let fetches = 0;
		const fetchUsage = async () => {
			fetches += 1;
			return { ...FULL_USAGE };
		};
		await refreshAnchor(dir, T, fetchUsage);
		expect(fetches).toBe(1);
		await refreshAnchor(dir, T + 30_000, fetchUsage);
		await refreshAnchor(dir, T + 60_000, fetchUsage);
		expect(fetches).toBe(1);
		await refreshAnchor(dir, T + 60_001, fetchUsage);
		expect(fetches).toBe(2);
	});

	it("a failed fetch serves the stored anchor within 5 min, and names why past it", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, T, async () => ({ ...FULL_USAGE }));
		const failed = async () => undefined;
		expect(await refreshAnchor(dir, T + 4 * 60_000, failed)).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: T } });
		expect(await refreshAnchor(dir, T + ANCHOR_MAX_AGE_MS, failed)).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: T } });
		expect(await refreshAnchor(dir, T + ANCHOR_MAX_AGE_MS + 1, failed)).toEqual({
			armed: false,
			why: "no reading within 5 min",
		});
	});

	it("no stored anchor and a failed fetch is unarmed: never fetched", async () => {
		expect(await refreshAnchor(tempDir(), T, async () => undefined)).toEqual({ armed: false, why: "never fetched" });
	});

	it("an incomplete reading is not stored and is unarmed when no anchor is held", async () => {
		const dir = tempDir();
		const incomplete = async () => ({ monthly: { percent: 60, resetsAtMs: RESETS } });
		expect(await refreshAnchor(dir, T, incomplete)).toEqual({ armed: false, why: "incomplete reading" });
		expect(readAnchor(dir)).toBeUndefined();

		// A reading is shared for 60 s, so the complete one is asked for a minute later.
		await refreshAnchor(dir, T + 61_000, async () => ({ ...FULL_USAGE }));
		expect(readAnchor(dir)).toEqual({ ...FULL_USAGE, at: T + 61_000 });
		expect(await refreshAnchor(dir, T + 122_000, incomplete)).toEqual({
			armed: true,
			anchor: { ...FULL_USAGE, at: T + 61_000 },
		});
		expect(readAnchor(dir)).toEqual({ ...FULL_USAGE, at: T + 61_000 });
	});
});

describe("row 2b: one fetch across processes", () => {
	const ANCHOR_MODULE = new URL("../extensions/lib/spend-pace/anchor.ts", import.meta.url).pathname;

	/** A child that reads the anchor through `refreshAnchor` with a fetch that takes 400 ms and counts itself. */
	function child(dir: string, countFile: string, now: number, usageJson: string) {
		const code = `
			const { refreshAnchor } = await import(${JSON.stringify(ANCHOR_MODULE)});
			const { appendFileSync } = await import("node:fs");
			const read = await refreshAnchor(${JSON.stringify(dir)}, ${now}, async () => {
				appendFileSync(${JSON.stringify(countFile)}, "x\\n");
				await new Promise((r) => setTimeout(r, 400));
				return ${usageJson};
			});
			console.log(JSON.stringify(read));`;
		return Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "pipe", stderr: "pipe" });
	}

	it("four processes that find the anchor stale make one fetch between them, and all arm on it", async () => {
		const dir = tempDir();
		const countFile = join(dir, "fetches");
		const kids = Array.from({ length: 4 }, () => child(dir, countFile, NOW, JSON.stringify(FULL_USAGE)));
		const reads = await Promise.all(
			kids.map(async (p) => {
				const err = await new Response(p.stderr).text();
				expect(await p.exited).toBe(0);
				expect(err).toBe("");
				return JSON.parse(await new Response(p.stdout).text());
			}),
		);
		expect(readFileSync(countFile, "utf8").split("\n").filter(Boolean).length).toBe(1);
		for (const r of reads) expect(r).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: NOW } });
		expect(existsSync(join(dir, "fetch.lock"))).toBe(false);
		expect(readFileSync(join(dir, "anchor-history.jsonl"), "utf8").split("\n").filter(Boolean).length).toBe(1);
	});

	it("a lock left by a dead process is broken, and the fetch goes ahead", async () => {
		const dir = tempDir();
		const dead = Bun.spawn([process.execPath, "-e", "0"], { env: process.env });
		await dead.exited;
		writeFileSync(join(dir, "fetch.lock"), String(dead.pid));
		let fetches = 0;
		const read = await refreshAnchor(dir, NOW, async () => {
			fetches += 1;
			return { ...FULL_USAGE };
		});
		expect(fetches).toBe(1);
		expect(read).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: NOW } });
		expect(existsSync(join(dir, "fetch.lock"))).toBe(false);
	});
});

describe("row 2c: a lock whose owner never wrote its pid", () => {
	/** A directory holding an empty `fetch.lock`, and the lock's mtime. */
	function unwrittenLock(): { dir: string; mtime: number } {
		const dir = tempDir();
		writeFileSync(join(dir, "fetch.lock"), "");
		return { dir, mtime: statSync(join(dir, "fetch.lock")).mtimeMs };
	}

	it("is respected while young: no fetch, and no reading to take", async () => {
		const { dir, mtime } = unwrittenLock();
		let fetches = 0;
		const read = await refreshAnchor(dir, mtime + 29_000, async () => {
			fetches += 1;
			return { ...FULL_USAGE };
		});
		expect(read).toEqual({ armed: false, why: "never fetched" });
		expect(fetches).toBe(0);
	}, 30_000);

	it("is broken once older than 30 s, and the fetch goes ahead", async () => {
		const { dir, mtime } = unwrittenLock();
		let fetches = 0;
		const read = await refreshAnchor(dir, mtime + 31_000, async () => {
			fetches += 1;
			return { ...FULL_USAGE };
		});
		expect(read).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: mtime + 31_000 } });
		expect(fetches).toBe(1);
	});
});

describe("row 2d: a waiter and the lock", () => {
	/** A child that holds nothing: it only has a pid for a lock to name. */
	function lockOwner() {
		return Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { env: childEnv(), stdout: "ignore", stderr: "ignore" });
	}

	it("a waiter whose holder dies while it waits breaks the lock and fetches at once", async () => {
		const dir = tempDir();
		const owner = lockOwner();
		writeFileSync(join(dir, "fetch.lock"), String(owner.pid));
		let fetches = 0;
		const started = Date.now();
		const read = refreshAnchor(dir, NOW, async () => {
			fetches += 1;
			return { ...FULL_USAGE };
		});
		await new Promise((r) => setTimeout(r, 300));
		expect(fetches).toBe(0);
		owner.kill();
		await owner.exited;
		expect(await read).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: NOW } });
		expect(fetches).toBe(1);
		// The polls run 10 s; breaking the lock took one of them.
		expect(Date.now() - started).toBeLessThan(5_000);
	});

	it("a process that takes the lock looks at the stored anchor first, and uses a peer's fresh one", async () => {
		const dir = tempDir();
		const owner = lockOwner();
		writeFileSync(join(dir, "fetch.lock"), String(owner.pid));
		let fetches = 0;
		const read = refreshAnchor(dir, NOW, async () => {
			fetches += 1;
			return { ...FULL_USAGE, monthly: { percent: 99, resetsAtMs: RESETS } };
		});
		await new Promise((r) => setTimeout(r, 300));
		// The peer stores its reading and lets go of the lock; the waiter then gets the lock.
		writeAnchor(dir, { ...FULL_USAGE, at: NOW });
		rmSync(join(dir, "fetch.lock"));
		expect(await read).toEqual({ armed: true, anchor: { ...FULL_USAGE, at: NOW } });
		expect(fetches).toBe(0);
		owner.kill();
		await owner.exited;
	});
});

describe("row 3: admit, in percent", () => {
	const base: PaceState = { allowance: 4, todayUse: 0, usedRolling: 0, usedWeekly: 0, taskLifts: {} };

	it("each condition alone holds the request at its own threshold", () => {
		expect(admit(base, "subagent", null, NOW)).toEqual({ go: true });
		expect(admit({ ...base, todayUse: 4 }, "subagent", null, NOW)).toEqual({ go: false, why: "day" });
		expect(admit({ ...base, todayUse: 3 }, "subagent", null, NOW)).toEqual({ go: true });
		expect(admit({ ...base, usedRolling: 80 }, "subagent", null, NOW)).toEqual({ go: false, why: "rolling" });
		expect(admit({ ...base, usedRolling: 79 }, "subagent", null, NOW)).toEqual({ go: true });
		expect(admit({ ...base, usedWeekly: 80 }, "subagent", null, NOW)).toEqual({ go: false, why: "weekly" });
		expect(admit({ ...base, usedWeekly: 79 }, "subagent", null, NOW)).toEqual({ go: true });
	});

	it("at a use between two classes' day thresholds the lower class waits and the higher goes", () => {
		// day thresholds at allowance 4: subagent 4, seat 5, owner 6
		expect(admit({ ...base, todayUse: 4 }, "subagent", null, NOW).go).toBe(false);
		expect(admit({ ...base, todayUse: 4 }, "seat", null, NOW).go).toBe(true);
		expect(admit({ ...base, todayUse: 5 }, "seat", null, NOW).go).toBe(false);
		expect(admit({ ...base, todayUse: 5 }, "owner", null, NOW).go).toBe(true);
		expect(admit({ ...base, todayUse: 6 }, "owner", null, NOW).go).toBe(false);
	});

	it("each class holds at its own fraction of the rolling and the weekly window", () => {
		// 80, 90 and 97 percent of 100
		for (const [cls, at] of [["subagent", 80], ["seat", 90], ["owner", 97]] as const) {
			expect(admit({ ...base, usedRolling: at - 1 }, cls, null, NOW).go).toBe(true);
			expect(admit({ ...base, usedRolling: at }, cls, null, NOW)).toEqual({ go: false, why: "rolling" });
			expect(admit({ ...base, usedWeekly: at - 1 }, cls, null, NOW).go).toBe(true);
			expect(admit({ ...base, usedWeekly: at }, cls, null, NOW)).toEqual({ go: false, why: "weekly" });
		}
	});

	it("limitsFor is the one home of the thresholds: admit holds at exactly those numbers", () => {
		expect(limitsFor("seat", 4)).toEqual({ day: 5, rolling: 90, weekly: 90 });
		expect(limitsFor("subagent", 4)).toEqual({ day: 4, rolling: 80, weekly: 80 });
		expect(limitsFor("owner", 4)).toEqual({ day: 6, rolling: 97, weekly: 97 });
		for (const cls of ["subagent", "seat", "owner"] as const) {
			const l = limitsFor(cls, 3.7);
			expect(admit({ ...base, allowance: 3.7, todayUse: l.day }, cls, null, NOW)).toEqual({ go: false, why: "day" });
			expect(admit({ ...base, allowance: 3.7, todayUse: l.day - 0.01 }, cls, null, NOW).go).toBe(true);
			expect(admit({ ...base, usedRolling: l.rolling }, cls, null, NOW)).toEqual({ go: false, why: "rolling" });
			expect(admit({ ...base, usedWeekly: l.weekly }, cls, null, NOW)).toEqual({ go: false, why: "weekly" });
		}
	});

	it("a fractional allowance gates on the whole percent the page reports", () => {
		// 3.6 percent a day: 3 used is under it, 4 is over it
		const frac = { ...base, allowance: 3.6 };
		expect(admit({ ...frac, todayUse: 3 }, "subagent", null, NOW).go).toBe(true);
		expect(admit({ ...frac, todayUse: 4 }, "subagent", null, NOW).go).toBe(false);
	});

	it("an override lifts every class until its expiry", () => {
		const dir = tempDir();
		const lifted = { ...base, todayUse: 100, usedRolling: 100, usedWeekly: 200 };
		const until = NOW + 3_600_000;
		writeLift(dir, { until, ownerEvent: "$test", at: NOW });
		const liftedUntil = readLift(dir)?.until;
		for (const cls of ["subagent", "seat", "owner"] as const) {
			expect(admit({ ...lifted, liftedUntil }, cls, null, NOW)).toEqual({ go: true });
		}
		// Expiry: at `until` the lift is over and the caps hold again.
		expect(admit({ ...lifted, liftedUntil }, "owner", null, until)).toEqual({ go: false, why: "day" });
	});

	it("a task lift lets only its work order's requests go, until its expiry", () => {
		const hot = { ...base, todayUse: 100, usedRolling: 100, usedWeekly: 200 };
		const until = NOW + 3_600_000;
		const state = { ...hot, taskLifts: { "trial-a": until } };
		for (const cls of ["subagent", "seat", "owner"] as const) {
			expect(admit(state, cls, "trial-a", NOW)).toEqual({ go: true });
			expect(admit(state, cls, "trial-b", NOW)).toEqual({ go: false, why: "day" });
			expect(admit(state, cls, null, NOW)).toEqual({ go: false, why: "day" });
		}
		// Expiry: at `until` the task lift is over for its own work order too.
		expect(admit(state, "owner", "trial-a", until)).toEqual({ go: false, why: "day" });
	});
});

describe("row 4: ledger under concurrency", () => {
	const PROCS = 50;
	const PER = 20;

	it("50 appender processes lose no row and tear none", async () => {
		const dir = tempDir();
		const children = Array.from({ length: PROCS }, (_, idx) => {
			const code = `
				const { recordSpend } = await import(${JSON.stringify(LEDGER_MODULE)});
				for (let i = 0; i < ${PER}; i++) {
					recordSpend(${JSON.stringify(dir)}, { t: ${DAY0 + 12 * 3_600_000} + ${idx} * 1000 + i, sid: "00000000-0000-4000-8000-${String(idx).padStart(12, "0")}", seat: "fixture-seat", role: "seat", wo: null, cls: "seat", model: "m", cost: 0.01, kind: "turn", plan: "opencode-go" });
				}`;
			return Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "ignore", stderr: "pipe" });
		});
		const exits = await Promise.all(children.map(async (p) => ({ code: await p.exited, err: await new Response(p.stderr).text() })));
		for (const e of exits) expect(e.err).toBe("");
		expect(exits.every((e) => e.code === 0)).toBe(true);

		const ledger = new Ledger(dir);
		const rows = ledger.rows(DAY0, DAY0 + DAY_MS);
		expect(rows.length).toBe(PROCS * PER);
		expect(new Set(rows.map((r) => r.t)).size).toBe(PROCS * PER);
		expect(ledger.stats().torn).toBe(0);
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBeCloseTo(PROCS * PER * 0.01, 9);
	});

	it("a torn row is skipped and counted, and the row after it is intact", () => {
		const dir = tempDir();
		const row = (t: number) => ({ t, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat" as const, model: "m", cost: 0.5, kind: "turn", plan: "opencode-go" as const });
		recordSpend(dir, row(DAY0 + 1));
		const segment = join(dir, "ledger", "2026-12-04.jsonl");
		appendFileSync(segment, '\n{"t":');
		recordSpend(dir, row(DAY0 + 2));
		const ledger = new Ledger(dir);
		expect(ledger.rows(DAY0, DAY0 + DAY_MS).map((r) => r.t)).toEqual([DAY0 + 1, DAY0 + 2]);
		expect(ledger.stats().torn).toBe(1);
	});

	it("a row being written is not summed or counted torn until its newline lands", () => {
		// Take the bytes recordSpend writes, then append them in two halves.
		const full = (() => {
			const src = tempDir();
			recordSpend(src, { t: DAY0 + 1, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 0.5, kind: "turn", plan: "opencode-go" });
			return readFileSync(join(src, "ledger", "2026-12-04.jsonl"));
		})();
		const dir = tempDir();
		mkdirSync(join(dir, "ledger"), { recursive: true });
		const segment = join(dir, "ledger", "2026-12-04.jsonl");
		const half = Math.floor(full.length / 2);
		appendFileSync(segment, full.subarray(0, half));
		const ledger = new Ledger(dir);
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBe(0);
		expect(ledger.stats().torn).toBe(0);
		appendFileSync(segment, full.subarray(half));
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBeCloseTo(0.5, 9);
		expect(ledger.stats().torn).toBe(0);
	});

	it("recordSpend rejects a non-finite cost and writes nothing", () => {
		const dir = tempDir();
		for (const cost of [Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => recordSpend(dir, { t: DAY0 + 1, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost, kind: "turn", plan: "opencode-go" })).toThrow(
				"non-finite",
			);
		}
		expect(existsSync(join(dir, "ledger", "2026-12-04.jsonl"))).toBe(false);
	});

	it("the tail reader reads only the bytes appended since its last read", () => {
		const dir = tempDir();
		const row = (t: number) => ({ t, sid: SID, seat: SEAT, role: "owner", wo: null, cls: "owner" as const, model: "m", cost: 0.25, kind: "turn", plan: "opencode-go" as const });
		recordSpend(dir, row(DAY0 + 1));
		const segment = join(dir, "ledger", "2026-12-04.jsonl");
		const ledger = new Ledger(dir);
		ledger.sumBetween(DAY0, DAY0 + DAY_MS);
		const first = ledger.stats().bytesRead;
		expect(first).toBe(statSync(segment).size);
		recordSpend(dir, row(DAY0 + 2));
		expect(ledger.sumBetween(DAY0, DAY0 + DAY_MS)).toBeCloseTo(0.5, 9);
		expect(ledger.stats().bytesRead - first).toBe(statSync(segment).size - first);
	});
});

describe("row 5: day-open", () => {
	it("two racing creators: one wins, and both read the winner's value", async () => {
		const dir = tempDir();
		const N = 8;
		const children = Array.from({ length: N }, (_, idx) => {
			const code = `
				const { openDay } = await import(${JSON.stringify(STATE_MODULE)});
				const r = openDay(${JSON.stringify(dir)}, "2026-12-04", () => ({ openPercent: ${idx}, allowance: ${idx} + 0.5 }));
				console.log(JSON.stringify({ idx: ${idx}, ...r }));`;
			return Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "pipe", stderr: "pipe" });
		});
		const results = await Promise.all(
			children.map(async (p) => {
				expect(await p.exited).toBe(0);
				return JSON.parse(await new Response(p.stdout).text()) as {
					idx: number;
					won: boolean;
					value: { openPercent: number; allowance: number };
				};
			}),
		);
		expect(results.filter((r) => r.won).length).toBe(1);
		const onDisk = JSON.parse(readFileSync(join(dir, "day-open", "2026-12-04.json"), "utf8")) as {
			openPercent: number;
			allowance: number;
		};
		for (const r of results) expect(r.value).toEqual(onDisk);
		const winner = results.find((r) => r.won)!;
		expect(winner.value).toEqual({ openPercent: winner.idx, allowance: winner.idx + 0.5 });
		// A later evaluation reads the same value and does not win.
		expect(openDay(dir, "2026-12-04", () => ({ openPercent: 99, allowance: 99 }))).toEqual({
			value: onDisk,
			won: false,
		});
	});
});

describe("row 6: the ledger's rows as written", () => {
	it("rows() returns sid, cls, kind and model as recorded", () => {
		const dir = tempDir();
		const row = { t: DAY0 + 1, sid: SID, seat: SEAT, role: "implement", wo: "WO-spend-why", cls: "subagent" as const, model: "deepseek-v4.1-flash", cost: 0.75, kind: "cache_warm", plan: "opencode-go" as const };
		recordSpend(dir, row);
		expect(new Ledger(dir).rows(DAY0, DAY0 + DAY_MS)).toEqual([row]);
	});

	it("every kind the recorder writes has exactly the ten fields, plan among them, attributed to the session's seat", () => {
		const dir = tempDir();
		const hooks = new Map<string, (...args: any[]) => unknown>();
		const events = new Map<string, (...args: any[]) => unknown>();
		const pi = {
			on: (name: string, fn: (...args: any[]) => unknown) => hooks.set(name, fn),
			events: { on: (name: string, fn: (...args: any[]) => unknown) => events.set(name, fn) },
			getSessionName: () => "test-seat",
		};
		const restoreDir = process.env.SPEND_PACE_DIR;
		process.env.SPEND_PACE_DIR = dir;
		const restoreEnv = scrubSubagentEnv();
		try {
			let entries: unknown[] = [];
			const ctx = {
				sessionManager: { getSessionId: () => "sess-A", getEntries: () => entries },
				model: { provider: "opencode-go", id: "deepseek-v4.1-flash" },
			};
			installRecorder(pi as any, () => undefined);
			hooks.get("session_start")!({}, ctx);
			hooks.get("message_end")!({
				message: { role: "assistant", provider: "opencode-go", model: "deepseek-v4.1-flash", usage: { cost: { total: 0.1 } } },
			});
			events.get(FLEET_COMPACTION_EVENT)!({ sessionId: "sess-A", usage: { cost: { total: 0.2 } } });
			hooks.get("session_tree")!({ summaryEntry: { usage: { cost: { total: 0.3 } } }, fromExtension: false }, ctx);
			entries = [
				{
					type: "usage",
					kind: "cache_warm",
					provider: "opencode-go",
					model: "deepseek-v4.1-flash",
					timestamp: new Date(DAY0 + 5).toISOString(),
					usage: { cost: { total: 0.4 } },
				},
			];
			hooks.get("session_shutdown")!({}, ctx);
		} finally {
			restoreEnv();
			if (restoreDir === undefined) delete process.env.SPEND_PACE_DIR;
			else process.env.SPEND_PACE_DIR = restoreDir;
		}
		const rows = readdirSync(join(dir, "ledger"))
			.flatMap((file) => readFileSync(join(dir, "ledger", file), "utf8").split("\n"))
			.filter((line) => line.trim() !== "")
			.map((line) => JSON.parse(line) as Record<string, unknown>);
		expect(rows.map((r) => r.kind).sort()).toEqual(["branch_summary", "cache_warm", "compaction", "turn"]);
		for (const r of rows) {
			expect(Object.keys(r).sort()).toEqual(["cls", "cost", "kind", "model", "plan", "role", "seat", "sid", "t", "wo"]);
			expect(r.sid).toBe("sess-A");
			expect(r).toMatchObject({ seat: "test-seat", role: "seat", wo: null });
		}
	});
});
