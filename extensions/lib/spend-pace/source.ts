/**
 * The Go usage readings for pi's processes. The footer and the spend-pace
 * extension read through here, so one fetch per cycle serves both.
 */
import { fetchGoUsage, goSnapshot, type QuotaPart, type QuotaSnapshot } from "../quota.ts";
import { timeAgo } from "../view-text.ts";
import { type AnchorRead, anchorIsStale, latestReading, readAnchor, refreshAnchor } from "./anchor.ts";
import type { PlanRowSource } from "./config.ts";
import { planMeter } from "./estimate.ts";

/** The gate's anchor at `now`. Complete readings only; see refreshAnchor. */
export function refreshGoAnchor(dir: string, now: number, key: string | undefined): Promise<AnchorRead> {
	if (!key) return Promise.resolve({ armed: false, why: "no API key" });
	return refreshAnchor(dir, now, () => fetchGoUsage(key));
}

/**
 * The footer's Go row. A fresh stored anchor is rendered with no fetch. Otherwise
 * the latest reading is rendered, and a partial payload shows the windows it has,
 * as the footer always did. Undefined when there is no key, the reading failed, or
 * it has no window: the footer keeps its last good row.
 */
export async function goFooterSnapshot(dir: string, now: number, key: string | undefined): Promise<QuotaSnapshot | undefined> {
	if (!key) return undefined;
	const held = readAnchor(dir);
	if (held && !anchorIsStale(held, now)) return goSnapshot(held);
	const reading = await latestReading(dir, now, () => fetchGoUsage(key));
	return reading.usage ? goSnapshot(reading.usage) : undefined;
}

/**
 * The footer's openai row. Its numbers are stored state: the calibration's
 * allowance and the ledger's dollars. No key means no row, and no fetch.
 */
export async function openaiFooterSnapshot(
	dir: string,
	now: number,
	key: string | undefined,
): Promise<QuotaSnapshot | undefined> {
	if (!key) return undefined;
	const meter = planMeter(dir, "openai", now);
	const parts: QuotaPart[] = meter.windows.map((w, i) => {
		if (w.capped) return { kind: "window", label: w.label, capped: true, dropOrder: i };
		if (w.percent === null || w.calibratedAtMs === null) {
			return { kind: "spend", label: w.label, dollars: w.dollars, dropOrder: i };
		}
		return { kind: "window", label: w.label, usedPct: w.percent, estimated: true, dropOrder: i };
	});
	if (meter.calibratedAtMs !== null) {
		parts.push({ kind: "tier", text: `cal ${timeAgo(now - meter.calibratedAtMs)}`, dropOrder: 2 });
	}
	return { provider: "openai", parts, overflow: "truncate" };
}

/** The footer's row reader for each plan row source. A new source needs a reader to compile. */
export const METERED_FOOTER_ROWS: Record<
	PlanRowSource,
	(dir: string, now: number, key: string | undefined) => Promise<QuotaSnapshot | undefined>
> = {
	anchor: goFooterSnapshot,
	estimate: openaiFooterSnapshot,
};
