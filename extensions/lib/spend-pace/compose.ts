/**
 * Joins a plan's anchor, its day-open record and the owner's lift into one PaceState,
 * in the provider's used percent. The ledger plays no part: it measures, and the
 * gate does not read it. An unarmed state is returned here and never inferred
 * from a missing field.
 */
import {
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

export function dayKey(dayStart: number, renewal: number): string {
	return `${new Date(dayStart).toISOString().slice(0, 16).replace(":", "")}-${renewal}`;
}

/**
 * The pace of `plan` at `now`. The gate's evaluation writes the day's opening record the first
 * time it runs in a day (under `planStateDir(dir, plan)`). `peek` reads only: an unwritten
 * opening is computed and not stored, so a status read cannot become the evaluation that opens
 * the day. Lifts (`override.json`, `task-lifts.json`) live at `dir`.
 */
export function composePlanPace(
	dir: string,
	plan: PlanName,
	now: number,
	read: AnchorRead,
	peek = false,
	paceWindow: PaceWindowName = "monthly",
): Pace {
	if (!read.armed) return { armed: false, plan, why: read.why };
	const { anchor } = read;
	const required: readonly ("rolling" | "weekly" | "monthly")[] =
		paceWindow === "monthly" ? ["rolling", "weekly", "monthly"] : [paceWindow];
	for (const w of required) {
		if (!anchor[w]) throw new Error(`spend pace: anchor has no ${w} window`);
	}
	const periodWin = anchor[paceWindow]!;

	let dayStart: number;
	let day: DayOpen;
	let todayUse: number;

	if (periodWin.resetsAtMs === undefined) {
		const pDays = paceWindow === "weekly" ? WEEK_DAYS : 30;
		dayStart = utcDayStart(now);
		day = { openPercent: periodWin.percent, allowance: WINDOW_PERCENT / pDays };
		todayUse = 0;
	} else {
		const renewal = periodWin.resetsAtMs;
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

export function composePace(dir: string, now: number, read: AnchorRead, peek = false): Pace {
	return composePlanPace(dir, "opencode-go", now, read, peek, "monthly");
}

export type ArmedPace = Extract<Pace, { armed: true }>;

export type Gate = { held: false } | { held: true; why: Extract<Verdict, { go: false }>["why"]; pace: ArmedPace };

export function gateFor(pace: Pace, cls: ClassName, wo: string | null, now: number): Gate {
	if (!pace.armed) return { held: false };
	const v = admit(pace.state, cls, wo, now);
	return v.go ? { held: false } : { held: true, why: v.why, pace };
}

export function statusText(pace: Pace): string {
	if (!pace.armed) return `pace: unarmed (${pace.why})`;
	const { state } = pace;
	const parts = [`day ${state.todayUse}%/${state.allowance.toFixed(1)}%`];
	if (state.usedRolling !== undefined) parts.push(`5h ${state.usedRolling}%`);
	if (state.usedWeekly !== undefined) parts.push(`7d ${state.usedWeekly}%`);
	return parts.join(" · ");
}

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
