// The disk-use log the hourly reap pass appends to (WO-disk-cruft D4 S7). Format and
// retention: docs/design/checkout-reaper.md § Entry points.
import * as fs from "node:fs";
import * as path from "node:path";

const RETAIN_MS = 30 * 24 * 60 * 60 * 1000;
const KIB = 1024;

export interface StatfsFields {
	bsize: number;
	blocks: number;
	bfree: number;
	bavail: number;
}

export type Statfs = (dir: string) => StatfsFields;

export function reapUsageFile(home: string): string {
	return path.join(home, ".cache", "pi-config", "reap-usage.tsv");
}

/** Append `<ISO time>\t<used KiB>\t<size KiB>` for the filesystem holding
 *  `<home>/Developer`, counted as `df` counts it, then drop lines older than 30 days.
 *  Throws, naming the path, when statfs or the write fails. */
export function appendReapUsage(opts: { home: string; now?: Date; statfs?: Statfs }): void {
	const now = opts.now ?? new Date();
	const statfs = opts.statfs ?? ((dir: string) => fs.statfsSync(dir));
	const dir = path.join(opts.home, "Developer");

	let s: StatfsFields;
	try {
		s = statfs(dir);
	} catch (err) {
		throw new Error(`reap-usage: statfs ${dir} failed: ${(err as Error).message}`, { cause: err });
	}
	const usedKiB = Math.ceil(((s.blocks - s.bfree) * s.bsize) / KIB);
	const sizeKiB = usedKiB + Math.ceil((s.bavail * s.bsize) / KIB);

	const file = reapUsageFile(opts.home);
	const cutoff = now.getTime() - RETAIN_MS;
	const kept = readLines(file).filter((line) => {
		const at = Date.parse(line.split("\t")[0]);
		if (Number.isNaN(at)) throw new Error(`reap-usage: ${file} has a line without an ISO time: ${line}`);
		return at >= cutoff;
	});
	kept.push(`${now.toISOString()}\t${usedKiB}\t${sizeKiB}`);

	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	fs.writeFileSync(temp, `${kept.join("\n")}\n`);
	fs.renameSync(temp, file);
}

function readLines(file: string): string[] {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw new Error(`reap-usage: read ${file} failed: ${(err as Error).message}`, { cause: err });
	}
	return text.split("\n").filter((line) => line !== "");
}
