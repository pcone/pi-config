/**
 * The spend pace's one table of numbers (WO-rate-gate § Spend pace, owner
 * 2026-12-04: O1 to O7 as recommended, and the hold gating on the provider's
 * percentages). The gate works in the usage page's percent: a window is 100.
 */

import { join } from "node:path";

/** The status-line key of the pace, written by the refresh. */
export const STATUS_KEY = "spend-pace";

/**
 * The status-line key of a hold, written only by the hold's tick and cleared when the last
 * hold ends. A held subagent's tick on it is its heartbeat to its parent: the refresh's key
 * must not be one, or a hung child on any model would look alive.
 */
export const HOLD_STATUS_KEY = "spend-pace-hold";

/** The longest lift: a duration over this is refused, so no lift disables the gate for good. */
export const MAX_LIFT_MS = 7 * 86_400_000;

/** The `pi.events` channel that posts a line to a chat room (a coupling with agent-chat's chat extension). */
export const CHAT_POST_EVENT = "chat:post";

/** The room the hold notice goes to (owner O6). */
export const NOTICE_ROOM = "#peers";

/** A notice waits this long for the chat extension to take it. */
export const CHAT_POST_WAIT_MS = 3_000;

/** The size of every window in the gate's unit: 100 percent. */
export const WINDOW_PERCENT = 100;

/** A cap below this highest-window estimate is a calibration miss. */
export const CAP_MISS_UNDER = 90;

export type WindowName = "rolling" | "weekly" | "monthly";

/** The period window that drives a plan's daily pace allowance. */
export type PaceWindowName = "monthly" | "weekly";

/** Where a metered plan's footer row gets its percents. */
export type PlanRowSource = "anchor" | "estimate";

/** A window a plan's spend is summed over, and the footer's label for it. */
export interface PlanWindow {
	name: WindowName;
	label: string;
	spanMs: number;
}

export interface MeteredPlan {
	/** The pi model providers whose spend this plan's row records. */
	providers: readonly string[];
	/** Dollars per 100% of each window. A window absent here has no stated allowance. */
	allowance: Partial<Record<WindowName, number>>;
	/** Where the footer's row for this plan gets its percents (source.ts, METERED_FOOTER_ROWS). */
	rowSource: PlanRowSource;
	/** Windows the plan's spend is estimated over. Empty: its percents are its endpoint's reading. */
	estimateWindows: readonly PlanWindow[];
	/** Provider refusal texts that mean the plan is capped. Empty: the provider reports no cap. */
	capErrors: readonly RegExp[];
}

/** The one table of metered plans: their providers, windows, allowances and footer row sources. */
export const METERED_PLANS = {
	"opencode-go": {
		providers: ["opencode-go"],
		allowance: { rolling: 40, weekly: 100, monthly: 200 },
		rowSource: "anchor",
		estimateWindows: [],
		capErrors: [],
	},
	openai: {
		providers: ["openai"],
		allowance: {},
		rowSource: "estimate",
		estimateWindows: [
			{ name: "rolling", label: "5h", spanMs: 5 * 3_600_000 },
			{ name: "weekly", label: "7d", spanMs: 7 * 86_400_000 },
		],
		capErrors: [/subscription_sharing_usage_limit_exceeded/, /subscription_sharing_usage_unavailable/],
	},
} as const satisfies Record<string, MeteredPlan>;

export type PlanName = keyof typeof METERED_PLANS;
export interface Plan extends MeteredPlan {
	name: PlanName;
}

/**
 * The state directory for `plan` under `dir`: `opencode-go` keeps the root directory
 * for compatibility with existing anchors, day-open files and episodes; every other
 * plan lives in `plans/<plan>`.
 */
export function planStateDir(dir: string, plan: string): string {
	return plan === "opencode-go" ? dir : join(dir, "plans", plan);
}

/**
 * The metered plan a provider's spend belongs to, or undefined: the provider is not metered,
 * and nothing is recorded.
 */
export function planForProvider(provider: string | undefined): Plan | undefined {
	if (provider === undefined) return undefined;
	for (const [name, row] of Object.entries(METERED_PLANS)) {
		if ((row.providers as readonly string[]).includes(provider)) return { name: name as PlanName, ...row };
	}
	return undefined;
}

/** The surplus is paid out over this many days (owner 2026-12-03). */
export const SURPLUS_DAYS = 7;

/** A stored anchor older than this is refreshed before use. */
export const ANCHOR_REFRESH_MS = 60_000;

/** A stored anchor older than this is no anchor: the gate fails open (owner O3). Five refresh cycles. */
export const ANCHOR_MAX_AGE_MS = 5 * ANCHOR_REFRESH_MS;

/** The hold loop's re-evaluation interval, and the cadence of its heartbeat. */
export const HOLD_POLL_MS = 5_000;

/**
 * A release waits its class's delay plus a uniform random part of this spread, so a day roll
 * or a lift does not send every held session at once.
 */
export const RELEASE_SPREAD_MS = 600_000;

/** A hold episode ends when no holder has touched it for this long. */
export const EPISODE_GAP_MS = 3 * HOLD_POLL_MS;

/** The day's opening percent comes from a reading at most this long before the day began. */
export const OPENING_LOOKBACK_MS = 3_600_000;

/** A Claude reading older than this is no reading for the lean. */
export const LEAN_READING_MAX_AGE_MS = 30 * 60_000;

/** At or above this Claude 5-hour percent, the lean is pi and Opus is off. */
export const LEAN_FIVE_HOUR_STOP = 80;

/** Pace ratios within this distance of each other, or of 1 for Claude, are even. */
export const LEAN_BAND = 0.15;

/** A window's elapsed fraction is read as at least this, so the start of a window cannot inflate a ratio. */
export const LEAN_ELAPSED_FLOOR = 0.05;

/** A repo's Fable sweep is due at this many code landings past its marker (docs/design/spend-pace.md § Sweep due). */
export const SWEEP_DUE_LANDINGS = 40;

/** The sweep gate's Claude 7-day ratio at or under which the gate's pace term is met. */
export const SWEEP_PACE_MAX = 0.85;

/** The sweep gate's floor: at least this percent of the 7-day quota left. Revisit: registry row `sweep-floor-review`. */
export const SWEEP_WEEK_LEFT_MIN = 30;

/** A started sweep whose last heartbeat is older than this reads abandoned. A bookkeeping default, not an owner ruling. */
export const SWEEP_HEARTBEAT_MAX_MS = 6 * 3_600_000;

/** A process waits for a peer's fetch this many polls of LOCK_POLL_MS, then gives up. */
export const LOCK_WAIT_POLLS = 100;
export const LOCK_POLL_MS = 100;

/** A fetch lock whose owner never wrote its pid is broken after this long. */
export const LOCK_UNWRITTEN_MS = 30_000;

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
