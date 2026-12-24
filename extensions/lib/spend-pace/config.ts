/**
 * The spend pace's one table of numbers (WO-rate-gate § Spend pace, owner
 * 2026-12-04: O1 to O7 as recommended, and the hold gating on the provider's
 * percentages; WO-provider-spend-holds, owner 2026-12-22: every provider uses
 * the same class tiers against its own remaining-use reading). The gate works
 * in the provider's used percent: a window is 100.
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

export type WindowName = "rolling" | "weekly" | "monthly";

/** The period window that drives a plan's daily pace allowance. */
export type PaceWindowName = "monthly" | "weekly";

/** Where a plan's real usage reading comes from. */
export type PlanReadingSource = "opencode-go" | "openai-codex" | "claude-file" | "agy-cli";

export interface MeteredPlan {
	/** The pi model providers whose spend this plan records and whose requests this plan holds. */
	providers: readonly string[];
	/**
	 * The pi auth provider whose credential reads this plan's usage, when different from
	 * `providers[0]`. Usage reads only: model calls never route through this provider.
	 */
	usageAuthProvider?: string;
	/** Dollars per 100% of each window (measurement/implied-rate calibration only). */
	allowance: Partial<Record<WindowName, number>>;
	/** Where this plan's usage reading comes from (source.ts). */
	readingSource: PlanReadingSource;
	/** Period window that drives daily pace allowance (`monthly` 28-31d or `weekly` 7d). */
	paceWindow: PaceWindowName;
	/** Windows required for a fetched reading to be persisted as a complete anchor. */
	requiredWindows: readonly WindowName[];
	/** Maximum age of a stored reading before the plan's gate fails open. */
	maxAgeMs: number;
	/** Whether pi's footer renders a quota row for this plan. */
	hasFooterRow: boolean;
	/** Provider refusal texts that mean the plan is capped. Empty: the provider reports no cap. */
	capErrors: readonly RegExp[];
	/** Display label for multi-provider sweep admission; omitted when the plan does not participate in sweeps. */
	sweepLabel?: string;
}

/** The surplus is paid out over this many days (owner 2026-12-03). */
export const SURPLUS_DAYS = 7;

/** A stored anchor older than this is refreshed before use. */
export const ANCHOR_REFRESH_MS = 60_000;

/** A stored opencode-go anchor older than this is no anchor: the gate fails open (owner O3). Five refresh cycles. */
export const ANCHOR_MAX_AGE_MS = 5 * ANCHOR_REFRESH_MS;

/** A Claude, GPT or Gemini reading older than this is no reading for the gate, lean or sweep. */
export const LEAN_READING_MAX_AGE_MS = 30 * 60_000;

/**
 * The one table of shared provider plans: their pi providers, usage auth, windows,
 * reading sources, staleness bounds and footer/sweep participation.
 *
 * `agy`'s own 3P Claude quota (`agy-3p`) is deliberately outside this table: it is
 * reserved for `agy`'s own decorrelated reviews and never shared with other providers
 * or the sweep pool (owner 2026-12-22).
 */
export const METERED_PLANS = {
	"opencode-go": {
		providers: ["opencode-go"],
		usageAuthProvider: "opencode-go",
		allowance: { rolling: 40, weekly: 100, monthly: 200 },
		readingSource: "opencode-go",
		paceWindow: "monthly",
		requiredWindows: ["rolling", "weekly", "monthly"],
		maxAgeMs: ANCHOR_MAX_AGE_MS,
		hasFooterRow: true,
		capErrors: [],
	},
	openai: {
		providers: ["openai"],
		usageAuthProvider: "openai-codex",
		allowance: {},
		readingSource: "openai-codex",
		paceWindow: "weekly",
		requiredWindows: ["weekly"],
		maxAgeMs: LEAN_READING_MAX_AGE_MS,
		hasFooterRow: true,
		capErrors: [/subscription_sharing_usage_limit_exceeded/, /subscription_sharing_usage_unavailable/],
		sweepLabel: "GPT",
	},
	claude: {
		providers: [],
		allowance: {},
		readingSource: "claude-file",
		paceWindow: "weekly",
		requiredWindows: ["weekly"],
		maxAgeMs: LEAN_READING_MAX_AGE_MS,
		hasFooterRow: false,
		capErrors: [],
		sweepLabel: "Claude",
	},
	gemini: {
		providers: [],
		allowance: {},
		readingSource: "agy-cli",
		paceWindow: "weekly",
		requiredWindows: ["weekly"],
		maxAgeMs: LEAN_READING_MAX_AGE_MS,
		hasFooterRow: false,
		capErrors: [],
		sweepLabel: "Gemini",
	},
} as const satisfies Record<string, MeteredPlan>;

export type PlanName = keyof typeof METERED_PLANS;
export interface Plan extends MeteredPlan {
	name: PlanName;
}

/** All shared plan names in table order, derived once from `METERED_PLANS`. */
export const METERED_PLAN_NAMES: readonly PlanName[] = Object.keys(METERED_PLANS) as PlanName[];

/**
 * Plans that participate in multi-provider review sweeps, derived directly from
 * `METERED_PLANS` (`sweepLabel !== undefined`) in table order. One declaration.
 */
export const SWEEP_PLAN_NAMES: readonly PlanName[] = (
	Object.entries(METERED_PLANS) as [PlanName, MeteredPlan][]
)
	.filter(([, plan]) => plan.sweepLabel !== undefined)
	.map(([name]) => name);

export type SweepPlanName = PlanName;

/** Private storage key for `agy`'s own 3P (Claude Opus/Sonnet) quota, never in `METERED_PLANS`. */
export const AGY_3P_STATE_NAME = "agy-3p" as const;

/**
 * The state directory for `plan` under `dir`: `opencode-go` keeps the root directory
 * for compatibility with existing anchors, day-open files and episodes; every other
 * plan lives in `plans/<plan>`.
 */
export function planStateDir(dir: string, plan: PlanName | typeof AGY_3P_STATE_NAME): string {
	return plan === "opencode-go" ? dir : join(dir, "plans", plan);
}

/**
 * The metered plan a pi model provider belongs to, or undefined: the provider is not metered,
 * and nothing is recorded or held.
 */
export function planForProvider(provider: string | undefined): Plan | undefined {
	if (provider === undefined) return undefined;
	for (const [name, row] of Object.entries(METERED_PLANS)) {
		if ((row.providers as readonly string[]).includes(provider)) return { name: name as PlanName, ...row };
	}
	return undefined;
}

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

/** At or above this Claude 5-hour percent, the lean is pi and Opus is off. */
export const LEAN_FIVE_HOUR_STOP = 80;

/** Pace ratios within this distance of each other, or of 1 for Claude, are even. */
export const LEAN_BAND = 0.15;

/** A window's elapsed fraction is read as at least this, so the start of a window cannot inflate a ratio. */
export const LEAN_ELAPSED_FLOOR = 0.05;

/** A repo's Fable sweep is due at this many code landings past its marker (docs/design/spend-pace.md § Sweep due). */
export const SWEEP_DUE_LANDINGS = 40;

/** The sweep gate's 7-day ratio at or under which the gate's pace term is met. */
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
