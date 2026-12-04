/**
 * Pure spend-pace arithmetic. Nothing here reads a clock, a directory or the
 * environment: callers pass `now` and a `sumBetween` over the ledger.
 */
import { CAPS, CLASSES, SURPLUS_DAYS, type ClassName, type WindowName } from "./config.ts";
import type { Anchor } from "./anchor.ts";

export const DAY_MS = 86_400_000;

/** Spend recorded in the half-open interval [from, to), in dollars. */
export type SumBetween = (from: number, to: number) => number;

/** UTC calendar day, `YYYY-MM-DD`: the key for ledger segments and day-open. */
export function utcDay(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export function utcDayStart(ms: number): number {
	const d = new Date(ms);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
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

/** Days left in the period, today included. */
export function daysLeft(now: number, resetsAtMs: number): number {
	return Math.ceil((resetsAtMs - utcDayStart(now)) / DAY_MS);
}

export interface AllowanceInput {
	budget: number;
	periodDays: number;
	daysLeft: number;
	remaining: number;
}

/** The day's allowance in dollars. `remaining` is the budget less spend before today. */
export function dayAllowance({ budget, periodDays: L, daysLeft: d, remaining: R }: AllowanceInput): number {
	if (!(d >= 1)) throw new Error(`spend pace: ${d} days left in the period`);
	const even = (budget * d) / L;
	const surplus = Math.max(0, R - even);
	// The clamp matters: an unclamped negative surplus would take the surplus branch.
	return surplus === 0 ? R / d : budget / L + surplus / SURPLUS_DAYS;
}

/** Period spend so far in a window, in dollars. Before the window's reset it is the
 *  endpoint's percent plus the ledger since the reading; after it, the ledger since the reset. */
export function windowUsed(name: WindowName, anchor: Anchor, now: number, sumBetween: SumBetween): number {
	const w = anchor[name];
	if (!w) throw new Error(`spend pace: anchor has no ${name} window`);
	if (now < w.resetsAtMs) return (w.percent * CAPS[name]) / 100 + sumBetween(anchor.at, now);
	return sumBetween(w.resetsAtMs, now);
}

export interface PaceState {
	allowance: number;
	ledgerToday: number;
	usedRolling: number;
	usedWeekly: number;
	/** Set while an owner lift is in force. */
	liftedUntil?: number;
}

export type Verdict = { go: true } | { go: false; why: "day" | "rolling" | "weekly" };

/** Whether a request of class `cls` may go now. Checks run in the order day, rolling, weekly. */
export function admit(state: PaceState, cls: ClassName, now: number): Verdict {
	if (state.liftedUntil !== undefined && now < state.liftedUntil) return { go: true };
	const c = CLASSES[cls];
	if (state.ledgerToday >= state.allowance * c.dayFactor) return { go: false, why: "day" };
	if (state.usedRolling >= CAPS.rolling * c.capFraction) return { go: false, why: "rolling" };
	if (state.usedWeekly >= CAPS.weekly * c.capFraction) return { go: false, why: "weekly" };
	return { go: true };
}
