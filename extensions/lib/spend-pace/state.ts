/**
 * Shared state files other than the ledger: the day's opening values and the
 * owner's lift. Each is written whole, then published, so a reader never sees a
 * partial file.
 */
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface DayOpen {
	spentBefore: number;
	allowance: number;
}

function readDayOpen(file: string): DayOpen {
	const v = JSON.parse(readFileSync(file, "utf8")) as Partial<DayOpen>;
	if (typeof v.spentBefore !== "number" || typeof v.allowance !== "number") {
		throw new Error(`spend pace: malformed day-open file ${file}`);
	}
	return { spentBefore: v.spentBefore, allowance: v.allowance };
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

/** The owner's lift: `until` in epoch ms, or undefined when no lift file exists. */
export function readLiftedUntil(dir: string): number | undefined {
	let text: string;
	try {
		text = readFileSync(join(dir, "override.json"), "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
	const v = JSON.parse(text) as { until?: unknown };
	if (typeof v.until !== "number") throw new Error(`spend pace: override.json has no numeric \`until\``);
	return v.until;
}
