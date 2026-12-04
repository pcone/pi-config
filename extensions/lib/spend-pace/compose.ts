/**
 * Joins the anchor, the day-open record and the owner's lift into one PaceState,
 * in the usage page's percent. The ledger plays no part: it measures, and the
 * gate does not read it. An unarmed state is returned here and never inferred
 * from a missing field.
 */
import { OPENING_LOOKBACK_MS, WINDOW_PERCENT } from "./config.ts";
import { type Anchor, type AnchorRead, readAnchorHistory, type UnarmedWhy } from "./anchor.ts";
import { dayAllowance, daysLeft, periodDays, type PaceState, utcDay, utcDayStart, windowPercent } from "./pace.ts";
import { type DayOpen, openDay, readLift } from "./state.ts";

export type Pace =
	| { armed: true; anchor: Anchor; state: PaceState; day: DayOpen }
	| { armed: false; why: UnarmedWhy };

function monthlyRenewal(anchor: Anchor): number {
	if (!anchor.monthly) throw new Error("spend pace: anchor has no monthly window");
	return anchor.monthly.resetsAtMs;
}

/**
 * The monthly percent when the day opened: the last reading in the hour before the
 * day began, else the first one after it, else the current reading. Only readings of
 * the same billing period count.
 */
function openingPercent(history: Anchor[], dayStart: number, renewal: number, current: Anchor): number {
	const period = history.filter((a) => a.monthly?.resetsAtMs === renewal);
	const before = period.filter((a) => a.at <= dayStart && dayStart - a.at <= OPENING_LOOKBACK_MS).at(-1);
	const chosen = before ?? period.find((a) => a.at > dayStart) ?? current;
	return chosen.monthly!.percent;
}

/** The key of a day's opening record: the UTC day and the billing period it falls in. */
function dayKey(dayStart: number, renewal: number): string {
	return `${utcDay(dayStart)}-${renewal}`;
}

/** The pace at `now`. Writes the day's opening record on the day's first evaluation. */
export function composePace(dir: string, now: number, read: AnchorRead): Pace {
	if (!read.armed) return { armed: false, why: read.why };
	const { anchor } = read;
	const renewal = monthlyRenewal(anchor);
	// A reading from before the renewal says nothing of the new period; the next refresh does.
	if (now >= renewal) return { armed: false, why: "reading predates the renewal" };
	const dayStart = utcDayStart(now);
	const monthly = windowPercent("monthly", anchor, now);
	const day = openDay(dir, dayKey(dayStart, renewal), () => {
		const openPercent = openingPercent(readAnchorHistory(dir), dayStart, renewal, anchor);
		const allowance = dayAllowance({
			periodDays: periodDays(renewal),
			daysLeft: daysLeft(now, renewal),
			remaining: WINDOW_PERCENT - openPercent,
		});
		return { openPercent, allowance };
	}).value;
	const state: PaceState = {
		allowance: day.allowance,
		todayUse: monthly - day.openPercent,
		usedRolling: windowPercent("rolling", anchor, now),
		usedWeekly: windowPercent("weekly", anchor, now),
		liftedUntil: readLift(dir)?.until,
	};
	return { armed: true, anchor, state, day };
}

/** The status-line text: `day x%/y% · 5h x% · 7d x%`, or `pace: unarmed (why)`. */
export function statusText(pace: Pace): string {
	if (!pace.armed) return `pace: unarmed (${pace.why})`;
	const { state } = pace;
	return `day ${state.todayUse}%/${state.allowance.toFixed(1)}% · 5h ${state.usedRolling}% · 7d ${state.usedWeekly}%`;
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
