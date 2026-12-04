/**
 * Spend pace core (WO-rate-gate § Spend pace). Rows 1 to 5 of the S1 plan
 * (~/Developer/notes/spend-pace/plan.md § 4). The concurrency rows spawn
 * `bun -e` children, never pi, and work in temp dirs.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ANCHOR_MAX_AGE_MS,
	admit,
	anchorIsStale,
	dayAllowance,
	daysLeft,
	DAY_MS,
	Ledger,
	periodDays,
	type Anchor,
	type PaceState,
	recordSpend,
	readAnchor,
	readLiftedUntil,
	refreshAnchor,
	openDay,
	windowUsed,
} from "../extensions/lib/spend-pace/index.ts";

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

describe("row 1: allowance", () => {
	it("surplus case: the worked example, 2026-12-04, is $8.00", () => {
		// B=200, spent 104 so R=96, d=13 days left, L=30 real days.
		const got = dayAllowance({ budget: 200, periodDays: periodDays(RESETS), daysLeft: daysLeft(NOW, RESETS), remaining: 96 });
		expect(periodDays(RESETS)).toBe(30);
		expect(daysLeft(NOW, RESETS)).toBe(13);
		expect(got).toBeCloseTo(8.0, 6);
	});

	it("no-surplus case: remaining over days left (R=80, d=13, L=30 gives 6.1538)", () => {
		expect(dayAllowance({ budget: 200, periodDays: 30, daysLeft: 13, remaining: 80 })).toBeCloseTo(6.1538, 4);
	});

	it("continuity at surplus 0: R = B*d/L gives B/L", () => {
		const R = (200 * 13) / 30;
		expect(dayAllowance({ budget: 200, periodDays: 30, daysLeft: 13, remaining: R })).toBeCloseTo(6.6667, 4);
	});

	it("last day of the period (d=1) pays what is left", () => {
		expect(dayAllowance({ budget: 200, periodDays: 30, daysLeft: 1, remaining: 5 })).toBeCloseTo(5, 9);
	});

	it("first day of the period (d=L, R=B) is B/L", () => {
		expect(dayAllowance({ budget: 200, periodDays: 30, daysLeft: 30, remaining: 200 })).toBeCloseTo(6.6667, 4);
	});

	it("L=28 and L=31 come from the renewal instant, not a literal 30", () => {
		expect(periodDays(Date.parse("2027-03-01T00:00:00Z"))).toBe(28);
		expect(periodDays(Date.parse("2026-08-01T00:00:00Z"))).toBe(31);
		// L=28, d=14, R=110: even 100, surplus 10: 200/28 + 10/7 = 8.5714
		expect(dayAllowance({ budget: 200, periodDays: 28, daysLeft: 14, remaining: 110 })).toBeCloseTo(8.5714, 4);
		// L=31, d=15, R=120: even 96.774, surplus 23.226: 200/31 + 23.226/7 = 9.7696
		expect(dayAllowance({ budget: 200, periodDays: 31, daysLeft: 15, remaining: 120 })).toBeCloseTo(9.7696, 4);
	});
});

const FULL_USAGE = {
	rolling: { percent: 1, resetsAtMs: Date.parse("2026-12-04T15:00:00Z") },
	weekly: { percent: 17, resetsAtMs: Date.parse("2026-12-10T00:00:00Z") },
	monthly: { percent: 52, resetsAtMs: RESETS },
};

describe("row 2: windowUsed", () => {
	const T = NOW;
	const anchor: Anchor = { at: T, monthly: { percent: 52, resetsAtMs: RESETS } };
	// Rows at T-1 (before the reading), T, T+1000, and the reset instant.
	const rows = [
		{ t: T - 1, cost: 5 },
		{ t: T, cost: 2 },
		{ t: T + 1000, cost: 3 },
		{ t: RESETS, cost: 7 },
	];
	const sumBetween = (from: number, to: number) =>
		rows.filter((r) => r.t >= from && r.t < to).reduce((a, r) => a + r.cost, 0);

	it("before reset: endpoint percent of $200 plus the ledger since the reading only", () => {
		expect(windowUsed("monthly", anchor, T + 1000, sumBetween)).toBeCloseTo(106, 9);
		expect(windowUsed("monthly", anchor, T + 2000, sumBetween)).toBeCloseTo(109, 9);
	});

	it("at exactly the reset instant the new period has begun: only the ledger since it", () => {
		expect(windowUsed("monthly", anchor, RESETS, sumBetween)).toBeCloseTo(0, 9);
	});

	it("after reset: the ledger since resetsAt", () => {
		expect(windowUsed("monthly", anchor, RESETS + 1000, sumBetween)).toBeCloseTo(7, 9);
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

describe("row 3: admit", () => {
	const base: PaceState = { allowance: 8, ledgerToday: 0, usedRolling: 0, usedWeekly: 0 };

	it("each condition alone holds the request at its own threshold", () => {
		expect(admit(base, "subagent", NOW)).toEqual({ go: true });
		expect(admit({ ...base, ledgerToday: 8 }, "subagent", NOW)).toEqual({ go: false, why: "day" });
		expect(admit({ ...base, ledgerToday: 7.99 }, "subagent", NOW)).toEqual({ go: true });
		expect(admit({ ...base, usedRolling: 32 }, "subagent", NOW)).toEqual({ go: false, why: "rolling" });
		expect(admit({ ...base, usedRolling: 31.99 }, "subagent", NOW)).toEqual({ go: true });
		expect(admit({ ...base, usedWeekly: 80 }, "subagent", NOW)).toEqual({ go: false, why: "weekly" });
		expect(admit({ ...base, usedWeekly: 79.99 }, "subagent", NOW)).toEqual({ go: true });
	});

	it("at a spend between two classes' thresholds the lower class waits and the higher goes", () => {
		// day thresholds: subagent 8, seat 10, owner 12
		expect(admit({ ...base, ledgerToday: 9 }, "subagent", NOW).go).toBe(false);
		expect(admit({ ...base, ledgerToday: 9 }, "seat", NOW).go).toBe(true);
		expect(admit({ ...base, ledgerToday: 11 }, "seat", NOW).go).toBe(false);
		expect(admit({ ...base, ledgerToday: 11 }, "owner", NOW).go).toBe(true);
		expect(admit({ ...base, ledgerToday: 12.5 }, "owner", NOW).go).toBe(false);
	});

	it("an override lifts every class until its expiry", () => {
		const dir = tempDir();
		const lifted = { ...base, ledgerToday: 100, usedRolling: 100, usedWeekly: 200 };
		const until = NOW + 3_600_000;
		recordOverride(dir, until);
		const liftedUntil = readLiftedUntil(dir);
		for (const cls of ["subagent", "seat", "owner"] as const) {
			expect(admit({ ...lifted, liftedUntil }, cls, NOW)).toEqual({ go: true });
		}
		// Expiry: at `until` the lift is over and the caps hold again.
		expect(admit({ ...lifted, liftedUntil }, "owner", until)).toEqual({ go: false, why: "day" });
	});
});

function recordOverride(dir: string, until: number): void {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "override.json"), JSON.stringify({ until, ownerEvent: "test", at: NOW }));
}

describe("row 4: ledger under concurrency", () => {
	const PROCS = 50;
	const PER = 20;

	it("50 appender processes lose no row and tear none", async () => {
		const dir = tempDir();
		const children = Array.from({ length: PROCS }, (_, idx) => {
			const code = `
				const { recordSpend } = await import(${JSON.stringify(LEDGER_MODULE)});
				for (let i = 0; i < ${PER}; i++) {
					recordSpend(${JSON.stringify(dir)}, { t: ${DAY0 + 12 * 3_600_000} + ${idx} * 1000 + i, sid: "p${idx}", cls: "seat", model: "m", cost: 0.01, kind: "turn" });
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
		const row = (t: number) => ({ t, sid: "s", cls: "seat" as const, model: "m", cost: 0.5, kind: "turn" });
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
			recordSpend(src, { t: DAY0 + 1, sid: "s", cls: "seat", model: "m", cost: 0.5, kind: "turn" });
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
			expect(() => recordSpend(dir, { t: DAY0 + 1, sid: "s", cls: "seat", model: "m", cost, kind: "turn" })).toThrow(
				"non-finite",
			);
		}
		expect(existsSync(join(dir, "ledger", "2026-12-04.jsonl"))).toBe(false);
	});

	it("the tail reader reads only the bytes appended since its last read", () => {
		const dir = tempDir();
		const row = (t: number) => ({ t, sid: "s", cls: "owner" as const, model: "m", cost: 0.25, kind: "turn" });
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
				const r = openDay(${JSON.stringify(dir)}, "2026-12-04", () => ({ spentBefore: ${idx}, allowance: ${idx} + 0.5 }));
				console.log(JSON.stringify({ idx: ${idx}, ...r }));`;
			return Bun.spawn([process.execPath, "-e", code], { env: process.env, stdout: "pipe", stderr: "pipe" });
		});
		const results = await Promise.all(
			children.map(async (p) => {
				expect(await p.exited).toBe(0);
				return JSON.parse(await new Response(p.stdout).text()) as {
					idx: number;
					won: boolean;
					value: { spentBefore: number; allowance: number };
				};
			}),
		);
		expect(results.filter((r) => r.won).length).toBe(1);
		const onDisk = JSON.parse(readFileSync(join(dir, "day-open", "2026-12-04.json"), "utf8")) as {
			spentBefore: number;
			allowance: number;
		};
		for (const r of results) expect(r.value).toEqual(onDisk);
		const winner = results.find((r) => r.won)!;
		expect(winner.value).toEqual({ spentBefore: winner.idx, allowance: winner.idx + 0.5 });
		// A later evaluation reads the same value and does not win.
		expect(openDay(dir, "2026-12-04", () => ({ spentBefore: 99, allowance: 99 }))).toEqual({
			value: onDisk,
			won: false,
		});
	});
});
