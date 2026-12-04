/**
 * Spend pace composition (plan § 4 S2): the unarmed states and their causes, the
 * armed PaceState, the status text, the once-per-episode notice, and the
 * calibration print. No network: the global fetch is stubbed per row.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
	statusText,
	unarmedEpisode,
	writeAnchor,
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

describe("S2 unarmed: each cause names itself and holds nothing", () => {
	it("no API key is unarmed: no key, no fetch", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 200, body: payload(52) });
		try {
			const pace = composePace(dir, NOW, new Ledger(dir), await refreshGoAnchor(dir, NOW, undefined));
			expect(statusText(pace, 0)).toBe("pace: unarmed (no API key)");
			expect(f.calls()).toBe(0);
		} finally {
			f.restore();
		}
	});

	it("never fetched: nothing stored and the fetch fails", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 500 });
		try {
			const pace = composePace(dir, NOW, new Ledger(dir), await refreshGoAnchor(dir, NOW, "key"));
			expect(statusText(pace, 0)).toBe("pace: unarmed (never fetched)");
		} finally {
			f.restore();
		}
	});

	it("failed past the max age: the stored anchor is too old to use", async () => {
		const dir = tempDir();
		await refreshAnchor(dir, NOW, async () => usage(52));
		const f = stubFetch({ status: 500 });
		try {
			const pace = composePace(dir, NOW + ANCHOR_MAX_AGE_MS + 1, new Ledger(dir), await refreshGoAnchor(dir, NOW + ANCHOR_MAX_AGE_MS + 1, "key"));
			expect(statusText(pace, 0)).toBe("pace: unarmed (no reading within 5 min)");
		} finally {
			f.restore();
		}
	});

	it("incomplete reading: a payload without all three windows is unarmed when nothing is held", async () => {
		const dir = tempDir();
		const f = stubFetch({ status: 200, body: { usage: { monthly: { status: "ok", percent: 52, resetsAt: new Date(RESETS).toISOString() } } } });
		try {
			const pace = composePace(dir, NOW, new Ledger(dir), await refreshGoAnchor(dir, NOW, "key"));
			expect(statusText(pace, 0)).toBe("pace: unarmed (incomplete reading)");
		} finally {
			f.restore();
		}
	});
});

describe("S2 composition: the armed state and the day's opening record", () => {
	it("2026-12-04 with 104 spent gives $8.00, written once for the day", async () => {
		const dir = tempDir();
		// The reading is 30 s old: spend after it counts on top of the endpoint's percent,
		// and the day's spent-before is the period's spend less today's ledger.
		const read = await refreshAnchor(dir, NOW - 30_000, async () => usage(52));
		recordSpend(dir, { t: NOW - 20_000, sid: "s", cls: "seat", model: "m", cost: 1.5, kind: "turn" });
		const pace = composePace(dir, NOW, new Ledger(dir), read);
		expect(pace.armed).toBe(true);
		if (!pace.armed) return;
		expect(pace.monthlyUsed).toBeCloseTo(105.5, 9);
		expect(pace.day.spentBefore).toBeCloseTo(104, 9);
		expect(pace.day.allowance).toBeCloseTo(8.0, 6);
		// Each window is its reading plus the 1.5 spent since: 0.4 of 40 and 17 of 100 before it.
		expect(pace.state.usedRolling).toBeCloseTo(1.9, 9);
		expect(pace.state.usedWeekly).toBeCloseTo(18.5, 9);
		expect(statusText(pace, 1.5)).toBe("day $1.50/$8.00 · 5h 5% · 7d 19%");
		const onDisk = JSON.parse(readFileSync(join(dir, "day-open", "2026-12-04.json"), "utf8"));
		expect(onDisk.spentBefore).toBeCloseTo(104, 9);

		// Later the same day the ledger moves on; the opening record does not.
		recordSpend(dir, { t: NOW - 10_000, sid: "s", cls: "seat", model: "m", cost: 1.0, kind: "turn" });
		const later = composePace(dir, NOW, new Ledger(dir), read);
		expect(later.armed && later.day.allowance).toBeCloseTo(8.0, 6);
		expect(later.armed && later.state.ledgerToday).toBeCloseTo(2.5, 9);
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
		const armed = unarmedEpisode(changed.remember, { armed: true, anchor: { at: NOW, ...usage(52) }, state: {} as any, day: {} as any, monthlyUsed: 0 });
		expect(armed).toEqual({ remember: undefined });
		expect(unarmedEpisode(armed.remember, unarmed("never fetched")).notice).toContain("never fetched");
	});
});

describe("S2 calibration: implied dollars per percent from consecutive readings", () => {
	it("a monthly rise of 1 point over $2 of spend is $2.00 per percent; a reset pair and a flat pair are skipped", async () => {
		const dir = tempDir();
		const t0 = NOW;
		recordSpend(dir, { t: t0 + 1_000, sid: "s", cls: "seat", model: "m", cost: 2.0, kind: "turn" });
		const history = [
			{ at: t0, ...usage(52) },
			{ at: t0 + 3_600_000, ...usage(53) },
			{ at: t0 + 7_200_000, ...usage(53) },
			{ at: t0 + 7_200_000 + 60_000, monthly: { percent: 54, resetsAtMs: RESETS + 2_592_000_000 }, rolling: undefined, weekly: undefined },
		];
		const rates = impliedRates(history as any, new Ledger(dir).sumBetween);
		const monthly = rates.filter((r) => r.window === "monthly");
		expect(monthly.map((r) => [r.percentPoints, r.dollarsPerPercent])).toEqual([[1, 2.0]]);
	});
});
