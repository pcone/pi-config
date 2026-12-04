/**
 * Shared state files other than the ledger: the day's opening values and the
 * owner's lift. Each is written whole, then published, so a reader never sees a
 * partial file.
 */
import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(compute()));
	try {
		linkSync(tmp, file);
		return { value: readDayOpen(file), won: true };
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		return { value: readDayOpen(file), won: false };
	} finally {
		unlinkSync(tmp);
	}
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

/** Record a lift, replacing any earlier one. Written whole, then renamed into place. */
export function writeLift(dir: string, lift: Lift): void {
	mkdirSync(dir, { recursive: true });
	const tmp = `${liftPath(dir)}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(lift));
	renameSync(tmp, liftPath(dir));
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
