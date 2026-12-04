/**
 * The spend pace's one table of numbers (WO-rate-gate § Spend pace, owner
 * 2026-12-04: O1 to O7 as recommended). Dollars are the value of 100% of each
 * window; the endpoint's percent converts through them.
 */

/** The plan's monthly budget: dollars per 100% of the month, verified on opencode.ai/go 2026-12-03. */
export const BUDGET = 200;

/** Dollars per 100% of each window. The monthly cap is the budget. */
export const CAPS = { rolling: 40, weekly: 100, monthly: BUDGET } as const;
export type WindowName = keyof typeof CAPS;

/** The surplus is paid out over this many days (owner 2026-12-03). */
export const SURPLUS_DAYS = 7;

/** A stored anchor older than this is refreshed before use. */
export const ANCHOR_REFRESH_MS = 60_000;

/** A stored anchor older than this is no anchor: the gate fails open (owner O3). Five refresh cycles. */
export const ANCHOR_MAX_AGE_MS = 5 * ANCHOR_REFRESH_MS;

/** The hold loop's re-evaluation interval. */
export const HOLD_POLL_MS = 5_000;

export type ClassName = "subagent" | "seat" | "owner";

/**
 * dayFactor scales the day's allowance; capFraction scales the rolling and
 * weekly caps; releaseDelayMs spaces the release after a hold ends.
 */
export const CLASSES: Record<ClassName, { dayFactor: number; capFraction: number; releaseDelayMs: number }> = {
	subagent: { dayFactor: 1.0, capFraction: 0.8, releaseDelayMs: 60_000 },
	seat: { dayFactor: 1.25, capFraction: 0.9, releaseDelayMs: 15_000 },
	owner: { dayFactor: 1.5, capFraction: 0.97, releaseDelayMs: 0 },
};
