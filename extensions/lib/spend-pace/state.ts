/**
 * Shared state files other than the ledger: the day's opening values and the
 * owner's lift. Each is written whole, then published, so a reader never sees a
 * partial file.
 */
import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { METERED_PLANS, type PlanName, type WindowName } from "./config.ts";
import { publishNew, replaceFile } from "./files.ts";
import { isName } from "./ledger.ts";

export interface DayOpen {
	/** Monthly percent used when the day opened. */
	openPercent: number;
	/** The day's allowance, percent of the month. */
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

/** The owner's reading of one window, and the allowance it implies. */
export interface Calibration {
	at: number;
	percent: number;
	allowance: number;
	ownerEvent: string;
}

/** A plan's calibrations by window. An empty record means no window has an allowance. */
export type Calibrations = Partial<Record<WindowName, Calibration>>;

function calibrationPath(dir: string, plan: PlanName): string {
	return join(dir, "calibration", `${plan}.json`);
}

function readCalibrationsFile(file: string, plan: PlanName): Calibrations {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw err;
	}
	const v = JSON.parse(text) as Record<string, Partial<Calibration>> | null;
	if (!v || typeof v !== "object" || Array.isArray(v)) {
		throw new Error(`spend pace: malformed calibration file ${file}`);
	}
	const out: Calibrations = {};
	const windows: readonly WindowName[] = METERED_PLANS[plan].estimateWindows.map((w) => w.name);
	for (const [window, c] of Object.entries(v)) {
		if (
			!windows.includes(window as WindowName) ||
			!c ||
			typeof c.at !== "number" || !Number.isFinite(c.at) ||
			typeof c.percent !== "number" || !Number.isFinite(c.percent) ||
			typeof c.allowance !== "number" || !Number.isFinite(c.allowance) || c.allowance <= 0 ||
			typeof c.ownerEvent !== "string" || c.ownerEvent === ""
		) {
			throw new Error(`spend pace: malformed calibration file ${file}`);
		}
		out[window as WindowName] = { at: c.at, percent: c.percent, allowance: c.allowance, ownerEvent: c.ownerEvent };
	}
	return out;
}

/** The calibrations on record for a plan, with no write. */
export function readCalibrations(dir: string, plan: PlanName): Calibrations {
	return readCalibrationsFile(calibrationPath(dir, plan), plan);
}

/** Record one window's calibration, replacing that window and the file whole. */
export function writeCalibration(dir: string, plan: PlanName, window: WindowName, c: Calibration): void {
	const file = calibrationPath(dir, plan);
	mkdirSync(join(dir, "calibration"), { recursive: true });
	const values = readCalibrationsFile(file, plan);
	values[window] = c;
	replaceFile(file, JSON.stringify(values));
}

/** The window whose estimate fell short at a cap, and how far short it fell. */
export interface CapMiss {
	window: WindowName;
	estimate: number;
	gap: number;
}

/** The plan's latest refusal, with the estimates taken at that instant. */
export interface Cap {
	at: number;
	estimates: Partial<Record<WindowName, number>>;
	miss: CapMiss | null;
}

function capPath(dir: string, plan: PlanName): string {
	return join(dir, "cap", `${plan}.json`);
}

function validMiss(value: unknown, windows: readonly WindowName[]): boolean {
	if (value === null) return true;
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const m = value as Partial<CapMiss>;
	return windows.includes(m.window as WindowName) &&
		typeof m.estimate === "number" && Number.isFinite(m.estimate) &&
		typeof m.gap === "number" && Number.isFinite(m.gap);
}

function readCapFile(file: string, plan: PlanName): Cap {
	const text = readFileSync(file, "utf8");
	let v: Partial<Cap>;
	try {
		v = JSON.parse(text) as Partial<Cap>;
	} catch {
		throw new Error(`spend pace: malformed cap file ${file}`);
	}
	const windows = METERED_PLANS[plan].estimateWindows.map((w) => w.name);
	if (
		!v || typeof v !== "object" || Array.isArray(v) ||
		typeof v.at !== "number" || !Number.isFinite(v.at) ||
		!v.estimates || typeof v.estimates !== "object" || Array.isArray(v.estimates) ||
		!Object.entries(v.estimates).every(([window, value]) =>
			windows.includes(window as WindowName) && typeof value === "number" && Number.isFinite(value)) ||
		!(Object.hasOwn(v, "miss") && validMiss(v.miss, windows))
	) {
		throw new Error(`spend pace: malformed cap file ${file}`);
	}
	return { at: v.at, estimates: v.estimates, miss: v.miss as CapMiss | null };
}

/** The plan's latest cap, or undefined when none was recorded. */
export function readCap(dir: string, plan: PlanName): Cap | undefined {
	try {
		return readCapFile(capPath(dir, plan), plan);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

/** Record a cap, replacing any earlier one and writing the file whole. */
export function writeCap(dir: string, plan: PlanName, cap: Cap): void {
	const file = capPath(dir, plan);
	mkdirSync(join(dir, "cap"), { recursive: true });
	replaceFile(file, JSON.stringify(cap));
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
