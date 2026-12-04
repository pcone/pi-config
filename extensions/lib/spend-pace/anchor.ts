/**
 * The endpoint's last reading, `anchor.json`, written by tmp + rename. Its
 * percents are the level of each window; the ledger adds what came after.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GoUsage } from "../quota.ts";
import { ANCHOR_MAX_AGE_MS, ANCHOR_REFRESH_MS } from "./config.ts";

export type Anchor = GoUsage & { at: number };

function anchorPath(dir: string): string {
	return join(dir, "anchor.json");
}

/** Whether an anchor is due a refresh. The one staleness definition. */
export function anchorIsStale(anchor: Anchor, now: number): boolean {
	return now - anchor.at > ANCHOR_REFRESH_MS;
}

/** A reading with all three windows. Only a complete reading is stored. */
function isComplete(usage: GoUsage | undefined): usage is GoUsage & Required<Pick<GoUsage, "rolling" | "weekly" | "monthly">> {
	return usage?.rolling !== undefined && usage.weekly !== undefined && usage.monthly !== undefined;
}

export function readAnchor(dir: string): Anchor | undefined {
	let text: string;
	try {
		text = readFileSync(anchorPath(dir), "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
	const anchor = JSON.parse(text) as Anchor;
	if (typeof anchor.at !== "number") throw new Error(`spend pace: anchor.json has no \`at\`: ${anchorPath(dir)}`);
	return anchor;
}

export function writeAnchor(dir: string, anchor: Anchor): void {
	mkdirSync(dir, { recursive: true });
	const file = anchorPath(dir);
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(anchor));
	renameSync(tmp, file);
}

/**
 * The anchor the gate should use at `now`. Within ANCHOR_REFRESH_MS of its
 * reading, the stored anchor is used with no fetch. Otherwise the endpoint is
 * fetched; a complete reading is stored. A failed or incomplete fetch leaves the
 * stored anchor in use until ANCHOR_MAX_AGE_MS, and past that the result is
 * undefined: no anchor, so the caller fails open (owner O3).
 */
export async function refreshAnchor(
	dir: string,
	now: number,
	fetchUsage: () => Promise<GoUsage | undefined>,
): Promise<Anchor | undefined> {
	const held = readAnchor(dir);
	if (held && !anchorIsStale(held, now)) return held;
	const usage = await fetchUsage();
	if (isComplete(usage)) {
		const fresh: Anchor = { ...usage, at: now };
		writeAnchor(dir, fresh);
		return fresh;
	}
	return held && now - held.at <= ANCHOR_MAX_AGE_MS ? held : undefined;
}
