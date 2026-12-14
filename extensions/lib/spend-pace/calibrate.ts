/**
 * Implied dollars per percent, from consecutive complete readings: the ledger's
 * spend between two readings over the window's percent change. The owner checks
 * these against the plan's dollar caps before the hold (S3) is armed.
 */
import type { Anchor } from "./anchor.ts";
import { planForProvider, type WindowName } from "./config.ts";
import type { SumBetween } from "./pace.ts";

export interface ImpliedRate {
	window: WindowName;
	from: number;
	to: number;
	ledgerDollars: number;
	percentPoints: number;
	dollarsPerPercent: number;
}

/**
 * A pair that starts before the first surviving ledger day: its days are swept, so
 * its spend would read as 0. The one predicate for `impliedRates` and `skippedPairs`.
 */
function startsBeforeBound(prev: Anchor, firstDayMs: number): boolean {
	return prev.at < firstDayMs;
}

/** Consecutive-reading pairs that start before `firstDayMs`. */
export function skippedPairs(history: Anchor[], firstDayMs: number): number {
	let n = 0;
	for (let i = 1; i < history.length; i++) if (startsBeforeBound(history[i - 1]!, firstDayMs)) n++;
	return n;
}

/**
 * Pairs of consecutive readings in one window period, with a percent rise. A pair
 * across a window reset is skipped: its percent change is not on one scale. A pair
 * that starts before `firstDayMs` is skipped (see `startsBeforeBound`).
 */
export function impliedRates(history: Anchor[], sumBetween: SumBetween, firstDayMs: number): ImpliedRate[] {
	const out: ImpliedRate[] = [];
	for (const window of ["monthly", "rolling"] as const) {
		for (let i = 1; i < history.length; i++) {
			const prev = history[i - 1]!;
			const cur = history[i]!;
			if (startsBeforeBound(prev, firstDayMs)) continue;
			const before = prev[window];
			const after = cur[window];
			if (!before || !after || before.resetsAtMs !== after.resetsAtMs) continue;
			const percentPoints = after.percent - before.percent;
			if (percentPoints <= 0) continue;
			const ledgerDollars = sumBetween(prev.at, cur.at);
			out.push({
				window,
				from: prev.at,
				to: cur.at,
				ledgerDollars,
				percentPoints,
				dollarsPerPercent: ledgerDollars / percentPoints,
			});
		}
	}
	return out;
}

/** The plan's dollars per percent for a window: its allowance over 100. */
export function planDollarsPerPercent(window: WindowName): number {
	const plan = planForProvider("opencode-go");
	if (!plan) throw new Error("spend pace: no plan for opencode-go");
	const dollars = plan.allowance[window];
	if (dollars === undefined) throw new Error(`spend pace: the ${plan.name} plan states no ${window} allowance`);
	return dollars / 100;
}
