/**
 * The Fable sweep's due rule: when a repo's sweep is due, and whether its gate lets it start.
 * Pure: no file or clock read; the caller passes the count, the started record, the Claude
 * reading and `now`. Rules: docs/design/spend-pace.md § Sweep due.
 */
import {
	LEAN_ELAPSED_FLOOR,
	LEAN_FIVE_HOUR_STOP,
	SWEEP_DUE_LANDINGS,
	SWEEP_HEARTBEAT_MAX_MS,
	SWEEP_PACE_MAX,
	SWEEP_WEEK_LEFT_MIN,
} from "./config.ts";
import { type ClaudeReading, claudeSide, fiveHourHot, fiveHourHotAt, opusAllowedOf } from "./lean.ts";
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

const WEEK_MS = 7 * DAY_MS;

const iso = (ms: number) => new Date(ms).toISOString();

/** The floor: at least `SWEEP_WEEK_LEFT_MIN` percent of the 7-day quota left. */
const floorMet = (weekLeftPct: number) => weekLeftPct >= SWEEP_WEEK_LEFT_MIN;

/**
 * The first ms at which the gate could open if no more Claude use is recorded, from the
 * reading's own 7-day and 5-hour windows whatever its age. Null when the reading has no 7-day window.
 */
export function opensAtOf(reading: ClaudeReading | null): number | null {
	if (!reading?.seven_day) return null;
	const week = reading.seven_day;
	const resetsMs = week.resets_at * 1000;
	const weekStartMs = resetsMs - WEEK_MS;
	const use = week.used_percentage / 100;
	const need = use / SWEEP_PACE_MAX;
	const paceAt = weekStartMs + WEEK_MS * (need <= LEAN_ELAPSED_FLOOR ? 0 : need);
	const floorAt = floorMet(100 - week.used_percentage) ? weekStartMs : resetsMs;
	const weekAt = Math.min(Math.max(paceAt, floorAt), resetsMs);
	const five = reading.five_hour;
	// An absent or reset 5-hour window has no `fiveHour` reading (lean.ts claudeSide), so it gives 0.
	const fiveAt = five && fiveHourHotAt(five.used_percentage) ? five.resets_at * 1000 : 0;
	return Math.ceil(Math.max(weekAt, fiveAt));
}

/** The gate at `now`: Opus allowed (`opusAllowedOf`), the 7-day ratio at most `SWEEP_PACE_MAX`, and the floor met. */
export function gateOf(reading: ClaudeReading | null, now: number): SweepGate {
	const side = claudeSide(reading, now);
	if (!side.usable) return { kind: "unreadable", why: side.why, opensAt: opensAtOf(reading) };
	const ratioOk = side.ratio <= SWEEP_PACE_MAX;
	const floorOk = floorMet(side.weekLeftPct);
	if (opusAllowedOf(side) && ratioOk && floorOk) return { kind: "open", text: side.text };
	const failing: string[] = [];
	if (fiveHourHot(side)) failing.push(`Claude 5h at ${side.fiveHour}% (stop ${LEAN_FIVE_HOUR_STOP}%)`);
	if (!ratioOk) failing.push(`Claude 7d ratio ${side.ratio.toFixed(2)} over ${SWEEP_PACE_MAX}`);
	if (!floorOk) failing.push(`${side.weekLeftPct}% of the 7-day quota left, under ${SWEEP_WEEK_LEFT_MIN}%`);
	if (failing.length === 0) throw new Error(`sweep gate closed with no failing term: ${side.text}`);
	const opensAt = opensAtOf(reading);
	if (opensAt === null) throw new Error("a usable Claude reading has a 7-day window");
	return { kind: "closed", why: failing.join("; "), opensAt };
}

function progressOf(started: StartedRecord | null, marker: string, now: number): SweepProgress {
	if (!started || started.marker !== marker) return { kind: "none" };
	return now - started.at < SWEEP_HEARTBEAT_MAX_MS
		? { kind: "inProgress", since: started.at }
		: { kind: "abandoned", since: started.at };
}

export function sweepDueOf(input: { count: SweepCount; started: StartedRecord | null; reading: ClaudeReading | null }, now: number): SweepVerdict {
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
				gate: gateOf(input.reading, now),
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
