/**
 * The disk watch (015/45): every 10 minutes chatd reads `statfs` of each
 * configured path on the box it runs on and posts to `#ops` as a filesystem
 * crosses a threshold. The level of each path survives a restart in
 * `@pi-system`'s account data `dev.pi.disk_alerts`. The VPS's disk is
 * deferred (docs/TODO.md § Chat deferrals).
 */

import { statfs } from "node:fs/promises";
import { hostname } from "node:os";
import type { DiskConfig } from "./config.ts";
import type { OwnedRooms } from "./owned.ts";
import type { Core } from "./types.ts";

export const DISK_PASS_MS = 600_000;
const ACCOUNT_DATA = "dev.pi.disk_alerts";

/** `ok` below the warn threshold, or since usage fell under the clear threshold; `warn` and `critical` stay set until then. */
export type DiskLevel = "ok" | "warn" | "critical";

/** Severity order: a level is entered by rising past its threshold, and left for `ok` only below the clear threshold. */
const RANK: Record<DiskLevel, number> = { ok: 0, warn: 1, critical: 2 };

export function isDiskLevel(v: unknown): v is DiskLevel {
	return typeof v === "string" && Object.hasOwn(RANK, v);
}

/** What a move into each level posts: the clause after the path's usage, and whether it @mentions the owner. */
const POSTS: Record<DiskLevel, { say: (c: DiskConfig) => string; mention: boolean }> = {
	ok: { say: (c) => `back under ${c.clearPct}%`, mention: false },
	warn: { say: (c) => `at ${c.warnPct}% or more`, mention: false },
	critical: { say: (c) => `at ${c.criticalPct}% or more`, mention: true },
};

/** Percent used as `df` counts it: used blocks over used plus those an unprivileged user can take. */
function usedPct(s: { blocks: number; bfree: number; bavail: number }): number {
	const used = s.blocks - s.bfree;
	const total = used + s.bavail;
	if (!(total > 0)) throw new Error(`statfs reports no blocks (blocks ${s.blocks}, bfree ${s.bfree}, bavail ${s.bavail})`);
	return (100 * used) / total;
}

export class DiskWatch {
	private levels: Record<string, DiskLevel> = {};

	constructor(
		private readonly core: Core,
		private readonly owned: OwnedRooms,
	) {}

	/**
	 * Every configured path gets a level: the stored one, else `ok` (no crossing seen yet,
	 * docs/design/chat.md § Disk alerts). A stored level outside the table fails the start.
	 */
	async load(): Promise<void> {
		const stored = (await this.core.hs.accountData<Record<string, unknown>>(this.core.systemUser, ACCOUNT_DATA)) ?? {};
		for (const [path, level] of Object.entries(stored)) {
			if (!isDiskLevel(level)) throw new Error(`chatd cannot start: ${ACCOUNT_DATA} holds ${JSON.stringify(level)} for ${path}, not a disk level`);
		}
		this.levels = {};
		for (const path of this.core.config.disk.paths) this.levels[path] = (stored[path] as DiskLevel | undefined) ?? "ok";
	}

	/**
	 * One pass over every configured path, one at a time: the pass at start and a
	 * later one must not both post a crossing. A path whose post fails does not stop
	 * the others: its failure is returned, and the next pass retries the post. A path
	 * whose `statfs` fails is returned the same way, or with `strict` (the pass at
	 * start) throws, naming the path.
	 */
	run(strict: boolean): Promise<string[]> {
		return this.core.serial("disk-watch", async () => {
			const read = this.core.deps.statfs ?? statfs;
			const failed: string[] = [];
			for (const path of this.core.config.disk.paths) {
				let pct: number;
				try {
					pct = usedPct(await read(path));
				} catch (err) {
					const what = `statfs of ${path} failed: ${(err as Error).message}`;
					if (strict) throw new Error(`chatd cannot start: ${what}`);
					failed.push(what);
					continue;
				}
				try {
					await this.observe(path, pct);
				} catch (err) {
					failed.push(`the post for ${path} failed: ${(err as Error).message}`);
				}
			}
			return failed;
		});
	}

	private async observe(path: string, pct: number): Promise<void> {
		const cfg = this.core.config.disk;
		const before = this.levels[path];
		if (before === undefined) throw new Error(`disk watch: ${path} has no level; load() gives each configured path one`);
		const thresholds: [DiskLevel, number][] = [["critical", cfg.criticalPct], ["warn", cfg.warnPct], ["ok", -Infinity]];
		// `ok` is the floor of the ladder, so every reading reaches a level.
		const reached = thresholds.find(([, at]) => pct >= at)![0];
		const after = RANK[reached] > RANK[before] ? reached : pct < cfg.clearPct ? "ok" : before;
		if (after === before) return;
		const post = POSTS[after];
		await this.owned.opsPost(`${path} is ${pct.toFixed(1)}% full on ${hostname()} (${post.say(cfg)}).`, post.mention);
		const next = { ...this.levels, [path]: after };
		await this.core.hs.putAccountData(this.core.systemUser, ACCOUNT_DATA, next);
		this.levels = next;
	}
}
