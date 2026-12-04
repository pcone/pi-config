/**
 * The Go usage anchor for pi's processes: the spend-pace extension and the footer
 * both read it through here, so one fetch per refresh cycle serves both.
 */
import { fetchGoUsage, goSnapshot, type QuotaSnapshot } from "../quota.ts";
import { type AnchorRead, refreshAnchor } from "./anchor.ts";

/** The anchor at `now`, fetched with `key` when it is due. */
export function refreshGoAnchor(dir: string, now: number, key: string | undefined): Promise<AnchorRead> {
	if (!key) return Promise.resolve({ armed: false, why: "no API key" });
	return refreshAnchor(dir, now, () => fetchGoUsage(key));
}

/** The footer's Go row. Undefined when unarmed: the footer keeps its last good row. */
export async function goFooterSnapshot(dir: string, now: number, key: string | undefined): Promise<QuotaSnapshot | undefined> {
	const read = await refreshGoAnchor(dir, now, key);
	return read.armed ? goSnapshot(read.anchor) : undefined;
}
