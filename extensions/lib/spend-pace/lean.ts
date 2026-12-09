/**
 * The lean: which plan has headroom, and whether Opus is allowed. `leanOf` is pure;
 * `leanNow` reads the stored pace and the statusline's file. Rules: docs/design/spend-pace.md § Lean.
 */
import * as fs from "node:fs";
import { storedAnchor } from "./anchor.ts";
import { composePace, type Pace } from "./compose.ts";
import {
	LEAN_BAND,
	LEAN_ELAPSED_FLOOR,
	LEAN_FIVE_HOUR_STOP,
	LEAN_READING_MAX_AGE_MS,
} from "./config.ts";
import { DAY_MS } from "./pace.ts";

/** One subscription window as agent-chat's statusline records it; `resets_at` is Unix seconds. */
export interface ClaudeWindow {
	used_percentage: number;
	resets_at: number;
}

/** The statusline's file: `at` in epoch ms. */
export interface ClaudeReading {
	at: number;
	five_hour?: ClaudeWindow;
	seven_day?: ClaudeWindow;
}

/** The pi pace as the lean reads it: today's allowance and use, in percent of the month. */
export type PiInput = { armed: true; allowance: number; todayUse: number; dayStart: number } | { armed: false; why: string };

export interface LeanInputs {
	pi: PiInput;
	claude: ClaudeReading | null;
}

export type Lean = "claude" | "even" | "pi";

export interface LeanVerdict {
	lean: Lean;
	opusAllowed: boolean;
	/** False while Claude's 5-hour use is at or over the stop: seats start no new Claude workers (docs/design/spend-pace.md § Lean). */
	claudeWorkers: boolean;
	why: string;
}

const WEEK_MS = 7 * DAY_MS;

/** The statusline's reading, or null when the file is missing or unparseable. */
export function readClaudeLimits(file: string): ClaudeReading | null {
	let raw: { at?: unknown; five_hour?: ClaudeWindow; seven_day?: ClaudeWindow };
	try {
		raw = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return null;
	}
	if (typeof raw?.at !== "number") return null;
	return { at: raw.at, five_hour: raw.five_hour, seven_day: raw.seven_day };
}

export function piInputOf(pace: Pace): PiInput {
	return pace.armed
		? { armed: true, allowance: pace.day.allowance, todayUse: pace.state.todayUse, dayStart: pace.dayStart }
		: { armed: false, why: pace.why };
}

const fmt = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "∞");

/** A window whose reset has passed holds the previous window's reading, so it is no reading. */
export type ClaudeSide =
	| { usable: false; why: string }
	| { usable: true; ratio: number; weekLeftPct: number; fiveHour?: number; text: string };

type UsableSide = Extract<ClaudeSide, { usable: true }>;

export function claudeSide(reading: ClaudeReading | null, now: number): ClaudeSide {
	if (!reading) return { usable: false, why: "no Claude reading" };
	const age = now - reading.at;
	if (age > LEAN_READING_MAX_AGE_MS) {
		return { usable: false, why: `no Claude reading within ${LEAN_READING_MAX_AGE_MS / 60_000} min (last ${Math.round(age / 1000)}s ago)` };
	}
	const week = reading.seven_day;
	if (!week) return { usable: false, why: "the Claude reading has no 7-day window" };
	if (week.resets_at * 1000 <= now) return { usable: false, why: "the Claude 7-day window reset since the reading" };
	const weekUse = week.used_percentage / 100;
	const weekElapsed = (now - (week.resets_at * 1000 - WEEK_MS)) / WEEK_MS;
	const ratio = weekUse / Math.max(weekElapsed, LEAN_ELAPSED_FLOOR);
	const five = reading.five_hour;
	const fiveHour = five && five.resets_at * 1000 > now ? five.used_percentage : undefined;
	const text = `Claude 7d ${week.used_percentage}% used at ${Math.round(weekElapsed * 100)}% of the week (ratio ${fmt(ratio)})`;
	return { usable: true, ratio, weekLeftPct: 100 - week.used_percentage, fiveHour, text };
}

/** Claude's 5-hour use is at or over the stop: seats start no new Claude workers. */
export function fiveHourHotAt(usedPct: number): boolean {
	return usedPct >= LEAN_FIVE_HOUR_STOP;
}

export function fiveHourHot(side: UsableSide): boolean {
	return side.fiveHour !== undefined && fiveHourHotAt(side.fiveHour);
}

/** Opus is allowed iff Claude's weekly ratio is under 1 and the 5-hour use is under the stop. */
export function opusAllowedOf(side: UsableSide): boolean {
	return side.ratio < 1 && !fiveHourHot(side);
}

/** The pi side's ratio: share of today's allowance used over share of the pace day gone. An allowance of 0 leaves pi no headroom: an infinite ratio. */
function piRatio(pi: { allowance: number; todayUse: number; dayStart: number }, now: number): { ratio: number; text: string } {
	if (!(pi.allowance > 0)) return { ratio: Infinity, text: "pi has no allowance today (ratio ∞)" };
	const share = pi.todayUse / pi.allowance;
	const elapsed = (now - pi.dayStart) / DAY_MS;
	const ratio = share / Math.max(elapsed, LEAN_ELAPSED_FLOOR);
	return {
		ratio,
		text: `pi ${Math.round(share * 100)}% of today's allowance used at ${Math.round(elapsed * 100)}% of the day (ratio ${fmt(ratio)})`,
	};
}

/**
 * The lean. Opus is allowed iff Claude's weekly ratio is under 1 and its 5-hour use is under
 * the stop; it does not depend on pi. Claude workers pause iff the 5-hour use is at or over the stop. Without a usable Claude reading the lean is even and Opus off.
 */
export function leanOf(inputs: LeanInputs, now: number): LeanVerdict {
	const claude = claudeSide(inputs.claude, now);
	if (!claude.usable) return { lean: "even", opusAllowed: false, claudeWorkers: true, why: claude.why };
	const hot = fiveHourHot(claude);
	const opusAllowed = opusAllowedOf(claude);
	const claudeWorkers = !hot;
	const { pi } = inputs;
	if (!pi.armed) return { lean: "even", opusAllowed, claudeWorkers, why: `pi pace unarmed (${pi.why}); ${claude.text}` };
	const p = piRatio(pi, now);
	const numbers = `${p.text}; ${claude.text}`;
	if (hot) {
		return { lean: "pi", opusAllowed, claudeWorkers, why: `Claude 5h at ${claude.fiveHour}% (stop ${LEAN_FIVE_HOUR_STOP}%); ${numbers}` };
	}
	if (claude.ratio >= 1 + LEAN_BAND) {
		return { lean: "pi", opusAllowed, claudeWorkers, why: `Claude over its even pace by more than ${LEAN_BAND}; ${numbers}` };
	}
	if (claude.ratio <= p.ratio - LEAN_BAND && claude.ratio < 1) {
		return { lean: "claude", opusAllowed, claudeWorkers, why: `Claude under pi's pace by more than ${LEAN_BAND}; ${numbers}` };
	}
	return { lean: "even", opusAllowed, claudeWorkers, why: `within ${LEAN_BAND} of each other; ${numbers}` };
}

/** The lean now, from the stored pace and the statusline's file. Reads no network. */
export function leanNow(dir: string, claudeFile: string, now: number): LeanVerdict {
	const pace = composePace(dir, now, storedAnchor(dir, now), true);
	return leanOf({ pi: piInputOf(pace), claude: readClaudeLimits(claudeFile) }, now);
}

/** The `pace lean` line that the prompt hook and `bin/spend-pace lean` print. Never throws: a failure is `unknown`. */
export function leanLine(dir: string, claudeFile: string, now: number): string {
	try {
		const v = leanNow(dir, claudeFile, now);
		return `pace lean: ${v.lean}; opus ${v.opusAllowed ? "allowed" : "off"}${v.claudeWorkers ? "" : "; claude workers paused"} (${v.why})`;
	} catch (err) {
		return `pace lean: unknown (${err instanceof Error ? err.message : String(err)})`;
	}
}
