/**
 * Usage readings and stored anchors, per plan state directory. Readers of a
 * directory share one fetch. In one process a reading up to ANCHOR_REFRESH_MS old
 * is served from memory and a fetch in flight is awaited. Across processes the
 * fetch runs under `fetch.lock`: one process fetches and stores the anchor, and
 * the others wait for the lock and use the stored anchor.
 *
 * The anchor (`anchor.json`) holds complete readings only (all windows required
 * by its plan), and each one is appended to `anchor-history.jsonl`.
 */
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlanUsage } from "../quota.ts";
import { replaceFile } from "./files.ts";
import {
	ANCHOR_MAX_AGE_MS,
	ANCHOR_REFRESH_MS,
	LOCK_POLL_MS,
	LOCK_UNWRITTEN_MS,
	LOCK_WAIT_POLLS,
	METERED_PLANS,
	type WindowName,
} from "./config.ts";

export type Anchor = PlanUsage & { at: number };

/** Why there is no anchor (owner O3: no hold, said loudly). */
export type UnarmedWhy =
	| "no API key"
	| "never fetched"
	| `no reading within ${number} min`
	| "incomplete reading"
	| "reading predates the renewal";

export type AnchorRead = { armed: true; anchor: Anchor } | { armed: false; why: UnarmedWhy };

/** One fetch's result. `usage` is undefined when the fetch failed; it may be partial. */
export interface Reading {
	at: number;
	usage: PlanUsage | undefined;
}

export interface RefreshAnchorOptions {
	/** Windows required for a complete anchor. Defaults to `opencode-go`'s three windows. */
	required?: readonly WindowName[];
	/** Maximum age of a stored anchor before failing open. Defaults to `ANCHOR_MAX_AGE_MS` (5 min). */
	maxAgeMs?: number;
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

const DEFAULT_REQUIRED: readonly WindowName[] = METERED_PLANS["opencode-go"].requiredWindows;

/** Whether `usage` carries every window in `required`. */
export function isCompleteUsage(
	usage: PlanUsage | undefined,
	required: readonly WindowName[] = DEFAULT_REQUIRED,
): usage is PlanUsage {
	if (!usage) return false;
	return required.every((w) => usage[w] !== undefined);
}

/**
 * The latest reading for `dir`. A reading up to ANCHOR_REFRESH_MS old is returned
 * with no fetch. A fetch already in flight is shared by every caller.
 */
export function latestReading(
	dir: string,
	now: number,
	fetchUsage: () => Promise<PlanUsage | undefined>,
	required: readonly WindowName[] = DEFAULT_REQUIRED,
): Promise<Reading> {
	const slot = slotFor(dir);
	if (slot.reading && now - slot.reading.at <= ANCHOR_REFRESH_MS) return Promise.resolve(slot.reading);
	if (slot.inflight) return slot.inflight;
	const inflight = fetchShared(dir, now, fetchUsage, required).then((reading) => {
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

/**
 * One fetch for every process on `dir`. The process that takes the lock fetches and stores
 * a complete reading. The others poll for the lock, up to LOCK_WAIT_POLLS: each poll tries
 * it again, which breaks a dead holder's lock at once. A process that takes the lock looks
 * at the stored anchor first, and uses it when a peer has just stored a fresh one. After the
 * polls a peer's fresh anchor is taken if there is one, and a peer's failed fetch is theirs
 * too, for this cycle.
 */
async function fetchShared(
	dir: string,
	now: number,
	fetchUsage: () => Promise<PlanUsage | undefined>,
	required: readonly WindowName[],
): Promise<Reading> {
	for (let poll = 0; ; poll++) {
		if (tryLock(dir, now)) {
			try {
				const peer = readAnchor(dir);
				if (peer && !anchorIsStale(peer, now)) return { at: peer.at, usage: peer };
				const usage = await fetchUsage();
				if (isCompleteUsage(usage, required)) persistAnchor(dir, { ...usage, at: now });
				return { at: now, usage };
			} finally {
				unlock(dir);
			}
		}
		if (poll >= LOCK_WAIT_POLLS) break;
		await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
	}
	const peer = readAnchor(dir);
	if (peer && !anchorIsStale(peer, now)) return { at: peer.at, usage: peer };
	return { at: now, usage: undefined };
}

function lockPath(dir: string): string {
	return join(dir, "fetch.lock");
}

/** The pid on the lock, `unreadable` while its owner is still writing it, or undefined with no lock. */
function lockHolder(dir: string): number | "unreadable" | undefined {
	let text: string;
	try {
		text = readFileSync(lockPath(dir), "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
	const pid = Number(text);
	return Number.isInteger(pid) && pid > 0 ? pid : "unreadable";
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
		return true;
	}
}

/**
 * Create the lock. A lock whose owner is dead is broken. A live owner's is respected, and so
 * is one still being written, until it is LOCK_UNWRITTEN_MS old: a crash between creating the
 * file and writing the pid must not hold every fetch for good.
 */
function tryLock(dir: string, now: number): boolean {
	mkdirSync(dir, { recursive: true });
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const fd = openSync(lockPath(dir), "wx");
			try {
				writeFileSync(fd, String(process.pid));
			} finally {
				closeSync(fd);
			}
			return true;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
			const holder = lockHolder(dir);
			if (holder === undefined) continue;
			if (holder === "unreadable") {
				const mtime = lockMtime(dir);
				if (mtime === undefined) continue;
				if (now - mtime <= LOCK_UNWRITTEN_MS) return false;
			} else if (isAlive(holder)) {
				return false;
			}
			unlock(dir);
		}
	}
	return false;
}

/** When the lock file was last written, or undefined if it went away meanwhile. */
function lockMtime(dir: string): number | undefined {
	try {
		return statSync(lockPath(dir)).mtimeMs;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

function unlock(dir: string): void {
	try {
		unlinkSync(lockPath(dir));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
	}
}

/** Whether an anchor is due a refresh. The one staleness definition. */
export function anchorIsStale(anchor: Anchor, now: number): boolean {
	return now - anchor.at > ANCHOR_REFRESH_MS;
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
export function persistAnchor(dir: string, anchor: Anchor): void {
	writeAnchor(dir, anchor);
	appendFileSync(join(dir, "anchor-history.jsonl"), `${JSON.stringify(anchor)}\n`);
}

export function writeAnchor(dir: string, anchor: Anchor): void {
	mkdirSync(dir, { recursive: true });
	replaceFile(anchorPath(dir), JSON.stringify(anchor));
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
 * The stored anchor as the gate may use it, with no fetch: armed while it is at most
 * `maxAgeMs` old, otherwise unarmed and naming why. Hooks and the hold loop read
 * this; the refresh runs beside them, never under them.
 */
export function storedAnchor(dir: string, now: number, maxAgeMs: number = ANCHOR_MAX_AGE_MS): AnchorRead {
	const held = readAnchor(dir);
	if (!held) return { armed: false, why: "never fetched" };
	if (now - held.at > maxAgeMs) return { armed: false, why: `no reading within ${Math.round(maxAgeMs / 60_000)} min` };
	return { armed: true, anchor: held };
}

/**
 * The anchor the gate uses at `now`, refreshing it when due. A stored anchor up to ANCHOR_REFRESH_MS old
 * is used as it is. Otherwise the reading is taken (`latestReading`), which stores
 * a complete one. A failed or partial reading leaves the stored anchor in use until `maxAgeMs`;
 * past that the result names why there is no anchor.
 */
export async function refreshAnchor(
	dir: string,
	now: number,
	fetchUsage: () => Promise<PlanUsage | undefined>,
	opts: RefreshAnchorOptions = {},
): Promise<AnchorRead> {
	const required = opts.required ?? DEFAULT_REQUIRED;
	const maxAgeMs = opts.maxAgeMs ?? ANCHOR_MAX_AGE_MS;
	const held = readAnchor(dir);
	if (held && !anchorIsStale(held, now)) return { armed: true, anchor: held };
	const reading = await latestReading(dir, now, fetchUsage, required);
	if (isCompleteUsage(reading.usage, required)) return { armed: true, anchor: { ...reading.usage, at: reading.at } };
	const stored = storedAnchor(dir, now, maxAgeMs);
	if (stored.armed) return stored;
	return reading.usage !== undefined ? { armed: false, why: "incomplete reading" } : stored;
}
