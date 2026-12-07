/**
 * `appendReapUsage` (WO-disk-cruft D4 S7): the line format, the 30-day prune, and
 * the statfs failure. Every row runs in a temp home with a fake statfs.
 *
 * Run: bun test tests/reap-usage.test.ts
 */
import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendReapUsage, reapUsageFile, type StatfsFields } from "../extensions/lib/reap-usage.ts";

const dirs: string[] = [];
function tempHome(): string {
	const home = mkdtempSync(join(tmpdir(), "reap-usage-home-"));
	dirs.push(home);
	return home;
}
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const NOW = new Date("2026-12-08T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
// 4 KiB blocks: used = (1000 − 300) × 4 KiB = 2800 KiB; avail = 200 × 4 KiB = 800 KiB.
const FS: StatfsFields = { bsize: 4096, blocks: 1000, bfree: 300, bavail: 200 };

describe("appendReapUsage", () => {
	it("appends the time, used KiB and size KiB from statfs of <home>/Developer", () => {
		const home = tempHome();
		const seen: string[] = [];
		appendReapUsage({
			home,
			now: NOW,
			statfs: (dir) => {
				seen.push(dir);
				return FS;
			},
		});
		expect(seen).toEqual([join(home, "Developer")]);
		expect(readFileSync(reapUsageFile(home), "utf8")).toBe("2026-12-08T00:00:00.000Z\t2800\t3600\n");
	});

	it("drops lines older than 30 days and keeps the rest", () => {
		const home = tempHome();
		const file = reapUsageFile(home);
		mkdirSync(join(home, ".cache", "pi-config"), { recursive: true });
		const old = new Date(NOW.getTime() - 31 * DAY_MS).toISOString();
		const edge = new Date(NOW.getTime() - 30 * DAY_MS).toISOString();
		const recent = new Date(NOW.getTime() - DAY_MS).toISOString();
		writeFileSync(file, `${old}\t1\t1\n${edge}\t2\t2\n${recent}\t3\t3\n`);
		appendReapUsage({ home, now: NOW, statfs: () => FS });
		expect(readFileSync(file, "utf8")).toBe(`${edge}\t2\t2\n${recent}\t3\t3\n2026-12-08T00:00:00.000Z\t2800\t3600\n`);
	});

	it("throws naming the path when statfs fails, and writes nothing", () => {
		const home = tempHome();
		expect(() =>
			appendReapUsage({
				home,
				now: NOW,
				statfs: () => {
					throw new Error("EACCES: boom");
				},
			}),
		).toThrow(join(home, "Developer"));
		expect(existsSync(reapUsageFile(home))).toBe(false);
	});
});
