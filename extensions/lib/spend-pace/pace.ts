/**
 * Pure spend-pace arithmetic. Nothing here reads a clock, a directory or the
 * environment: callers pass `now` and a `sumBetween` over the ledger.
 */
import { CLASSES, SURPLUS_DAYS, WINDOW_PERCENT, type ClassName, type WindowName } from "./config.ts";
import type { Anchor } from "./anchor.ts";

export const DAY_MS = 86_400_000;
export const WEEK_DAYS = 7;

/** Spend recorded in the half-open interval [from, to), in dollars. Measurement only. */
export type SumBetween = (from: number, to: number) => number;

/** UTC calendar day, `YYYY-MM-DD`: the key for ledger segments. */
export function utcDay(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export function utcDayStart(ms: number): number {
	const d = new Date(ms);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * The start of the pace day that contains `ms`: the latest instant <= ms that is a whole number
 * of days before `renewalMs`. The pace day starts at the renewal's time of day, so the period is
 * whole pace days and the day roll falls at our own subscription instant, not a shared midnight
 * (owner 2026-12-08).
 */
export function paceDayStart(ms: number, renewalMs: number): number {
	return renewalMs - Math.ceil((renewalMs - ms) / DAY_MS) * DAY_MS;
}

/** The renewal instant one calendar month earlier, clamped to that month's last day. */
export function periodStart(resetsAtMs: number): number {
	const r = new Date(resetsAtMs);
	const year = r.getUTCFullYear();
	const prevMonth = r.getUTCMonth() - 1;
	const lastDay = new Date(Date.UTC(year, prevMonth + 1, 0)).getUTCDate();
	return Date.UTC(
		year,
		prevMonth,
		Math.min(r.getUTCDate(), lastDay),
		r.getUTCHours(),
		r.getUTCMinutes(),
		r.getUTCSeconds(),
		r.getUTCMilliseconds(),
	);
}

/** Real length of the billing period in days (28 to 31). */
export function periodDays(resetsAtMs: number): number {
	return Math.round((resetsAtMs - periodStart(resetsAtMs)) / DAY_MS);
}

/**
 * Pace days left in the period, today included. Exact: the pace day and the renewal are both
 * whole days apart, so the division has no remainder.
 */
export function daysLeft(now: number, resetsAtMs: number): number {
	return Math.round((resetsAtMs - paceDayStart(now, resetsAtMs)) / DAY_MS);
}

export interface AllowanceInput {
	periodDays: number;
	daysLeft: number;
	/** Percent of the period still unused before today. */
	remaining: number;
}

/** The day's allowance in percent of the period (month or week). */
export function dayAllowance({ periodDays: L, daysLeft: d, remaining: R }: AllowanceInput): number {
	if (!(d >= 1)) throw new Error(`spend pace: ${d} days left in the period`);
	const even = (WINDOW_PERCENT * d) / L;
	const surplus = Math.max(0, R - even);
	// The clamp matters: an unclamped negative surplus would take the surplus branch.
	return surplus === 0 ? R / d : WINDOW_PERCENT / L + surplus / SURPLUS_DAYS;
}

/**
 * A window's percent used at `now`: the endpoint's reading while its window runs.
 * Once the window's reset has passed the reading predates it, and the window has
 * used nothing since, to within one refresh. An unused window without a reset instant
 * has used `w.percent` (0).
 */
export function windowPercent(name: WindowName, anchor: Anchor, now: number): number {
	const w = anchor[name];
	if (!w) throw new Error(`spend pace: anchor has no ${name} window`);
	if (w.resetsAtMs === undefined) return w.percent;
	return now < w.resetsAtMs ? w.percent : 0;
}

/** Like `windowPercent`, returning undefined when the anchor carries no such window. */
export function optionalWindowPercent(name: WindowName, anchor: Anchor, now: number): number | undefined {
	return anchor[name] ? windowPercent(name, anchor, now) : undefined;
}

/** When a window next resets, by the anchor's reading. */
export function windowResetsAt(name: WindowName, anchor: Anchor): number {
	const w = anchor[name];
	if (!w || w.resetsAtMs === undefined) throw new Error(`spend pace: anchor has no ${name} window`);
	return w.resetsAtMs;
}

/** Everything `admit` reads, in percent. */
export interface PaceState {
	/** The day's allowance, percent of the plan's period (month or week). */
	allowance: number;
	/** Period percent used today: now less the day's opening. */
	todayUse: number;
	/** 5-hour window percent used, when the plan exposes a rolling window. */
	usedRolling?: number;
	/** 7-day window percent used, when the plan exposes a weekly window. */
	usedWeekly?: number;
	/** Set while an owner lift is in force. */
	liftedUntil?: number;
	/** Work order to the `until` of its task lift. A task lift covers only requests of its work order. */
	taskLifts: Record<string, number>;
}

export type Verdict = { go: true } | { go: false; why: "day" | "rolling" | "weekly" };

/** The percent at which a request of class `cls` is held, for each condition. The one home of the thresholds. */
export function limitsFor(cls: ClassName, allowance: number): { day: number; rolling: number; weekly: number } {
	const c = CLASSES[cls];
	return { day: allowance * c.dayFactor, rolling: WINDOW_PERCENT * c.capFraction, weekly: WINDOW_PERCENT * c.capFraction };
}

/**
 * Whether a request of class `cls`, of work order `wo` (null when it has none), may go now. Checks run
 * in the order day, rolling, weekly, after the owner's lifts.
 */
export function admit(state: PaceState, cls: ClassName, wo: string | null, now: number): Verdict {
	if (state.liftedUntil !== undefined && now < state.liftedUntil) return { go: true };
	if (wo !== null && Object.hasOwn(state.taskLifts, wo) && now < state.taskLifts[wo]!) return { go: true };
	const limit = limitsFor(cls, state.allowance);
	if (state.todayUse >= limit.day) return { go: false, why: "day" };
	if (state.usedRolling !== undefined && state.usedRolling >= limit.rolling) return { go: false, why: "rolling" };
	if (state.usedWeekly !== undefined && state.usedWeekly >= limit.weekly) return { go: false, why: "weekly" };
	return { go: true };
}
