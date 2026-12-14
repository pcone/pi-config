/**
 * Spend pace composition (plan § 4 S2): the unarmed states and their causes, the
 * armed PaceState, the status text, the once-per-episode notice, and the
 * calibration print. No network: the global fetch is stubbed per row.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ANCHOR_MAX_AGE_MS,
	composePace,
	impliedRates,
	Ledger,
	type Pace,
	recordSpend,
	refreshAnchor,
	refreshGoAnchor,
	skippedPairs,
	statusText,
	unarmedEpisode,
	writeLift,
} from "../extensions/lib/spend-pace/index.ts";

const roots: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-compose-"));
	roots.push(dir);
	return dir;
}
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-04T10:00:00Z");
/** The pace day that NOW falls in began here: RESETS less 13 days, the renewal's time of day. */
const DAY_START = Date.parse("2026-12-03T21:19:11Z");
const RESETS = Date.parse("2026-12-16T21:19:11Z");
const WEEKLY_RESETS = Date.parse("2026-12-10T00:00:00Z");
const ROLLING_RESETS = Date.parse("2026-12-04T15:00:00Z");

/** A complete usage reading at `pct` percent of the monthly window. */
function usage(monthlyPct: number) {
	return {
		rolling: { percent: 1, resetsAtMs: ROLLING_RESETS },
		weekly: { percent: 17, resetsAtMs: WEEKLY_RESETS },
		monthly: { percent: monthlyPct, resetsAtMs: RESETS },
	};
}

/** The fetch stub: a usage payload in the endpoint's JSON shape, or a failure. */
type Reply = { status: number; body?: unknown };
function stubFetch(reply: Reply | (() => Reply)): { calls: () => number; restore: () => void } {
	const real = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = (async () => {
		calls += 1;
		const r = typeof reply === "function" ? reply() : reply;
		return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status });
	}) as typeof fetch;
	return { calls: () => calls, restore: () => (globalThis.fetch = real) };
}

/** The endpoint's JSON for a complete reading (ISO resetsAt, as normalizeGoUsage reads it). */
function payload(monthlyPct: number) {
	const iso = (ms: number) => new Date(ms).toISOString();
	return {
		usage: {
			rolling: { status: "ok", percent: 1, resetsAt: iso(ROLLING_RESETS) },
			weekly: { status: "ok", percent: 17, resetsAt: iso(WEEKLY_RESETS) },
			monthly: { status: "ok", percent: monthlyPct, resetsAt: iso(RESETS) },
		},
	};
}

/** A UUID-shaped session id, as a pi session has (docs/design/spend-pace.md § Ledger). */
const SID = "5f1c9b2e-7a3d-4c8e-9b1f-0a2d3e4f5a6b";
const SEAT = "fixture-seat";

describe("S2 unarmed: each cause names itself and holds nothing", () => {
	it("no API key is unarmed: no key, no fetch", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 200, body: payload(52) });
		try {
			const pace = composePace(dir, NOW, await refreshGoAnchor(dir, NOW, undefined));
			expect(statusText(pace)).toBe("pace: unarmed (no API key)");
			expect(f.calls()).toBe(0);
		} finally {
			f.restore();
		}
	});

	it("never fetched: nothing stored and the fetch fails", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 500 });
		try {
			const pace = composePace(dir, NOW, await refreshGoAnchor(dir, NOW, "key"));
			expect(statusText(pace)).toBe("pace: unarmed (never fetched)");
		} finally {
			f.restore();
		}
	});

	it("failed past the max age: the stored anchor is too old to use", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, NOW, async () => usage(52));
		const f = stubFetch({ status: 500 });
		try {
			const pace = composePace(dir, NOW + ANCHOR_MAX_AGE_MS + 1, await refreshGoAnchor(dir, NOW + ANCHOR_MAX_AGE_MS + 1, "key"));
			expect(statusText(pace)).toBe("pace: unarmed (no reading within 5 min)");
		} finally {
			f.restore();
		}
	});

	it("incomplete reading: a payload without all three windows is unarmed when nothing is held", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 200, body: { usage: { monthly: { status: "ok", percent: 52, resetsAt: new Date(RESETS).toISOString() } } } });
		try {
			const pace = composePace(dir, NOW, await refreshGoAnchor(dir, NOW, "key"));
			expect(statusText(pace)).toBe("pace: unarmed (incomplete reading)");
		} finally {
			f.restore();
		}
	});
});

describe("S3 composition: percent units, and the day's opening record", () => {
	it("2026-12-04 at 52 percent gives a 4.0 percent allowance, written once for the day", async () => {
		const dir = tempDir();
		const read = await refreshAnchor(dir, NOW - 30_000, async () => usage(52));
		const pace = composePace(dir, NOW, read);
		expect(pace.armed).toBe(true);
		if (!pace.armed) return;
		// The day opened at the first reading: 52 percent used, 48 left, 13 days.
		expect(pace.day.openPercent).toBe(52);
		expect(pace.day.allowance).toBeCloseTo(4.0, 6);
		expect(pace.state.todayUse).toBe(0);
		expect(pace.state.usedRolling).toBe(1);
		expect(pace.state.usedWeekly).toBe(17);
		expect(statusText(pace)).toBe("day 0%/4.0% · 5h 1% · 7d 17%");
		const onDisk = JSON.parse(readFileSync(join(dir, "day-open", `2026-12-03T2119-${RESETS}.json`), "utf8"));
		expect(onDisk.openPercent).toBe(52);

		// Later the same day the page reads 54: the use moves, the opening record does not.
		const next = await refreshAnchor(dir, NOW + 61_000, async () => usage(54));
		const later = composePace(dir, NOW + 61_000, next);
		expect(later.armed && later.day.allowance).toBeCloseTo(4.0, 6);
		expect(later.armed && later.state.todayUse).toBe(2);
	});

	it("a day does not read a record a midnight-day process wrote under the same date", async () => {
		const dir = tempDir();
		mkdirSync(join(dir, "day-open"), { recursive: true });
		writeFileSync(join(dir, "day-open", `2026-12-03-${RESETS}.json`), JSON.stringify({ openPercent: 40, allowance: 9 }));
		const read = await refreshAnchor(dir, NOW - 30_000, async () => usage(52));
		const pace = composePace(dir, NOW, read);
		expect(pace.armed && pace.day.openPercent).toBe(52);
	});

	it("a peek computes the day's opening and stores nothing; the gate's evaluation then stores it", async () => {
		const dir = tempDir();
		const read = await refreshAnchor(dir, NOW - 30_000, async () => usage(52));
		const peeked = composePace(dir, NOW, read, true);
		expect(peeked.armed && peeked.day).toEqual({ openPercent: 52, allowance: expect.closeTo(4.0, 6) });
		expect(existsSync(join(dir, "day-open"))).toBe(false);
		composePace(dir, NOW, read);
		expect(existsSync(join(dir, "day-open", `2026-12-03T2119-${RESETS}.json`))).toBe(true);
	});

	it("the ledger plays no part: spend recorded after the reading moves nothing", async () => {
		const dir = tempDir();
		const read = await refreshAnchor(dir, NOW - 30_000, async () => usage(52));
		recordSpend(dir, { t: NOW - 20_000, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 50, kind: "turn", plan: "opencode-go" });
		const pace = composePace(dir, NOW, read);
		expect(pace.armed && pace.state.todayUse).toBe(0);
	});

	it("the day opens at the last reading in the hour before the pace day began, not at the first evaluation", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, DAY_START - 600_000, async () => usage(48));
		await refreshAnchor(dir, DAY_START + 600_000, async () => usage(50));
		const read = await refreshAnchor(dir, NOW, async () => usage(53));
		const pace = composePace(dir, NOW, read);
		expect(pace.armed && pace.day.openPercent).toBe(48);
		expect(pace.armed && pace.state.todayUse).toBe(5);
	});

	it("with no reading in the hour before the pace day began the first one after it opens the day", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, DAY_START - 2 * 3_600_000, async () => usage(40));
		await refreshAnchor(dir, DAY_START + 600_000, async () => usage(50));
		const read = await refreshAnchor(dir, NOW, async () => usage(53));
		const pace = composePace(dir, NOW, read);
		expect(pace.armed && pace.day.openPercent).toBe(50);
	});

	it("a reading of another billing period is not an opening", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, DAY_START - 600_000, async () => ({
			...usage(99),
			monthly: { percent: 99, resetsAtMs: RESETS - 2_592_000_000 },
		}));
		const read = await refreshAnchor(dir, NOW, async () => usage(53));
		const pace = composePace(dir, NOW, read);
		expect(pace.armed && pace.day.openPercent).toBe(53);
	});

	it("a reading at or past the renewal is unarmed until the next reading", async () => {
		const dir = tempDir();
		const read = await refreshAnchor(dir, RESETS - 30_000, async () => usage(98));
		expect(composePace(dir, RESETS - 1, read).armed).toBe(true);
		const pace = composePace(dir, RESETS, read);
		expect(statusText(pace)).toBe("pace: unarmed (reading predates the renewal)");
	});

	it("after the renewal the day opens again in the new period, at that period's own allowance", async () => {
		const dir = tempDir();
		const NEXT = RESETS + 30 * 86_400_000;
		const before = await refreshAnchor(dir, RESETS - 60_000, async () => usage(98));
		composePace(dir, RESETS - 30_000, before);
		const after = await refreshAnchor(dir, RESETS + 30_000, async () => ({
			...usage(1),
			monthly: { percent: 1, resetsAtMs: NEXT },
		}));
		const pace = composePace(dir, RESETS + 30_000, after);
		expect(pace.armed && pace.day.openPercent).toBe(1);
		expect(pace.armed && pace.state.todayUse).toBe(0);
		expect(readFileSync(join(dir, "day-open", `2026-12-16T2119-${NEXT}.json`), "utf8")).toContain('"openPercent":1');
	});

	it("an owner lift on record shows in the state", async () => {
		const dir = tempDir();
		writeLift(dir, { until: NOW + 1000, ownerEvent: "$e", at: NOW });
		const pace = composePace(dir, NOW, await refreshAnchor(dir, NOW, async () => usage(52)));
		expect(pace.armed && pace.state.liftedUntil).toBe(NOW + 1000);
	});
});

describe("S2 unarmed episodes: one notice per cause, not per read", () => {
	it("a repeated cause is silent; a changed cause or an armed read starts a new episode", () => {
		const unarmed = (why: "never fetched" | "incomplete reading"): Pace => ({ armed: false, why });
		const first = unarmedEpisode(undefined, unarmed("never fetched"));
		expect(first.notice).toContain("never fetched");
		const again = unarmedEpisode(first.remember, unarmed("never fetched"));
		expect(again.notice).toBeUndefined();
		const changed = unarmedEpisode(again.remember, unarmed("incomplete reading"));
		expect(changed.notice).toContain("incomplete reading");
		const armed = unarmedEpisode(changed.remember, { armed: true, anchor: { at: NOW, ...usage(52) }, state: {} as any, day: {} as any });
		expect(armed).toEqual({ remember: undefined });
		expect(unarmedEpisode(armed.remember, unarmed("never fetched")).notice).toContain("never fetched");
	});
});

describe("S2 calibration: implied dollars per percent from consecutive readings", () => {
	it("a monthly rise of 1 point over $2 of spend is $2.00 per percent; a reset pair and a flat pair are skipped", async () => {
		const dir = tempDir();
		const t0 = NOW;
		recordSpend(dir, { t: t0 + 1_000, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 2.0, kind: "turn", plan: "opencode-go" });
		const history = [
			{ at: t0, ...usage(52) },
			{ at: t0 + 3_600_000, ...usage(53) },
			{ at: t0 + 7_200_000, ...usage(53) },
			{ at: t0 + 7_200_000 + 60_000, monthly: { percent: 54, resetsAtMs: RESETS + 2_592_000_000 }, rolling: undefined, weekly: undefined },
		];
		const rates = impliedRates(history as any, new Ledger(dir).sumBetween, Date.parse("2026-12-04T00:00:00Z"));
		const monthly = rates.filter((r) => r.window === "monthly");
		expect(monthly.map((r) => [r.percentPoints, r.dollarsPerPercent])).toEqual([[1, 2.0]]);
	});

	it("a pair that starts before the first surviving ledger day is skipped, not counted as $0", () => {
		const dir = tempDir();
		const day0 = Date.parse("2026-12-04T00:00:00Z");
		recordSpend(dir, { t: day0 + 3_600_000 + 1_000, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 2.0, kind: "turn", plan: "opencode-go" });
		const history = [
			{ at: day0 - 2 * 86_400_000, ...usage(52) },
			{ at: day0 - 2 * 86_400_000 + 3_600_000, ...usage(53) },
			{ at: day0 + 3_600_000, ...usage(54) },
			{ at: day0 + 7_200_000, ...usage(55) },
		];
		const monthly = impliedRates(history as any, new Ledger(dir).sumBetween, day0).filter((r) => r.window === "monthly");
		expect(monthly.map((r) => [r.from, r.percentPoints, r.dollarsPerPercent])).toEqual([[day0 + 3_600_000, 1, 2.0]]);
	});

	it("skippedPairs counts pairs starting strictly before the bound; a pair starting at it is kept", () => {
		const day0 = Date.parse("2026-12-04T00:00:00Z");
		const history = [
			{ at: day0 - 2 * 86_400_000, ...usage(52) },
			{ at: day0 - 2 * 86_400_000 + 3_600_000, ...usage(53) },
			{ at: day0, ...usage(54) },
			{ at: day0 + 3_600_000, ...usage(55) },
			{ at: day0 + 7_200_000, ...usage(56) },
		];
		expect(skippedPairs(history as any, day0)).toBe(2);
	});

	it("firstDay is null for an empty ledger and the UTC midnight of the oldest day file otherwise", () => {
		const dir = tempDir();
		expect(new Ledger(dir).firstDay()).toBeNull();
		const day0 = Date.parse("2026-12-04T00:00:00Z");
		recordSpend(dir, { t: day0 + 5_000, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 1, kind: "turn", plan: "opencode-go" });
		recordSpend(dir, { t: day0 - 86_400_000 + 5_000, sid: SID, seat: SEAT, role: "seat", wo: null, cls: "seat", model: "m", cost: 1, kind: "turn", plan: "opencode-go" });
		expect(new Ledger(dir).firstDay()).toBe(day0 - 86_400_000);
	});

	it("firstDay throws on a day file whose name is not a date", () => {
		const dir = tempDir();
		mkdirSync(join(dir, "ledger"), { recursive: true });
		writeFileSync(join(dir, "ledger", "2026-13-45.jsonl"), "");
		expect(() => new Ledger(dir).firstDay()).toThrow("2026-13-45.jsonl is not a date");
	});
});
