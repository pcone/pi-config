/**
 * The Fable sweep's due rule: when a repo's sweep is due, and whether its gate lets it start.
 * Pure: no file or clock read; the caller passes the count, the started record, the provider
 * reading(s) and `now`. Rules: docs/design/spend-pace.md § Sweep due.
 */
import type { Anchor } from "./anchor.ts";
import {
	LEAN_ELAPSED_FLOOR,
	LEAN_FIVE_HOUR_STOP,
	LEAN_READING_MAX_AGE_MS,
	METERED_PLANS,
	type MeteredPlan,
	SWEEP_DUE_LANDINGS,
	SWEEP_HEARTBEAT_MAX_MS,
	SWEEP_PACE_MAX,
	SWEEP_PLAN_NAMES,
	SWEEP_WEEK_LEFT_MIN,
	type SweepPlanName,
} from "./config.ts";
import {
	type ClaudeReading,
	claudeReadingToAnchor,
	fiveHourHot,
	fiveHourHotAt,
	opusAllowedOf,
	weeklyPlanSide,
} from "./lean.ts";
import { DAY_MS } from "./pace.ts";

/** tfd's answer to `fable_sweep.py --count`. */
export type SweepCount =
	| { kind: "none" }
	| { kind: "reviewed"; marker: string }
	| { kind: "invalid" }
	| { kind: "count"; unreviewed: number; marker: string };

/** The started record a sweep writes at each step: `marker` is the `reviewed_through` it began from; `at` is epoch ms. */
export interface StartedRecord {
	marker: string;
	at: number;
}

export type SweepProgress = { kind: "none" } | { kind: "inProgress"; since: number } | { kind: "abandoned"; since: number };

export type SweepGate =
	| { kind: "open"; text: string }
	| { kind: "closed"; why: string; opensAt: number }
	| { kind: "unreadable"; why: string; opensAt: number | null };

export type SweepVerdict =
	| { kind: "no-sweep" }
	| { kind: "not-due" }
	| { kind: "unknown"; why: string }
	| { kind: "due"; unreviewed: number; marker: string; progress: SweepProgress; gate: SweepGate };

/** Per-provider anchors for multi-provider sweep admission, keyed by plans in `SWEEP_PLAN_NAMES`. */
export type SweepReadings = Partial<Record<SweepPlanName, Anchor | null>>;

const WEEK_MS = 7 * DAY_MS;

const iso = (ms: number) => new Date(ms).toISOString();

/** The floor: at least `SWEEP_WEEK_LEFT_MIN` percent of the 7-day quota left. */
const floorMet = (weekLeftPct: number) => weekLeftPct >= SWEEP_WEEK_LEFT_MIN;

/**
 * The first ms at which a single weekly+5h provider's gate could open if no more use is recorded,
 * from the reading's own 7-day and 5-hour windows whatever its age. Null when there is no 7-day
 * window with a known reset instant.
 */
export function planOpensAtOf(reading: Anchor | null): number | null {
	if (!reading?.weekly) return null;
	const week = reading.weekly;
	if (week.resetsAtMs === undefined) return reading.at;
	const resetsMs = week.resetsAtMs;
	const weekStartMs = resetsMs - WEEK_MS;
	const use = week.percent / 100;
	const need = use / SWEEP_PACE_MAX;
	const paceAt = weekStartMs + WEEK_MS * (need <= LEAN_ELAPSED_FLOOR ? 0 : need);
	const floorAt = floorMet(100 - week.percent) ? weekStartMs : resetsMs;
	const weekAt = Math.min(Math.max(paceAt, floorAt), resetsMs);
	const five = reading.rolling;
	const fiveAt = five && five.resetsAtMs !== undefined && fiveHourHotAt(five.percent) ? five.resetsAtMs : 0;
	return Math.ceil(Math.max(weekAt, fiveAt));
}

/** Claude-specific compatibility wrapper around `planOpensAtOf`. */
export function opensAtOf(reading: ClaudeReading | null): number | null {
	return planOpensAtOf(reading ? claudeReadingToAnchor(reading) : null);
}

/** Single-provider sweep gate at `now`: 5h under stop, 7d ratio ≤ `SWEEP_PACE_MAX`, and 7d quota left ≥ `SWEEP_WEEK_LEFT_MIN`. */
export function planSweepGateOf(
	label: string,
	reading: Anchor | null,
	now: number,
	maxAgeMs: number = LEAN_READING_MAX_AGE_MS,
): SweepGate {
	const side = weeklyPlanSide(label, reading, now, maxAgeMs);
	if (!side.usable) return { kind: "unreadable", why: side.why, opensAt: planOpensAtOf(reading) };
	const ratioOk = side.ratio <= SWEEP_PACE_MAX;
	const floorOk = floorMet(side.weekLeftPct);
	if (opusAllowedOf(side) && ratioOk && floorOk) return { kind: "open", text: side.text };
	const failing: string[] = [];
	if (fiveHourHot(side)) failing.push(`${label} 5h at ${side.fiveHour}% (stop ${LEAN_FIVE_HOUR_STOP}%)`);
	if (!ratioOk) failing.push(`${label} 7d ratio ${side.ratio.toFixed(2)} over ${SWEEP_PACE_MAX}`);
	if (!floorOk) failing.push(`${side.weekLeftPct}% of the 7-day quota left, under ${SWEEP_WEEK_LEFT_MIN}%`);
	if (failing.length === 0) throw new Error(`sweep gate closed with no failing term: ${side.text}`);
	const opensAt = planOpensAtOf(reading);
	if (opensAt === null) throw new Error(`a usable ${label} reading has a 7-day window`);
	return { kind: "closed", why: failing.join("; "), opensAt };
}

/** Claude-specific compatibility wrapper around `planSweepGateOf`. */
export function gateOf(reading: ClaudeReading | null, now: number): SweepGate {
	return planSweepGateOf("Claude", reading ? claudeReadingToAnchor(reading) : null, now, LEAN_READING_MAX_AGE_MS);
}

/**
 * Multi-provider sweep gate across `SWEEP_PLAN_NAMES` (`openai`, `claude`, `gemini`).
 * Open when ANY provider has headroom (listed most-weekly-quota-left first).
 * Closed when none is open and at least one is closed (earliest `opensAt` across closed providers).
 * Unreadable only when every provider is unreadable. `agy-3p` is never included.
 */
export function multiProviderSweepGateOf(readings: SweepReadings, now: number): SweepGate {
	const open: { text: string; weekLeftPct: number }[] = [];
	const closed: { why: string; opensAt: number }[] = [];
	const unreadable: { why: string; opensAt: number | null }[] = [];

	for (const plan of SWEEP_PLAN_NAMES) {
		const spec: MeteredPlan = METERED_PLANS[plan];
		const label = spec.sweepLabel;
		if (!label) throw new Error(`spend pace: sweep plan ${plan} has no sweepLabel`);
		const reading = readings[plan] ?? null;
		const gate = planSweepGateOf(label, reading, now, spec.maxAgeMs);
		if (gate.kind === "open") {
			const weekLeftPct = reading?.weekly ? 100 - reading.weekly.percent : 0;
			open.push({ text: gate.text, weekLeftPct });
		} else if (gate.kind === "closed") {
			closed.push({ why: gate.why, opensAt: gate.opensAt });
		} else {
			unreadable.push({ why: gate.why, opensAt: gate.opensAt });
		}
	}

	if (open.length > 0) {
		open.sort((a, b) => b.weekLeftPct - a.weekLeftPct);
		return { kind: "open", text: open.map((o) => o.text).join("; ") };
	}
	if (closed.length > 0) {
		const opensAt = Math.min(...closed.map((c) => c.opensAt));
		const reasons = [...closed.map((c) => c.why), ...unreadable.map((u) => u.why)];
		return { kind: "closed", why: reasons.join("; "), opensAt };
	}
	const knownOpens = unreadable.map((u) => u.opensAt).filter((v): v is number => v !== null);
	return {
		kind: "unreadable",
		why: unreadable.map((u) => u.why).join("; "),
		opensAt: knownOpens.length > 0 ? Math.min(...knownOpens) : null,
	};
}

function progressOf(started: StartedRecord | null, marker: string, now: number): SweepProgress {
	if (!started || started.marker !== marker) return { kind: "none" };
	return now - started.at < SWEEP_HEARTBEAT_MAX_MS
		? { kind: "inProgress", since: started.at }
		: { kind: "abandoned", since: started.at };
}

export type SweepDueInput =
	| { count: SweepCount; started: StartedRecord | null; reading: ClaudeReading | null; readings?: undefined }
	| { count: SweepCount; started: StartedRecord | null; readings: SweepReadings; reading?: undefined };

export function sweepDueOf(input: SweepDueInput, now: number): SweepVerdict {
	const { count } = input;
	switch (count.kind) {
		case "none":
			return { kind: "no-sweep" };
		case "reviewed":
			return { kind: "not-due" };
		case "invalid":
			return { kind: "unknown", why: "tfd's landing count is invalid" };
		case "count":
			if (count.unreviewed < SWEEP_DUE_LANDINGS) return { kind: "not-due" };
			return {
				kind: "due",
				unreviewed: count.unreviewed,
				marker: count.marker,
				progress: progressOf(input.started, count.marker, now),
				gate: input.readings !== undefined ? multiProviderSweepGateOf(input.readings, now) : gateOf(input.reading, now),
			};
	}
	throw new Error(`unknown sweep count kind: ${String((count as { kind?: unknown }).kind)}`);
}

/** The prompt line and the wake text: one line per state, or null for no sweep and not due. */
export function sweepDueLine(verdict: SweepVerdict): string | null {
	switch (verdict.kind) {
		case "no-sweep":
		case "not-due":
			return null;
		case "unknown":
			return `sweep due: unknown (${verdict.why})`;
		case "due":
			return dueLine(verdict);
	}
	throw new Error(`unknown sweep verdict kind: ${String((verdict as { kind?: unknown }).kind)}`);
}

function dueLine(v: Extract<SweepVerdict, { kind: "due" }>): string {
	if (v.progress.kind === "inProgress") return `sweep in progress since ${iso(v.progress.since)}: start no second sweep.`;
	const n = v.unreviewed;
	const base = gateLine(n, v.gate);
	if (v.progress.kind === "none") return base;
	return `${base} The sweep last reported ${iso(v.progress.since)} and is treated as abandoned.`;
}

function gateLine(n: number, gate: SweepGate): string {
	switch (gate.kind) {
		case "open":
			return `sweep due: ${n} landings since the last Fable sweep (due at ${SWEEP_DUE_LANDINGS}); gate open (${gate.text}). Run /fable-sweep now and DM the owner that it started. This line is his go-ahead (owner 2026-12-09).`;
		case "closed":
			return `sweep due: ${n} landings; gate closed: ${gate.why}; earliest open ${iso(gate.opensAt)}. Start no sweep.`;
		case "unreadable":
			return `sweep due: ${n} landings; gate unreadable: ${gate.why}. Start no sweep until the line reads open.`;
	}
	throw new Error(`unknown sweep gate kind: ${String((gate as { kind?: unknown }).kind)}`);
}
