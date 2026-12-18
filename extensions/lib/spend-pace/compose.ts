/**
 * Joins the anchor, the day-open record and the owner's lift into one PaceState,
 * in the usage page's percent. The ledger plays no part: it measures, and the
 * gate does not read it. An unarmed state is returned here and never inferred
 * from a missing field.
 */
import { type ClassName, OPENING_LOOKBACK_MS, WINDOW_PERCENT } from "./config.ts";
import { type Anchor, type AnchorRead, readAnchorHistory, type UnarmedWhy } from "./anchor.ts";
import { admit, dayAllowance, daysLeft, paceDayStart, periodDays, type PaceState, type Verdict, windowPercent, windowResetsAt } from "./pace.ts";
import { type DayOpen, openDay, peekDay, readLift, readTaskLifts } from "./state.ts";

export type Pace =
	| { armed: true; anchor: Anchor; state: PaceState; day: DayOpen; dayStart: number }
	| { armed: false; why: UnarmedWhy };

/**
 * The monthly percent when the day opened: the last reading in the hour before the
 * day began, else the first one after it, else the current reading. Only readings of
 * the same billing period count.
 */
function openingPercent(history: Anchor[], dayStart: number, renewal: number, current: Anchor): number {
	const period = history.filter((a) => a.monthly?.resetsAtMs === renewal);
	const before = period.filter((a) => a.at <= dayStart && dayStart - a.at <= OPENING_LOOKBACK_MS).at(-1);
	const chosen = before ?? period.find((a) => a.at > dayStart) ?? current;
	if (!chosen.monthly) throw new Error("spend pace: the opening reading has no monthly window");
	return chosen.monthly.percent;
}

/**
 * The key of a day's opening record: the pace day's start, to the minute, and the billing
 * period it falls in. The minute keeps a day from reading a record a midnight-day
 * process wrote under the same date.
 */
export function dayKey(dayStart: number, renewal: number): string {
	return `${new Date(dayStart).toISOString().slice(0, 16).replace(":", "")}-${renewal}`;
}

/**
 * The pace at `now`. The gate's evaluation writes the day's opening record the first time it
 * runs in a day. `peek` reads only: an unwritten opening is computed and not stored, so a
 * report cannot become the evaluation that opens the day.
 */
export function composePace(dir: string, now: number, read: AnchorRead, peek = false): Pace {
	if (!read.armed) return { armed: false, why: read.why };
	const { anchor } = read;
	const renewal = windowResetsAt("monthly", anchor);
	// A reading from before the renewal says nothing of the new period; the next refresh does.
	if (now >= renewal) return { armed: false, why: "reading predates the renewal" };
	const dayStart = paceDayStart(now, renewal);
	const monthly = windowPercent("monthly", anchor, now);
	const opening = (): DayOpen => {
		const openPercent = openingPercent(readAnchorHistory(dir), dayStart, renewal, anchor);
		const allowance = dayAllowance({
			periodDays: periodDays(renewal),
			daysLeft: daysLeft(now, renewal),
			remaining: WINDOW_PERCENT - openPercent,
		});
		return { openPercent, allowance };
	};
	const key = dayKey(dayStart, renewal);
	const day = peek ? (peekDay(dir, key) ?? opening()) : openDay(dir, key, opening).value;
	const state: PaceState = {
		allowance: day.allowance,
		todayUse: monthly - day.openPercent,
		usedRolling: windowPercent("rolling", anchor, now),
		usedWeekly: windowPercent("weekly", anchor, now),
		liftedUntil: readLift(dir)?.until,
		taskLifts: Object.fromEntries(Object.entries(readTaskLifts(dir)).map(([wo, l]) => [wo, l.until])),
	};
	return { armed: true, anchor, state, day, dayStart };
}

export type ArmedPace = Extract<Pace, { armed: true }>;

/** The gate's one answer: the request goes, or waits and `why`. */
export type Gate = { held: false } | { held: true; why: Extract<Verdict, { go: false }>["why"]; pace: ArmedPace };

/**
 * Whether a request of class `cls` and work order `wo` (null for none) waits. An unarmed pace never
 * holds: the owner ruled that no reading means no hold, said loudly (O3). Every gate asks here.
 */
export function gateFor(pace: Pace, cls: ClassName, wo: string | null, now: number): Gate {
	if (!pace.armed) return { held: false };
	const v = admit(pace.state, cls, wo, now);
	return v.go ? { held: false } : { held: true, why: v.why, pace };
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
