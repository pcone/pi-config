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
	type PlanName,
} from "./config.ts";
import { claudeReadingToAnchor, readClaudeLimits } from "./lean.ts";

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
 * directly (throwing on malformed JSON per SL11); for all other plans, reads `planStateDir`.
 */
export function storedPlanAnchor(
	dir: string,
	plan: PlanName,
	now: number,
	claudeLimits?: string,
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
		if (!isCompleteUsage(anchor, spec.requiredWindows)) return { armed: false, why: "incomplete reading" };
		return { armed: true, anchor };
	}
	return storedAnchor(planStateDir(dir, plan), now, spec.maxAgeMs);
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
		case "claude-file": {
			const read = storedPlanAnchor(dir, "claude", now, auth.claudeLimits);
			if (read.armed) {
				const prev = readAnchor(pdir);
				if (!prev || prev.at < read.anchor.at) persistAnchor(pdir, read.anchor);
			}
			return read;
		}
		case "agy-cli":
			return refreshAgyAnchors(dir, now, auth.agyRunner);
	}
}

/** The Go gate's anchor at `now`. Complete readings only; see `refreshAnchor`. */
export function refreshGoAnchor(dir: string, now: number, key: string | undefined): Promise<AnchorRead> {
	return refreshPlanAnchor(dir, "opencode-go", now, { apiKey: key });
}

/**
 * The footer's Go row. A fresh stored anchor is rendered with no fetch. Otherwise
 * the latest reading is rendered, and a partial payload shows the windows it has,
 * as the footer always did. Undefined when there is no key, the reading failed, or
 * it has no window: the footer keeps its last good row.
 */
export async function goFooterSnapshot(dir: string, now: number, key: string | undefined): Promise<QuotaSnapshot | undefined> {
	if (!key) return undefined;
	const pdir = planStateDir(dir, "opencode-go");
	const held = readAnchor(pdir);
	if (held && !anchorIsStale(held, now)) return goSnapshot(held);
	const reading = await latestReading(pdir, now, () => fetchGoUsage(key), METERED_PLANS["opencode-go"].requiredWindows);
	return reading.usage ? goSnapshot(reading.usage) : undefined;
}

/**
 * The footer's openai row, backed by the Codex usage API (`openai-codex` OAuth token only).
 * A fresh stored anchor renders with no fetch; a stale anchor fetches once across processes.
 */
export async function openaiFooterSnapshot(
	dir: string,
	now: number,
	key: string | undefined,
): Promise<QuotaSnapshot | undefined> {
	if (!key) return undefined;
	const pdir = planStateDir(dir, "openai");
	const held = readAnchor(pdir);
	if (held && !anchorIsStale(held, now)) return openaiSnapshot(held);
	const reading = await latestReading(pdir, now, () => fetchCodexUsage(key), METERED_PLANS.openai.requiredWindows);
	return reading.usage ? openaiSnapshot(reading.usage) : undefined;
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
