/**
 * Plan usage readings for pi's processes, CLI refresh and sweep admission.
 * The footer, the spend-pace extension and `bin/spend-pace refresh` read through
 * here, so one fetch per cycle per plan serves every process.
 */
import {
	fetchCodexUsage,
	fetchGoUsage,
	goSnapshot,
	openaiSnapshot,
	type PlanUsage,
	type QuotaSnapshot,
} from "../quota.ts";
import { type AgyRunner, fetchAgyUsage } from "./agy-usage.ts";
import {
	type Anchor,
	type AnchorRead,
	anchorIsStale,
	isCompleteUsage,
	latestReading,
	persistAnchor,
	readAnchor,
	refreshAnchor,
	storedAnchor,
} from "./anchor.ts";
import {
	AGY_3P_STATE_NAME,
	METERED_PLANS,
	planStateDir,
	SWEEP_PLAN_NAMES,
	type PlanName,
} from "./config.ts";
import { claudeReadingToAnchor, readClaudeLimits } from "./lean.ts";
import { isCapActive, readCap } from "./state.ts";
import type { SweepReadings } from "./sweep-due.ts";

export interface PlanAuth {
	/** Bearer key / OAuth access token for HTTP-fetched plans (`opencode-go`, `openai-codex`). */
	apiKey?: string;
	/** Optional ChatGPT account id for `openai-codex` (extracted from JWT when omitted). */
	accountId?: string;
	/** Path to Claude Code's statusline `rate-limits.json` file. */
	claudeLimits?: string;
	/** Injectable `agy usage --json` runner (tests never spawn the real binary). */
	agyRunner?: AgyRunner;
}

/**
 * Stored anchor for `plan` with no network/CLI I/O. For `claude`, reads the statusline file
 * directly (throwing on malformed JSON/windows per SL11) and, when `peek` is false, persists
 * newer readings to `plans/claude/` history so Claude's daily pace opens from pre-day history.
 * For all other plans, reads `planStateDir`.
 */
export function storedPlanAnchor(
	dir: string,
	plan: PlanName,
	now: number,
	claudeLimits?: string,
	peek = false,
): AnchorRead {
	const spec = METERED_PLANS[plan];
	if (spec.readingSource === "claude-file") {
		if (!claudeLimits) return { armed: false, why: "never fetched" };
		const reading = readClaudeLimits(claudeLimits);
		if (!reading) return { armed: false, why: "never fetched" };
		if (now - reading.at > spec.maxAgeMs) {
			return { armed: false, why: `no reading within ${Math.round(spec.maxAgeMs / 60_000)} min` };
		}
		const anchor = claudeReadingToAnchor(reading);
		// Claude's statusline may write 5h-only or 7d (or both); arm on either so 5h caps still fire.
		if (!anchor.weekly && !anchor.rolling) return { armed: false, why: "incomplete reading" };
		if (!peek) {
			const pdir = planStateDir(dir, "claude");
			const prev = readAnchor(pdir);
			if (!prev || prev.at < anchor.at) persistAnchor(pdir, anchor);
		}
		return { armed: true, anchor };
	}
	return storedAnchor(planStateDir(dir, plan), now, spec.maxAgeMs);
}

/**
 * Read stored anchors for every plan participating in multi-provider sweeps, derived
 * directly from `SWEEP_PLAN_NAMES` / `METERED_PLANS` (never `agy-3p`).
 * Propagates SL11 errors when Claude's statusline file exists and is malformed.
 */
export function readSweepReadings(dir: string, claudeLimits: string): SweepReadings {
	const out: SweepReadings = {};
	for (const plan of SWEEP_PLAN_NAMES) {
		const spec = METERED_PLANS[plan];
		switch (spec.readingSource) {
			case "claude-file": {
				const reading = readClaudeLimits(claudeLimits);
				out[plan] = reading ? claudeReadingToAnchor(reading) : null;
				break;
			}
			case "opencode-go":
			case "openai-codex":
			case "agy-cli":
				out[plan] = readAnchor(planStateDir(dir, plan)) ?? null;
				break;
		}
	}
	return out;
}

/**
 * Read `agy`'s private 3P (Claude Opus/Sonnet) anchor, if cached.
 * Strictly separate from `METERED_PLANS` — never admitted to shared Claude or sweep pools.
 */
export function readAgy3pAnchor(dir: string): Anchor | undefined {
	return readAnchor(planStateDir(dir, AGY_3P_STATE_NAME));
}

/**
 * Refresh `gemini` and `agy-3p` together from one `agy usage --json` invocation,
 * coordinated under `plans/gemini/fetch.lock`.
 */
export async function refreshAgyAnchors(
	dir: string,
	now: number,
	agyRunner?: AgyRunner,
): Promise<AnchorRead> {
	const spec = METERED_PLANS.gemini;
	const gdir = planStateDir(dir, "gemini");
	const p3dir = planStateDir(dir, AGY_3P_STATE_NAME);
	return refreshAnchor(
		gdir,
		now,
		async (): Promise<PlanUsage | undefined> => {
			const res = await fetchAgyUsage(agyRunner);
			if (!res) return undefined;
			if (res.agy3p && (res.agy3p.weekly || res.agy3p.rolling)) {
				persistAnchor(p3dir, { ...res.agy3p, at: now });
			}
			return res.gemini;
		},
		{ required: spec.requiredWindows, maxAgeMs: spec.maxAgeMs },
	);
}

/**
 * Refresh `plan`'s anchor at `now`. Exhaustive over `METERED_PLANS[plan].readingSource`.
 * Complete readings only; see `refreshAnchor`.
 */
export async function refreshPlanAnchor(
	dir: string,
	plan: PlanName,
	now: number,
	auth: PlanAuth,
): Promise<AnchorRead> {
	const spec = METERED_PLANS[plan];
	const pdir = planStateDir(dir, plan);
	switch (spec.readingSource) {
		case "opencode-go":
			if (!auth.apiKey) return { armed: false, why: "no API key" };
			return refreshAnchor(pdir, now, () => fetchGoUsage(auth.apiKey!), {
				required: spec.requiredWindows,
				maxAgeMs: spec.maxAgeMs,
			});
		case "openai-codex":
			if (!auth.apiKey) return { armed: false, why: "no API key" };
			return refreshAnchor(pdir, now, () => fetchCodexUsage(auth.apiKey!, auth.accountId), {
				required: spec.requiredWindows,
				maxAgeMs: spec.maxAgeMs,
			});
		case "claude-file":
			return storedPlanAnchor(dir, "claude", now, auth.claudeLimits, false);
		case "agy-cli":
			return refreshAgyAnchors(dir, now, auth.agyRunner);
	}
}

/** The Go gate's anchor at `now`. Complete readings only; see `refreshAnchor`. */
export function refreshGoAnchor(dir: string, now: number, key: string | undefined): Promise<AnchorRead> {
	return refreshPlanAnchor(dir, "opencode-go", now, { apiKey: key });
}

/** Shared footer snapshot reader: fresh stored anchor renders with no fetch; stale fetches once across processes. */
async function cachedFooterSnapshot(
	dir: string,
	plan: PlanName,
	now: number,
	key: string | undefined,
	fetcher: (k: string) => Promise<PlanUsage | undefined>,
	toSnapshot: (usage: PlanUsage, anchor: Anchor | undefined) => QuotaSnapshot,
): Promise<QuotaSnapshot | undefined> {
	const pdir = planStateDir(dir, plan);
	const held = readAnchor(pdir);
	if (held && !anchorIsStale(held, now)) return toSnapshot(held, held);
	if (!key) {
		// An active provider cap on `openai` still renders `7d:cap` even when no Codex usage key is present.
		const cap = readCap(dir, plan);
		if (plan === "openai" && isCapActive(cap, now)) return openaiSnapshot(held ?? {}, true);
		return undefined;
	}
	const reading = await latestReading(pdir, now, () => fetcher(key), METERED_PLANS[plan].requiredWindows);
	if (reading.usage) {
		const freshAnchor = readAnchor(pdir);
		return toSnapshot(reading.usage, freshAnchor);
	}
	const cap = readCap(dir, plan);
	if (plan === "openai" && isCapActive(cap, now)) return openaiSnapshot(held ?? {}, true);
	return undefined;
}

/**
 * The footer's Go row. A fresh stored anchor is rendered with no fetch. Otherwise
 * the latest reading is rendered, and a partial payload shows the windows it has,
 * as the footer always did. Undefined when there is no key, the reading failed, or
 * it has no window: the footer keeps its last good row.
 */
export function goFooterSnapshot(dir: string, now: number, key: string | undefined): Promise<QuotaSnapshot | undefined> {
	if (!key) return Promise.resolve(undefined);
	return cachedFooterSnapshot(dir, "opencode-go", now, key, fetchGoUsage, (u) => goSnapshot(u));
}

/**
 * The footer's openai row, backed by the Codex usage API (`openai-codex` OAuth token only).
 * A fresh stored anchor renders with no fetch; a stale anchor fetches once across processes.
 * Renders `cap` while a recorded OpenAI usage-limit refusal (`capErrors`) is active.
 */
export function openaiFooterSnapshot(
	dir: string,
	now: number,
	key: string | undefined,
): Promise<QuotaSnapshot | undefined> {
	return cachedFooterSnapshot(dir, "openai", now, key, fetchCodexUsage, (u) =>
		openaiSnapshot(u, isCapActive(readCap(dir, "openai"), now)),
	);
}

/** Footer snapshot reader for metered pi plans (`hasFooterRow: true`). */
export function planFooterSnapshot(
	dir: string,
	plan: PlanName,
	now: number,
	key: string | undefined,
): Promise<QuotaSnapshot | undefined> {
	switch (plan) {
		case "opencode-go":
			return goFooterSnapshot(dir, now, key);
		case "openai":
			return openaiFooterSnapshot(dir, now, key);
		case "claude":
		case "gemini":
			return Promise.resolve(undefined);
	}
}
