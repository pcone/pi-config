/**
 * Joins the anchor, the ledger, the day-open record and the owner's lift into
 * one PaceState. Everything after S2 takes this result, so an unarmed state
 * is returned here and never inferred from a missing field.
 */
import { BUDGET, CAPS, type WindowName } from "./config.ts";
import type { Anchor, AnchorRead, UnarmedWhy } from "./anchor.ts";
import type { Ledger } from "./ledger.ts";
import { dayAllowance, daysLeft, periodDays, type PaceState, utcDay, utcDayStart, windowUsed } from "./pace.ts";
import { type DayOpen, openDay, readLiftedUntil } from "./state.ts";

export type Pace =
	| { armed: true; anchor: Anchor; state: PaceState; day: DayOpen; monthlyUsed: number }
	| { armed: false; why: UnarmedWhy };

function resetsAt(anchor: Anchor, name: WindowName): number {
	const w = anchor[name];
	if (!w) throw new Error(`spend pace: anchor has no ${name} window`);
	return w.resetsAtMs;
}

/** The pace at `now`. Writes the day's opening record on the day's first evaluation. */
export function composePace(dir: string, now: number, ledger: Ledger, read: AnchorRead): Pace {
	if (!read.armed) return { armed: false, why: read.why };
	const { anchor } = read;
	const sum = ledger.sumBetween;
	const monthlyUsed = windowUsed("monthly", anchor, now, sum);
	const ledgerToday = sum(utcDayStart(now), now);
	const renewal = resetsAt(anchor, "monthly");
	const day = openDay(dir, utcDay(now), () => {
		const spentBefore = monthlyUsed - ledgerToday;
		const allowance = dayAllowance({
			budget: BUDGET,
			periodDays: periodDays(renewal),
			daysLeft: daysLeft(now, renewal),
			remaining: BUDGET - spentBefore,
		});
		return { spentBefore, allowance };
	}).value;
	const state: PaceState = {
		allowance: day.allowance,
		ledgerToday,
		usedRolling: windowUsed("rolling", anchor, now, sum),
		usedWeekly: windowUsed("weekly", anchor, now, sum),
		liftedUntil: readLiftedUntil(dir),
	};
	return { armed: true, anchor, state, day, monthlyUsed };
}

/** The status-line text: `day $x/$y · 5h x% · 7d x%`, or `pace: unarmed (why)`. */
export function statusText(pace: Pace, ledgerToday: number): string {
	if (!pace.armed) return `pace: unarmed (${pace.why})`;
	const five = Math.round((pace.state.usedRolling / CAPS.rolling) * 100);
	const seven = Math.round((pace.state.usedWeekly / CAPS.weekly) * 100);
	return `day $${ledgerToday.toFixed(2)}/$${pace.state.allowance.toFixed(2)} · 5h ${five}% · 7d ${seven}%`;
}

/**
 * One notice per unarmed episode: an episode is a run of unarmed reads with the
 * same cause. Returns the notice to show, if any, and the cause to remember.
 */
export function unarmedEpisode(
	previous: UnarmedWhy | undefined,
	pace: Pace,
): { remember: UnarmedWhy | undefined; notice?: string } {
	if (pace.armed) return { remember: undefined };
	if (pace.why === previous) return { remember: previous };
	return {
		remember: pace.why,
		notice: `spend pace unarmed (${pace.why}): no request is held; the provider's own caps still apply`,
	};
}
