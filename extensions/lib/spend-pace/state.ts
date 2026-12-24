/**
 * Shared state files other than the ledger: the day's opening values and the
 * owner's lift. Each is written whole, then published, so a reader never sees a
 * partial file.
 */
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { planStateDir, type PlanName } from "./config.ts";
import { readAnchor } from "./anchor.ts";
import { publishNew, replaceFile } from "./files.ts";
import { isName } from "./ledger.ts";

export interface DayOpen {
	/** Period percent used when the day opened. */
	openPercent: number;
	/** The day's allowance, percent of the period. */
	allowance: number;
}

function readDayOpen(file: string): DayOpen {
	const v = JSON.parse(readFileSync(file, "utf8")) as Partial<DayOpen>;
	if (typeof v.openPercent !== "number" || typeof v.allowance !== "number") {
		throw new Error(`spend pace: malformed day-open file ${file}`);
	}
	return { openPercent: v.openPercent, allowance: v.allowance };
}

/** The day's opening values if they are on record, with no write. */
export function peekDay(dir: string, day: string): DayOpen | undefined {
	try {
		return readDayOpen(join(dir, "day-open", `${day}.json`));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

/**
 * The day's opening values. The first process to evaluate the day publishes
 * `compute()`; later processes read that value. `won` tells the publisher
 * apart. A publish is a `link`, which fails if the name exists, so a reader
 * never sees a file that is still being written.
 */
export function openDay(dir: string, day: string, compute: () => DayOpen): { value: DayOpen; won: boolean } {
	const root = join(dir, "day-open");
	mkdirSync(root, { recursive: true });
	const file = join(root, `${day}.json`);
	try {
		return { value: readDayOpen(file), won: false };
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
	}
	const won = publishNew(file, JSON.stringify(compute()));
	return { value: readDayOpen(file), won };
}

/** The owner's lift (`override.json`): in force until `until`, on the owner's say-so `ownerEvent`. */
export interface Lift {
	until: number;
	ownerEvent: string;
	at: number;
}

function liftPath(dir: string): string {
	return join(dir, "override.json");
}

/** The lift on record, or undefined when there is none. It may have expired: `admit` compares `until`. */
export function readLift(dir: string): Lift | undefined {
	let text: string;
	try {
		text = readFileSync(liftPath(dir), "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
	const v = JSON.parse(text) as Partial<Lift>;
	if (typeof v.until !== "number" || typeof v.ownerEvent !== "string" || typeof v.at !== "number") {
		throw new Error(`spend pace: malformed override.json: ${liftPath(dir)}`);
	}
	return { until: v.until, ownerEvent: v.ownerEvent, at: v.at };
}

/** Record a lift, replacing any earlier one. */
export function writeLift(dir: string, lift: Lift): void {
	mkdirSync(dir, { recursive: true });
	replaceFile(liftPath(dir), JSON.stringify(lift));
}

function taskLiftsPath(dir: string): string {
	return join(dir, "task-lifts.json");
}

/** The task lifts on record, by work order. Each may have expired: `admit` compares `until`. */
export function readTaskLifts(dir: string): Record<string, Lift> {
	const file = taskLiftsPath(dir);
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw err;
	}
	const malformed = () => new Error(`spend pace: malformed task-lifts.json: ${file}`);
	let v: Record<string, Partial<Lift> | null>;
	try {
		v = JSON.parse(text) as Record<string, Partial<Lift> | null>;
	} catch {
		throw malformed();
	}
	if (!v || typeof v !== "object" || Array.isArray(v)) throw malformed();
	// fromEntries, not an assignment loop: a work order named `__proto__` must stay an own key.
	return Object.fromEntries(
		Object.entries(v).map(([wo, l]) => {
			if (!isName(wo) || !l || typeof l.until !== "number" || typeof l.ownerEvent !== "string" || typeof l.at !== "number") {
				throw malformed();
			}
			return [wo, { until: l.until, ownerEvent: l.ownerEvent, at: l.at }];
		}),
	);
}

/** Record a task lift for one work order, replacing that work order's earlier one. */
export function writeTaskLift(dir: string, wo: string, lift: Lift): void {
	mkdirSync(dir, { recursive: true });
	replaceFile(taskLiftsPath(dir), JSON.stringify({ ...readTaskLifts(dir), [wo]: lift }));
}

/** Remove one work order's task lift. Returns whether one was on record. */
export function clearTaskLift(dir: string, wo: string): boolean {
	const lifts = readTaskLifts(dir);
	if (!Object.hasOwn(lifts, wo)) return false;
	delete lifts[wo];
	replaceFile(taskLiftsPath(dir), JSON.stringify(lifts));
	return true;
}

/** Remove the lift. Returns whether one was on record. */
export function clearLift(dir: string): boolean {
	try {
		unlinkSync(liftPath(dir));
		return true;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw err;
	}
}

/** The plan's latest provider usage-limit refusal (`cap/<plan>.json`, SL14/SL17). */
export interface Cap {
	at: number;
	/** Reset instant of the capped window captured when the refusal occurred, if known. */
	resetsAtMs?: number;
}

const CAP_SPAN_MS = 7 * 86_400_000;

function capPath(dir: string, plan: PlanName): string {
	return join(dir, "cap", `${plan}.json`);
}

function readCapFile(file: string): Cap {
	const text = readFileSync(file, "utf8");
	let v: Partial<Cap>;
	try {
		v = JSON.parse(text) as Partial<Cap>;
	} catch {
		throw new Error(`spend pace: malformed cap file ${file}`);
	}
	if (
		!v ||
		typeof v !== "object" ||
		Array.isArray(v) ||
		typeof v.at !== "number" ||
		!Number.isFinite(v.at) ||
		(v.resetsAtMs !== undefined && (typeof v.resetsAtMs !== "number" || !Number.isFinite(v.resetsAtMs)))
	) {
		throw new Error(`spend pace: malformed cap file ${file}`);
	}
	return v.resetsAtMs !== undefined ? { at: v.at, resetsAtMs: v.resetsAtMs } : { at: v.at };
}

/** The plan's latest cap, or undefined when none was recorded. */
export function readCap(dir: string, plan: PlanName): Cap | undefined {
	try {
		return readCapFile(capPath(dir, plan));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

/** Record a provider cap refusal, replacing any earlier cap for `plan`. */
export function writeCap(dir: string, plan: PlanName, cap: Cap): void {
	const file = capPath(dir, plan);
	mkdirSync(join(dir, "cap"), { recursive: true });
	replaceFile(file, JSON.stringify(cap));
}

/** Record a cap refusal for `plan` at `now`, capturing the active window's reset instant when stored. */
export function recordCap(dir: string, plan: PlanName, now: number): Cap {
	const anchor = readAnchor(planStateDir(dir, plan));
	const resetsAtMs = anchor?.weekly?.resetsAtMs;
	const cap: Cap = resetsAtMs !== undefined && resetsAtMs > now ? { at: now, resetsAtMs } : { at: now };
	writeCap(dir, plan, cap);
	return cap;
}

/**
 * Whether a recorded cap is still active at `now`. Clears once the capped window's reset
 * instant passes (captured at refusal time) or once `spanMs` (7 days) elapses since `cap.at`.
 * Never clears merely because `weekly.percent < 100` (a 5h or sharing-limit cap can fire while weekly < 100%).
 */
export function isCapActive(cap: Cap | undefined, now: number, spanMs: number = CAP_SPAN_MS): boolean {
	if (!cap) return false;
	if (cap.resetsAtMs !== undefined && now >= cap.resetsAtMs) return false;
	if (now - cap.at >= spanMs) return false;
	return true;
}
