/**
 * Provider quota/usage for the footer's row-3 slot.
 *
 * One descriptor per provider (`{ provider, endpoint, auth, parse }`),
 * one fetch path, one cache slot, one segment renderer. A provider's
 * differences are data: the parts its `parse` returns, the header its `auth`
 * builds, and the optional render-time `prefix` (z.ai's peak multiplier).
 * Adding a provider is a descriptor, not a second fetcher and not a second
 * renderer.
 *
 * Endpoints — undocumented except MiniMax's; `kimi-coding` probed 2026-11-03
 * (docs/design/quota-footer.md records the response shape):
 *   zai          GET https://api.z.ai/api/monitor/usage/quota/limit            (bare key)
 *   minimax      GET https://api.minimax.io/v1/api/openplatform/coding_plan/remains
 *   minimax-cn   GET https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains
 *   opencode-go  GET https://opencode.ai/zen/go/v1/usage
 *   kimi-coding  GET https://api.kimi.com/coding/v1/usages
 *
 * Display: used percentage per window with the shared pressure colours (≥85
 * error, ≥60 warning, else success), plus time to reset, plus %-through the
 * window where its length is knowable (owner display specs:
 * decisions/external-tools/006 for Go, 008 for Kimi).
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { warn } from "./safe-notify.ts";
import { METERED_PLANS, planForProvider } from "./spend-pace/config.ts";

/** The footer theme surface a segment needs. */
export type QuotaTheme = { fg: (color: string, text: string) => string };

/** A stalled usage endpoint must not hold the footer's fetch open. */
export const QUOTA_TIMEOUT_MS = 5000;

/** %-through a window, given the render instant and the window's reset instant. */
export type ThroughFn = (nowMs: number, resetAtMs: number) => number;

/**
 * One piece of the rendered segment.
 *
 * `dropOrder` is the width-ladder priority: 0 is never dropped, and when the
 * segment overflows the highest order goes first. The orders are what the
 * pre-refactor per-provider ladders did — z.ai drops its monthly MCP cap, then
 * the plan tier, and never a token window; Go drops its monthly window, then
 * its weekly one. `tests/footer-quota-characterisation.test.ts` pins both.
 */
export type QuotaPart =
	| { kind: "prefix"; color: string; text: string; dropOrder: 0 }
	| {
			kind: "window";
			label: string;
			usedPct: number;
			resetAtMs?: number;
			throughOf?: ThroughFn;
			/** A percent window is never capped; the capped variant carries no percent. */
			capped?: false;
			dropOrder: number;
	  }
	| { kind: "window"; label: string; capped: true; dropOrder: number }
	| { kind: "tier"; text: string; dropOrder: number };

export interface QuotaSnapshot {
	/** The provider whose numbers these are; a stale one never renders. */
	provider: string;
	/** Display order. */
	parts: QuotaPart[];
	/**
	 * What the segment returns when even its first part exceeds the width
	 * budget: "clip" returns that part whole (the footer line-clips it),
	 * "truncate" ellipsises it. Each provider keeps its pre-refactor behaviour.
	 */
	overflow: "clip" | "truncate";
}

/** Render-time reference instants. */
export interface QuotaTime {
	/** Drives the z.ai peak/off-peak prefix. */
	now?: Date;
	/** Drives reset durations and %-through. Defaults to `now`. */
	resetNow?: Date;
}

export type QuotaWarn = (detail: string) => void;

export interface QuotaDescriptor {
	/** pi model provider id — what `ctx.model.provider` reports. */
	provider: string;
	endpoint: string;
	/** Authorization header value: z.ai takes the bare key, the rest Bearer. */
	auth: (key: string) => string;
	/** Endpoint payload → segment parts, or undefined when it carries no quota. */
	parse: (json: unknown, ctx: { now: number; warn: QuotaWarn }) => QuotaPart[] | undefined;
	/** The segment's overflow policy when even its first part exceeds the width. */
	overflow: QuotaSnapshot["overflow"];
	/** Render-time leading part (z.ai's peak/off-peak multiplier). */
	prefix?: (modelId: string | undefined, now: Date) => { color: string; text: string } | undefined;
	/** Mapping for callers holding the already-normalised token-window shape. */
	fromQuotaData?: (quota: QuotaData) => QuotaPart[];
}

/**
 * Attach provider identity to parsed parts. The one place a snapshot's
 * `provider` is set, so a descriptor cannot hand back another provider's
 * numbers (a MiniMax payload under `minimax-cn` included).
 */
function snapshotFor(descriptor: QuotaDescriptor, parts: QuotaPart[]): QuotaSnapshot {
	return { provider: descriptor.provider, parts, overflow: descriptor.overflow };
}

// ---------------------------------------------------------------------------
// Shared formatting
// ---------------------------------------------------------------------------

/** Percentage with the shared pressure-colour thresholds (≥85 error, ≥60 warning). */
function colorUsedPct(theme: QuotaTheme, usedPct: number): string {
	const pct = `${usedPct}%`;
	if (usedPct >= 85) return theme.fg("error", pct);
	if (usedPct >= 60) return theme.fg("warning", pct);
	return theme.fg("success", pct);
}

/**
 * Compact duration until a reset from a Unix-ms timestamp.
 * Returns "" when the timestamp is missing or already past — a past reset is
 * replaced by the next poll, never rendered as "0m".
 *   <1h → "47m",   <1d → "4.9h",   ≥1d → "6.5d"
 */
export function formatResetDuration(nextResetTime: number | undefined, nowMs: number): string {
	if (!nextResetTime) return "";
	const deltaMs = nextResetTime - nowMs;
	if (deltaMs <= 0) return "";
	const mins = deltaMs / 60000;
	if (mins < 60) return `${Math.round(mins)}m`;
	const hrs = mins / 60;
	if (hrs < 24) return `${hrs.toFixed(1)}h`;
	return `${(hrs / 24).toFixed(1)}d`;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** %-through the current 7d window (start = resetsAt − 7d). Clamped to 0..100. */
export function weeklyThroughPercent(now: number, resetsAtMs: number): number {
	const start = resetsAtMs - WEEK_MS;
	return Math.max(0, Math.min(100, ((now - start) / WEEK_MS) * 100));
}

/** %-through the current billing-month window (start = resetsAt minus one
 * calendar month). Clamped to 0..100. */
export function monthlyThroughPercent(now: number, resetsAtMs: number): number {
	const start = new Date(resetsAtMs);
	start.setMonth(start.getMonth() - 1);
	const startMs = start.getTime();
	const len = resetsAtMs - startMs;
	if (!(len > 0)) return 0;
	return Math.max(0, Math.min(100, ((now - startMs) / len) * 100));
}

function formatPart(part: QuotaPart, theme: QuotaTheme, resetNowMs: number): string {
	switch (part.kind) {
		case "prefix":
			return theme.fg(part.color, part.text);
		case "tier":
			return theme.fg("dim", `· ${part.text}`);
		case "window": {
			if (part.capped === true) return theme.fg("error", `${part.label}:cap`);
			const bits = [`${part.label}:${colorUsedPct(theme, part.usedPct)}`];
			if (part.throughOf && part.resetAtMs !== undefined) {
				bits.push(theme.fg("dim", `thru${Math.round(part.throughOf(resetNowMs, part.resetAtMs))}%`));
			}
			const reset = formatResetDuration(part.resetAtMs, resetNowMs);
			if (reset) bits.push(theme.fg("dim", reset));
			return bits.join(" ");
		}
	}
}

// ---------------------------------------------------------------------------
// The renderer
// ---------------------------------------------------------------------------

/**
 * Render a snapshot as the footer's quota segment.
 *
 * Gated twice: the provider must have a row (a descriptor, or a metered plan
 * whose numbers are stored state), and the snapshot must carry that same
 * provider — so a cached z.ai snapshot cannot render under a switched model.
 */
export function renderQuotaSnapshot(
	snapshot: QuotaSnapshot | undefined,
	provider: string | undefined,
	modelId: string | undefined,
	width: number,
	theme: QuotaTheme,
	time?: QuotaTime,
): string {
	if (!snapshot || !provider || snapshot.provider !== provider) return "";
	const descriptor = quotaDescriptorFor(provider);
	if (!descriptor && !planForProvider(provider)) return "";

	// No windows means nothing to say — a provider with no quota in its payload
	// renders nothing, and that includes its own prefix.
	if (snapshot.parts.length === 0) return "";

	const resetNowMs = (time?.resetNow ?? time?.now ?? new Date()).getTime();
	const prefix = descriptor?.prefix?.(modelId, time?.now ?? time?.resetNow ?? new Date());
	const parts: QuotaPart[] = prefix
		? [{ kind: "prefix", ...prefix, dropOrder: 0 }, ...snapshot.parts]
		: snapshot.parts;

	const text = (live: QuotaPart[]) =>
		live.map((part) => formatPart(part, theme, resetNowMs)).join(" ");

	let live = parts;
	while (visibleWidth(text(live)) > width) {
		let dropIndex = -1;
		let dropOrder = 0;
		for (let i = 0; i < live.length; i++) {
			const order = live[i]!.dropOrder;
			if (order > 0 && order >= dropOrder) {
				dropOrder = order;
				dropIndex = i;
			}
		}
		if (dropIndex < 0) break;
		live = live.filter((_, i) => i !== dropIndex);
	}

	const segment = text(live);
	if (visibleWidth(segment) <= width) return segment;
	const first = formatPart(parts[0]!, theme, resetNowMs);
	return snapshot.overflow === "truncate"
		? truncateToWidth(first, width, theme.fg("dim", "..."))
		: first;
}

// ---------------------------------------------------------------------------
// Token-window shape (z.ai, MiniMax): unit 3 = 5h, 6 = 7d, 5 = monthly MCP cap
// ---------------------------------------------------------------------------

export interface QuotaLimitItem {
	type: string;
	unit: number;
	percentage: number;
	usage: number;
	currentValue: number;
	nextResetTime?: number;
}

export interface QuotaData {
	level: string;
	limits: QuotaLimitItem[];
}

/** Window label per payload unit. */
const QUOTA_LABELS: Record<number, string> = {
	3: "5h",
	6: "7d",
	5: "MCP",
};

/**
 * Parts for a token-window payload.
 *
 * A payload with no renderable window yields no parts at all — no `5h`/`7d`
 * and no `MCP` means nothing to say, tier included (pre-refactor behaviour,
 * pinned by the characterisation suite).
 */
function tokenWindowParts(quota: QuotaData): QuotaPart[] {
	const parts: QuotaPart[] = [];
	for (const unit of [3, 6] as const) {
		const entry = quota.limits.find((l) => l.unit === unit);
		if (!entry) continue;
		parts.push({
			kind: "window",
			label: QUOTA_LABELS[unit] ?? `u${unit}`,
			usedPct: entry.percentage,
			resetAtMs: entry.nextResetTime,
			dropOrder: 0,
		});
	}
	const mcp = quota.limits.find((l) => l.unit === 5);
	if (mcp && mcp.currentValue > 0) {
		parts.push({ kind: "window", label: "MCP", usedPct: mcp.percentage, dropOrder: 2 });
	}
	if (parts.length === 0) return [];
	const tier = quota.level.toLowerCase();
	if (tier) parts.push({ kind: "tier", text: tier, dropOrder: 1 });
	return parts;
}

/**
 * Determine the z.ai peak/off-peak quota multiplier for a model.
 * Peak hours: 14:00–18:00 Beijing time (Asia/Shanghai, UTC+8). Off-peak: 2×
 * (1× promo through 2026-09-30; hard-coded 2× until then).
 */
export function getZaiMultiplier(modelId: string | undefined, now?: Date): 3 | 2 | undefined {
	if (!modelId) return undefined;
	const lower = modelId.toLowerCase();
	if (!lower.includes("glm-5.2") && !lower.includes("glm-5-turbo")) return undefined;

	const beijing = new Date(
		(now ?? new Date()).toLocaleString("en-US", { timeZone: "Asia/Shanghai" }),
	);
	const hour = beijing.getHours();

	if (hour >= 14 && hour < 18) return 3;
	return 2;
}

function zaiPrefix(modelId: string | undefined, now: Date): { color: string; text: string } | undefined {
	const mult = getZaiMultiplier(modelId, now);
	if (mult === 3) return { color: "warning", text: "3\u00d7" };
	if (mult === 2) return { color: "dim", text: "2\u00d7" };
	return undefined;
}

interface ZaiPayload {
	code?: number;
	data?: { level?: string; limits?: QuotaLimitItem[] };
	success?: boolean;
}

interface MinimaxPayload {
	model_remains?: Array<{
		model_name?: string;
		current_interval_remaining_percent?: number;
		current_weekly_remaining_percent?: number;
		remains_time?: number;
		weekly_remains_time?: number;
		current_interval_status?: number;
	}>;
	base_resp?: { status_code?: number; status_msg?: string };
}

/**
 * One descriptor per token-window provider. z.ai and the two MiniMax hosts
 * differ only in endpoint and payload parser; the shared shape — gating,
 * ladder, tier, overflow policy — is built here once, so a third host is one
 * line in the table.
 */
function tokenWindowDescriptor(
	provider: string,
	endpoint: string,
	auth: (key: string) => string,
	parse: (json: unknown, ctx: { now: number; warn: QuotaWarn }) => QuotaPart[] | undefined,
	prefix?: QuotaDescriptor["prefix"],
): QuotaDescriptor {
	return {
		provider,
		endpoint,
		auth,
		parse,
		overflow: "clip",
		prefix,
		fromQuotaData: tokenWindowParts,
	};
}

// ---------------------------------------------------------------------------
// OpenCode Go shape: three plan windows, %-through on weekly and monthly
// ---------------------------------------------------------------------------

export type UsageWindow = { percent: number; resetsAtMs?: number };
export type PlanUsage = {
	rolling?: UsageWindow;
	weekly?: UsageWindow;
	monthly?: UsageWindow;
};

export type GoUsageWindow = { percent: number; resetsAtMs: number };
export type GoUsage = {
	rolling?: GoUsageWindow;
	weekly?: GoUsageWindow;
	monthly?: GoUsageWindow;
};

/** Normalize the /zen/go/v1/usage payload. Windows missing a percent or a
 * parseable resetsAt are skipped; nothing usable → undefined. */
export function normalizeGoUsage(json: unknown): GoUsage | undefined {
	const root = (json as { usage?: Record<string, unknown> })?.usage;
	if (!root || typeof root !== "object") return undefined;
	const out: GoUsage = {};
	for (const key of ["rolling", "weekly", "monthly"] as const) {
		const w = root[key] as { percent?: unknown; resetsAt?: unknown } | undefined;
		if (!w || typeof w.percent !== "number" || typeof w.resetsAt !== "string") continue;
		const ms = Date.parse(w.resetsAt);
		if (!Number.isFinite(ms)) continue;
		out[key] = { percent: Math.round(w.percent), resetsAtMs: ms };
	}
	return out.rolling || out.weekly || out.monthly ? out : undefined;
}

export const GO_PROVIDER: string = METERED_PLANS["opencode-go"].providers[0];
export const OPENAI_PROVIDER: string = METERED_PLANS.openai.providers[0];
export const CODEX_USAGE_ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";

/**
 * Extract `chatgpt_account_id` from an OpenAI Codex OAuth JWT payload without logging
 * or verifying the token. Returns undefined for non-JWT tokens or missing claims.
 */
export function codexAccountIdFromJwt(accessToken: string): string | undefined {
	const parts = accessToken.split(".");
	if (parts.length !== 3 || !parts[1]) return undefined;
	try {
		const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (parts[1].length % 4)) % 4);
		const claims = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
		const auth = claims["https://api.openai.com/auth"] as { chatgpt_account_id?: unknown } | undefined;
		return typeof auth?.chatgpt_account_id === "string" && auth.chatgpt_account_id !== ""
			? auth.chatgpt_account_id
			: undefined;
	} catch {
		return undefined;
	}
}

interface CodexRateWindow {
	used_percent?: unknown;
	limit_window_seconds?: unknown;
	reset_at?: unknown;
}

/**
 * Normalize `GET https://chatgpt.com/backend-api/wham/usage`.
 * Classifies `primary_window` and `secondary_window` by `limit_window_seconds`
 * rather than slot name (`prolite` exposes only a 604800 s weekly primary window,
 * whereas Plus/Pro expose 18000 s 5h primary + 604800 s 7d secondary).
 */
export function normalizeCodexUsage(json: unknown): PlanUsage | undefined {
	const rateLimit = (json as { rate_limit?: { primary_window?: unknown; secondary_window?: unknown } })?.rate_limit;
	if (!rateLimit || typeof rateLimit !== "object") return undefined;
	const out: PlanUsage = {};
	for (const raw of [rateLimit.primary_window, rateLimit.secondary_window]) {
		// Absent (`null`/`undefined`) is expected (e.g. `prolite` has `secondary_window: null`).
		if (raw === undefined || raw === null) continue;
		// Present but malformed: reject the whole payload rather than silently dropping a cap window.
		if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
		const w = raw as CodexRateWindow;
		if (
			typeof w.used_percent !== "number" ||
			!Number.isFinite(w.used_percent) ||
			typeof w.limit_window_seconds !== "number" ||
			!Number.isFinite(w.limit_window_seconds) ||
			w.limit_window_seconds <= 0 ||
			typeof w.reset_at !== "number" ||
			!Number.isFinite(w.reset_at)
		) {
			return undefined;
		}
		const entry: UsageWindow = {
			percent: Math.round(Math.max(0, Math.min(100, w.used_percent))),
			resetsAtMs: w.reset_at * 1000,
		};
		if (w.limit_window_seconds <= 24 * 3600) out.rolling = entry;
		else if (w.limit_window_seconds <= 14 * 86_400) out.weekly = entry;
		else out.monthly = entry;
	}
	return out.rolling || out.weekly || out.monthly ? out : undefined;
}

/** OpenAI's real usage windows as footer segments (5h if present, 7d with %-through, or `cap` when refused). */
export function openaiParts(usage: PlanUsage, capped = false): QuotaPart[] {
	if (capped) {
		const parts: QuotaPart[] = [];
		if (usage.rolling) parts.push({ kind: "window", label: "5h", capped: true, dropOrder: 0 });
		parts.push({ kind: "window", label: "7d", capped: true, dropOrder: usage.rolling ? 1 : 0 });
		return parts;
	}
	const parts: QuotaPart[] = [];
	if (usage.rolling) {
		parts.push({
			kind: "window",
			label: "5h",
			usedPct: usage.rolling.percent,
			resetAtMs: usage.rolling.resetsAtMs,
			dropOrder: 0,
		});
	}
	if (usage.weekly) {
		parts.push({
			kind: "window",
			label: "7d",
			usedPct: usage.weekly.percent,
			resetAtMs: usage.weekly.resetsAtMs,
			throughOf: weeklyThroughPercent,
			dropOrder: usage.rolling ? 1 : 0,
		});
	}
	return parts;
}

/** The footer's openai row from a Codex usage reading (fetched or stored), with optional active cap. */
export function openaiSnapshot(usage: PlanUsage, capped = false): QuotaSnapshot {
	return { provider: OPENAI_PROVIDER, parts: openaiParts(usage, capped), overflow: "truncate" };
}

/** Go's three windows as segments — the display spec is decisions/external-tools/006:
 *  rolling percent + time left; weekly and monthly percent + %-through + time left.
 *  @for-testing the Go rows hand it an already-normalised `GoUsage`
 *  (`tests/helpers/quota-render.ts`); production reaches it through
 *  `goDescriptor.parse`. */
export function goParts(usage: GoUsage): QuotaPart[] {
	const parts: QuotaPart[] = [];
	if (usage.rolling) {
		parts.push({
			kind: "window",
			label: "5h",
			usedPct: usage.rolling.percent,
			resetAtMs: usage.rolling.resetsAtMs,
			dropOrder: 0,
		});
	}
	if (usage.weekly) {
		parts.push({
			kind: "window",
			label: "7d",
			usedPct: usage.weekly.percent,
			resetAtMs: usage.weekly.resetsAtMs,
			throughOf: weeklyThroughPercent,
			dropOrder: 1,
		});
	}
	if (usage.monthly) {
		parts.push({
			kind: "window",
			label: "mo",
			usedPct: usage.monthly.percent,
			resetAtMs: usage.monthly.resetsAtMs,
			throughOf: monthlyThroughPercent,
			dropOrder: 2,
		});
	}
	return parts;
}

// ---------------------------------------------------------------------------
// Kimi Code shape: 5h and monthly coding-plan windows with used ratios
// ---------------------------------------------------------------------------

export type KimiUsageWindow = { usedPct: number; resetsAtMs: number };
export type KimiUsage = {
	rolling?: KimiUsageWindow;
	monthly?: KimiUsageWindow;
};

/**
 * Normalize GET /coding/v1/usages. The payload's `usages` block carries a
 * used ratio plus an absolute reset instant per window; the ratio is the
 * precise series (the `limits` array beside it holds rounded strings for the
 * same 5h window). `limit_month_code` is the coding plan's monthly series.
 */
export function normalizeKimiUsage(json: unknown): KimiUsage | undefined {
	const usages = (json as { usages?: Record<string, unknown> })?.usages;
	if (!usages || typeof usages !== "object") return undefined;
	const read = (key: string): KimiUsageWindow | undefined => {
		const w = usages[key] as { used_ratio?: unknown; reset_time?: unknown } | undefined;
		if (!w || typeof w.used_ratio !== "number" || typeof w.reset_time !== "string") return undefined;
		const ms = Date.parse(w.reset_time);
		if (!Number.isFinite(ms)) return undefined;
		return { usedPct: Math.round(Math.max(0, Math.min(1, w.used_ratio)) * 100), resetsAtMs: ms };
	};
	const out: KimiUsage = {};
	const rolling = read("limit_5h");
	if (rolling) out.rolling = rolling;
	const monthly = read("limit_month_code");
	if (monthly) out.monthly = monthly;
	return out.rolling || out.monthly ? out : undefined;
}

/** Kimi's windows as segments — the Go display shape: rolling percent + time
 * left; monthly percent + %-through + time left (decisions/external-tools/008). */
function kimiParts(usage: KimiUsage): QuotaPart[] {
	const parts: QuotaPart[] = [];
	if (usage.rolling) {
		parts.push({
			kind: "window",
			label: "5h",
			usedPct: usage.rolling.usedPct,
			resetAtMs: usage.rolling.resetsAtMs,
			dropOrder: 0,
		});
	}
	if (usage.monthly) {
		parts.push({
			kind: "window",
			label: "mo",
			usedPct: usage.monthly.usedPct,
			resetAtMs: usage.monthly.resetsAtMs,
			throughOf: monthlyThroughPercent,
			dropOrder: 1,
		});
	}
	return parts;
}

// ---------------------------------------------------------------------------
// The descriptor table
// ---------------------------------------------------------------------------

const MINIMAX_ENDPOINTS: Record<string, string> = {
	minimax: "https://api.minimax.io/v1/api/openplatform/coding_plan/remains",
	"minimax-cn": "https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains",
};

const bearer = (key: string) => `Bearer ${key}`;
const bare = (key: string) => key;

/** z.ai: quota/limit carries `data.limits`; a pay-as-you-go key carries none,
 * which renders nothing. No key-prefix heuristic — the response is the authority. */
function zaiParts(json: unknown, { warn }: { now: number; warn: QuotaWarn }): QuotaPart[] | undefined {
	const payload = json as ZaiPayload;
	if (!payload?.data?.limits || payload.success === false) {
		warn("response missing limits field");
		return undefined;
	}
	return tokenWindowParts({ level: payload.data.level ?? "unknown", limits: payload.data.limits });
}

/**
 * MiniMax: documented in platform.minimax.io/docs/token-plan/faq ("Method 2:
 * Use the API Endpoint"). Prefers the "general" (text-model) bucket and
 * normalizes remaining percentages to used. Status 1 normal / 2 exhausted /
 * 3 unlimited; only the notable states surface as the tier.
 */
function minimaxParts(json: unknown, { now, warn }: { now: number; warn: QuotaWarn }): QuotaPart[] | undefined {
	const payload = json as MinimaxPayload;
	if (payload?.base_resp?.status_code !== 0) {
		warn(`API error ${payload?.base_resp?.status_code} ${payload?.base_resp?.status_msg ?? ""}`.trim());
		return undefined;
	}
	const buckets = payload.model_remains;
	if (!buckets || buckets.length === 0) {
		warn("response has no model_remains");
		return undefined;
	}
	// `buckets` is non-empty here; the arm above returned otherwise.
	const bucket = (buckets.find((b) => b.model_name === "general") ?? buckets[0])!;
	const fivePct = bucket.current_interval_remaining_percent;
	const weeklyPct = bucket.current_weekly_remaining_percent;
	if (typeof fivePct !== "number" || typeof weeklyPct !== "number") {
		warn("response missing percentage fields");
		return undefined;
	}
	const parts: QuotaPart[] = [
		{
			kind: "window",
			label: "5h",
			usedPct: Math.max(0, Math.min(100, 100 - fivePct)),
			resetAtMs: typeof bucket.remains_time === "number" ? now + bucket.remains_time : undefined,
			dropOrder: 0,
		},
		{
			kind: "window",
			label: "7d",
			usedPct: Math.max(0, Math.min(100, 100 - weeklyPct)),
			resetAtMs:
				typeof bucket.weekly_remains_time === "number" ? now + bucket.weekly_remains_time : undefined,
			dropOrder: 0,
		},
	];
	const tier =
		bucket.current_interval_status === 2
			? "exhausted"
			: bucket.current_interval_status === 3
				? "unlimited"
				: "";
	if (tier) parts.push({ kind: "tier", text: tier, dropOrder: 1 });
	return parts;
}

/** The footer's Go row from a usage reading (fetched or stored), as the fetch path builds it. */
export function goSnapshot(usage: GoUsage): QuotaSnapshot {
	return snapshotFor(goDescriptor, goParts(usage));
}

/** Go's normalised usage; no usable window warns and yields undefined. */
function goUsageOf(json: unknown, warn: QuotaWarn): GoUsage | undefined {
	const usage = normalizeGoUsage(json);
	if (!usage) warn("response missing usage windows");
	return usage;
}

const goDescriptor: QuotaDescriptor = {
	provider: GO_PROVIDER,
	endpoint: "https://opencode.ai/zen/go/v1/usage",
	auth: bearer,
	parse: (json, { warn }) => {
		const usage = goUsageOf(json, warn);
		return usage ? goParts(usage) : undefined;
	},
	overflow: "truncate",
};

const kimiDescriptor: QuotaDescriptor = {
	provider: "kimi-coding",
	endpoint: "https://api.kimi.com/coding/v1/usages",
	auth: bearer,
	parse: (json, { warn }) => {
		const usage = normalizeKimiUsage(json);
		if (!usage) {
			warn("response missing usages.limit_5h / usages.limit_month_code");
			return undefined;
		}
		return kimiParts(usage);
	},
	overflow: "truncate",
};

export const QUOTA_DESCRIPTORS: readonly QuotaDescriptor[] = [
	tokenWindowDescriptor("zai", "https://api.z.ai/api/monitor/usage/quota/limit", bare, zaiParts, zaiPrefix),
	tokenWindowDescriptor("minimax", MINIMAX_ENDPOINTS.minimax!, bearer, minimaxParts),
	tokenWindowDescriptor("minimax-cn", MINIMAX_ENDPOINTS["minimax-cn"]!, bearer, minimaxParts),
	goDescriptor,
	kimiDescriptor,
];

const BY_PROVIDER = new Map(QUOTA_DESCRIPTORS.map((d) => [d.provider, d]));

export function quotaDescriptorFor(provider: string | undefined): QuotaDescriptor | undefined {
	return provider ? BY_PROVIDER.get(provider) : undefined;
}

// ---------------------------------------------------------------------------
// The fetch path
// ---------------------------------------------------------------------------

/** Providers already warned this process, so a dead endpoint warns once. */
const warned = new Set<string>();

/** Clear the warn-once memory (footer dispose, tests). */
export function resetQuotaWarnings(): void {
	warned.clear();
}

/** Warn once per provider per process (exported so a caller that resolves a key
 *  outside the fetch path reports through the same dedupe). */
export function warnOnce(provider: string, detail: string): void {
	if (warned.has(provider)) return;
	warned.add(provider);
	warn(`[footer-session-id] ${provider} quota: ${detail}`);
}

async function fetchJsonWithTimeout<T>(
	provider: string,
	endpoint: string,
	headers: Record<string, string>,
	use: (json: unknown) => T,
): Promise<T | undefined> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), QUOTA_TIMEOUT_MS);
	const warn: QuotaWarn = (detail) => warnOnce(provider, detail);
	try {
		const res = await fetch(endpoint, { headers, signal: controller.signal });
		if (!res.ok) {
			warn(`fetch failed: HTTP ${res.status}`);
			return undefined;
		}
		return use(await res.json());
	} catch (err: unknown) {
		warn(`fetch error: ${err instanceof Error ? err.message : String(err)}`);
		return undefined;
	} finally {
		clearTimeout(timeoutId);
	}
}

/**
 * Fetch one provider's endpoint and pass its JSON to `use`. Returns undefined
 * on any failure, including a throw from `use`, so the caller keeps whatever
 * it had cached and a transient error does not blank the footer. Every failure
 * warns once per provider per process.
 */
function fetchQuotaJson<T>(
	descriptor: QuotaDescriptor,
	apiKey: string,
	use: (json: unknown) => T,
): Promise<T | undefined> {
	return fetchJsonWithTimeout(descriptor.provider, descriptor.endpoint, { Authorization: descriptor.auth(apiKey) }, use);
}

/**
 * Fetch and parse one provider's quota. Returns undefined on any failure
 * (see `fetchQuotaJson`).
 */
export async function fetchQuotaSnapshot(
	descriptor: QuotaDescriptor,
	apiKey: string,
	now: number = Date.now(),
): Promise<QuotaSnapshot | undefined> {
	const warn: QuotaWarn = (detail) => warnOnce(descriptor.provider, detail);
	const parts = await fetchQuotaJson(descriptor, apiKey, (json) => descriptor.parse(json, { now, warn }));
	return parts ? snapshotFor(descriptor, parts) : undefined;
}

/** Go's usage windows for the spend-pace anchor, through the footer's fetch path
 *  (same endpoint, timeout and warn-once). Undefined on any failure. */
export function fetchGoUsage(apiKey: string): Promise<GoUsage | undefined> {
	return fetchQuotaJson(goDescriptor, apiKey, (json) => goUsageOf(json, (d) => warnOnce(GO_PROVIDER, d)));
}

/**
 * OpenAI's usage windows via the Codex usage API (`openai-codex` OAuth token only;
 * model calls never route through `openai-codex`). Never logs the token or account id.
 */
export function fetchCodexUsage(accessToken: string, accountId?: string): Promise<PlanUsage | undefined> {
	const headers: Record<string, string> = {
		Authorization: `Bearer ${accessToken}`,
		Accept: "application/json",
		"User-Agent": "codex-cli",
	};
	const resolvedAccountId = accountId ?? codexAccountIdFromJwt(accessToken);
	if (resolvedAccountId) headers["ChatGPT-Account-Id"] = resolvedAccountId;
	return fetchJsonWithTimeout(OPENAI_PROVIDER, CODEX_USAGE_ENDPOINT, headers, (json) => {
		const usage = normalizeCodexUsage(json);
		if (!usage) warnOnce(OPENAI_PROVIDER, "response missing rate_limit windows");
		return usage;
	});
}
