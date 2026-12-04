/**
 * The endpoint's usage readings, and the anchor the gate uses. In one process,
 * readers of a directory share one fetch: a reading up to ANCHOR_REFRESH_MS old is
 * served from memory, and a fetch in flight is awaited, not repeated.
 *
 * The anchor (`anchor.json`) holds complete readings only, and each one is appended
 * to `anchor-history.jsonl`. Its percents are the level of each window; the ledger
 * adds what came after.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GoUsage } from "../quota.ts";
import { ANCHOR_MAX_AGE_MS, ANCHOR_REFRESH_MS } from "./config.ts";

export type Anchor = GoUsage & { at: number };

/** Why there is no anchor (owner O3: no hold, said loudly). */
export type UnarmedWhy = "no API key" | "never fetched" | "no reading within 5 min" | "incomplete reading";

export type AnchorRead = { armed: true; anchor: Anchor } | { armed: false; why: UnarmedWhy };

/** One fetch's result. `usage` is undefined when the fetch failed; it may be partial. */
export interface Reading {
	at: number;
	usage: GoUsage | undefined;
}

interface Slot {
	reading?: Reading;
	inflight?: Promise<Reading>;
}

/** Module-level state kept on globalThis: the footer and the extension load as separate modules. */
const SLOTS_KEY = "__pi_spend_pace_readings_v1__";
const slots = ((globalThis as Record<string, unknown>)[SLOTS_KEY] ??= new Map<string, Slot>()) as Map<string, Slot>;

function slotFor(dir: string): Slot {
	let slot = slots.get(dir);
	if (!slot) {
		slot = {};
		slots.set(dir, slot);
	}
	return slot;
}

/**
 * The latest reading for `dir`. A reading up to ANCHOR_REFRESH_MS old is returned
 * with no fetch. A fetch already in flight is shared by every caller.
 */
export function latestReading(dir: string, now: number, fetchUsage: () => Promise<GoUsage | undefined>): Promise<Reading> {
	const slot = slotFor(dir);
	if (slot.reading && now - slot.reading.at <= ANCHOR_REFRESH_MS) return Promise.resolve(slot.reading);
	if (slot.inflight) return slot.inflight;
	const inflight = fetchUsage().then((usage) => {
		const reading: Reading = { at: now, usage };
		if (isComplete(usage)) persistAnchor(dir, { ...usage, at: now });
		slot.reading = reading;
		return reading;
	});
	slot.inflight = inflight;
	const clear = () => {
		if (slot.inflight === inflight) slot.inflight = undefined;
	};
	inflight.then(clear, clear);
	return inflight;
}

/** Whether an anchor is due a refresh. The one staleness definition. */
export function anchorIsStale(anchor: Anchor, now: number): boolean {
	return now - anchor.at > ANCHOR_REFRESH_MS;
}

/** A reading with all three windows. Only a complete reading is stored. */
function isComplete(usage: GoUsage | undefined): usage is GoUsage & Required<Pick<GoUsage, "rolling" | "weekly" | "monthly">> {
	return usage?.rolling !== undefined && usage.weekly !== undefined && usage.monthly !== undefined;
}

function anchorPath(dir: string): string {
	return join(dir, "anchor.json");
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

/** Store a complete reading as the anchor and append it to the history. */
function persistAnchor(dir: string, anchor: Anchor): void {
	writeAnchor(dir, anchor);
	appendFileSync(join(dir, "anchor-history.jsonl"), `${JSON.stringify(anchor)}\n`);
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
 * The anchor the gate uses at `now`. A stored anchor up to ANCHOR_REFRESH_MS old
 * is used as it is. Otherwise the reading is taken (`latestReading`), which stores
 * a complete one. A failed or partial reading
 * leaves the stored anchor in use until ANCHOR_MAX_AGE_MS; past that the result
 * names why there is no anchor.
 */
export async function refreshAnchor(
	dir: string,
	now: number,
	fetchUsage: () => Promise<GoUsage | undefined>,
): Promise<AnchorRead> {
	const held = readAnchor(dir);
	if (held && !anchorIsStale(held, now)) return { armed: true, anchor: held };
	const reading = await latestReading(dir, now, fetchUsage);
	if (isComplete(reading.usage)) return { armed: true, anchor: { ...reading.usage, at: reading.at } };
	if (held && now - held.at <= ANCHOR_MAX_AGE_MS) return { armed: true, anchor: held };
	if (reading.usage !== undefined) return { armed: false, why: "incomplete reading" };
	return { armed: false, why: held ? "no reading within 5 min" : "never fetched" };
}
