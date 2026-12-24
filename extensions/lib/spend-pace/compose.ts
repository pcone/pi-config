/**
 * Joins a plan's anchor, its day-open record and the owner's lift into one PaceState,
 * in the provider's used percent. The ledger plays no part: it measures, and the
 * gate does not read it. An unarmed state is returned here and never inferred
 * from a missing field.
 */
import {
	METERED_PLANS,
	OPENING_LOOKBACK_MS,
	planStateDir,
	WINDOW_PERCENT,
	type ClassName,
	type PaceWindowName,
	type PlanName,
} from "./config.ts";
import { type Anchor, type AnchorRead, readAnchorHistory, type UnarmedWhy } from "./anchor.ts";
import {
	admit,
	dayAllowance,
	daysLeft,
	optionalWindowPercent,
	paceDayStart,
	periodDays,
	utcDayStart,
	WEEK_DAYS,
	type PaceState,
	type Verdict,
	windowPercent,
} from "./pace.ts";
import { type DayOpen, openDay, peekDay, readLift, readTaskLifts } from "./state.ts";

export type Pace =
	| { armed: true; plan: PlanName; anchor: Anchor; state: PaceState; day: DayOpen; dayStart: number }
	| { armed: false; plan?: PlanName; why: UnarmedWhy };

/**
 * The period percent when the day opened: the last reading in the hour before the
 * day began, else the first one after it, else the current reading. Only readings of
 * the same period (`resetsAtMs === renewal`) count.
 */
function openingPercent(
	history: Anchor[],
	paceWindow: PaceWindowName,
	dayStart: number,
	renewal: number,
	current: Anchor,
): number {
	const period = history.filter((a) => a[paceWindow]?.resetsAtMs === renewal);
	const before = period.filter((a) => a.at <= dayStart && dayStart - a.at <= OPENING_LOOKBACK_MS).at(-1);
	const chosen = before ?? period.find((a) => a.at > dayStart) ?? current;
	const w = chosen[paceWindow];
	if (!w) throw new Error(`spend pace: the opening reading has no ${paceWindow} window`);
	return w.percent;
}

/**
 * The key of a day's opening record: the pace day's start, to the minute, and the period
 * renewal it falls in. The minute keeps a day from reading a record a midnight-day
 * process wrote under the same date.
 */
export function dayKey(dayStart: number, renewal: number): string {
	return `${new Date(dayStart).toISOString().slice(0, 16).replace(":", "")}-${renewal}`;
}

/**
 * The pace of `plan` at `now`. The gate's evaluation writes the day's opening record the first
 * time it runs in a day (under `planStateDir(dir, plan)`). `peek` reads only: an unwritten
 * opening is computed and not stored, so a status read cannot become the evaluation that opens
 * the day. Lifts (`override.json`, `task-lifts.json`) live at `dir`.
 */
export function composePlanPace(dir: string, plan: PlanName, now: number, read: AnchorRead, peek = false): Pace {
	if (!read.armed) return { armed: false, plan, why: read.why };
	const { anchor } = read;
	const spec = METERED_PLANS[plan];
	const { paceWindow } = spec;
	const periodWin = anchor[paceWindow];

	// Non-Claude plans must carry every required window (throwing on a corrupt stored anchor).
	// Claude's statusline may write a 5-hour-only payload (without `seven_day`): still arm so
	// the 5h rolling cap (80/90/97%) fires rather than failing open at 99%.
	if (spec.readingSource !== "claude-file") {
		for (const w of spec.requiredWindows) {
			if (!anchor[w]) throw new Error(`spend pace: anchor has no ${w} window`);
		}
	} else if (!periodWin && !anchor.rolling) {
		throw new Error(`spend pace: anchor has no ${paceWindow} or rolling window`);
	}

	let dayStart: number;
	let day: DayOpen;
	let todayUse: number;

	if (!periodWin) {
		// Claude 5h-only reading: no 7d daily budget, rolling cap still enforces 80/90/97%.
		dayStart = utcDayStart(now);
		day = { openPercent: 0, allowance: Infinity };
		todayUse = 0;
	} else if (periodWin.resetsAtMs === undefined) {
		// Unused window (0% used, reset timer not started yet).
		const pDays = paceWindow === "weekly" ? WEEK_DAYS : 30;
		dayStart = utcDayStart(now);
		day = { openPercent: periodWin.percent, allowance: WINDOW_PERCENT / pDays };
		todayUse = 0;
	} else {
		const renewal = periodWin.resetsAtMs;
		// A reading from before the renewal says nothing of the new period; the next refresh does.
		if (now >= renewal) return { armed: false, plan, why: "reading predates the renewal" };
		dayStart = paceDayStart(now, renewal);
		const currentPct = windowPercent(paceWindow, anchor, now);
		const pdir = planStateDir(dir, plan);
		const pDays = paceWindow === "weekly" ? WEEK_DAYS : periodDays(renewal);
		const opening = (): DayOpen => {
			const openPercent = openingPercent(readAnchorHistory(pdir), paceWindow, dayStart, renewal, anchor);
			const allowance = dayAllowance({
				periodDays: pDays,
				daysLeft: daysLeft(now, renewal),
				remaining: WINDOW_PERCENT - openPercent,
			});
			return { openPercent, allowance };
		};
		const key = dayKey(dayStart, renewal);
		day = peek ? (peekDay(pdir, key) ?? opening()) : openDay(pdir, key, opening).value;
		todayUse = currentPct - day.openPercent;
	}

	const state: PaceState = {
		allowance: day.allowance,
		todayUse,
		usedRolling: optionalWindowPercent("rolling", anchor, now),
		usedWeekly: optionalWindowPercent("weekly", anchor, now),
		liftedUntil: readLift(dir)?.until,
		taskLifts: Object.fromEntries(Object.entries(readTaskLifts(dir)).map(([wo, l]) => [wo, l.until])),
	};
	return { armed: true, plan, anchor, state, day, dayStart };
}

/** Compatibility entry point for `opencode-go` callers. */
export function composePace(dir: string, now: number, read: AnchorRead, peek = false): Pace {
	return composePlanPace(dir, "opencode-go", now, read, peek);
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

/** The status-line text: `day x%/y% · 5h x% · 7d x%` (omitting absent windows), or `pace: unarmed (why)`. */
export function statusText(pace: Pace): string {
	if (!pace.armed) return `pace: unarmed (${pace.why})`;
	const { state } = pace;
	const parts: string[] = [];
	if (Number.isFinite(state.allowance)) parts.push(`day ${state.todayUse}%/${state.allowance.toFixed(1)}%`);
	if (state.usedRolling !== undefined) parts.push(`5h ${state.usedRolling}%`);
	if (state.usedWeekly !== undefined) parts.push(`7d ${state.usedWeekly}%`);
	return parts.join(" · ");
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
