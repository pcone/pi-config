/**
 * The endpoint's last reading, `anchor.json`, written by tmp + rename, and every
 * complete reading appended to `anchor-history.jsonl` for calibration. The
 * percents are the level of each window; the ledger adds what came after.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GoUsage } from "../quota.ts";
import { ANCHOR_MAX_AGE_MS, ANCHOR_REFRESH_MS } from "./config.ts";

export type Anchor = GoUsage & { at: number };

/** Why there is no anchor (owner O3: no hold, said loudly). */
export type UnarmedWhy = "no API key" | "never fetched" | "no reading within 5 min" | "incomplete reading";

export type AnchorRead = { armed: true; anchor: Anchor } | { armed: false; why: UnarmedWhy };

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

/** Every complete reading, oldest first. */
export function readAnchorHistory(dir: string): Anchor[] {
	let text: string;
	try {
		text = readFileSync(join(dir, "anchor-history.jsonl"), "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw err;
	}
	return text
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line) as Anchor);
}

/**
 * The anchor the gate should use at `now`. Within ANCHOR_REFRESH_MS of its
 * reading, the stored anchor is used with no fetch. Otherwise the endpoint is
 * fetched; a complete reading is stored and appended to the history. A failed
 * or incomplete fetch leaves the stored anchor in use until ANCHOR_MAX_AGE_MS;
 * past that the result names why there is no anchor.
 */
export async function refreshAnchor(
	dir: string,
	now: number,
	fetchUsage: () => Promise<GoUsage | undefined>,
): Promise<AnchorRead> {
	const held = readAnchor(dir);
	if (held && !anchorIsStale(held, now)) return { armed: true, anchor: held };
	const usage = await fetchUsage();
	if (isComplete(usage)) {
		const fresh: Anchor = { ...usage, at: now };
		writeAnchor(dir, fresh);
		mkdirSync(dir, { recursive: true });
		appendFileSync(join(dir, "anchor-history.jsonl"), `${JSON.stringify(fresh)}\n`);
		return { armed: true, anchor: fresh };
	}
	if (held && now - held.at <= ANCHOR_MAX_AGE_MS) return { armed: true, anchor: held };
	if (usage !== undefined) return { armed: false, why: "incomplete reading" };
	return { armed: false, why: held ? "no reading within 5 min" : "never fetched" };
}
