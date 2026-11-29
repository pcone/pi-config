/**
 * The disk watch (015/45): every 10 minutes chatd reads `statfs` of each
 * configured path on the box it runs on and posts to `#ops` as a filesystem
 * crosses a threshold. The level of each path survives a restart in
 * `@pi-system`'s account data `dev.pi.disk_alerts`. The VPS's disk is
 * deferred (docs/TODO.md § Chat deferrals).
 */

import { statfs } from "node:fs/promises";
import { hostname } from "node:os";
import type { OwnedRooms } from "./owned.ts";
import type { Core } from "./types.ts";

export const DISK_PASS_MS = 600_000;
const ACCOUNT_DATA = "dev.pi.disk_alerts";

/** `ok` below the warn threshold, or since usage fell under the clear threshold; `warn` and `critical` stay set until then. */
export type DiskLevel = "ok" | "warn" | "critical";

export function isDiskLevel(v: unknown): v is DiskLevel {
	return v === "ok" || v === "warn" || v === "critical";
}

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

	async load(): Promise<void> {
		const stored = (await this.core.hs.accountData<Record<string, unknown>>(this.core.systemUser, ACCOUNT_DATA)) ?? {};
		for (const [path, level] of Object.entries(stored)) {
			if (!isDiskLevel(level)) throw new Error(`chatd cannot start: ${ACCOUNT_DATA} holds ${JSON.stringify(level)} for ${path}, not a disk level`);
			this.levels[path] = level;
		}
	}

	/**
	 * One pass over every configured path, one at a time: the pass at start and a
	 * later one must not both post a crossing. A path that cannot be read or posted
	 * does not stop the others; the pass then throws, naming each, and the next pass retries.
	 */
	run(): Promise<void> {
		return this.core.serial("disk-watch", async () => {
			const read = this.core.deps.statfs ?? statfs;
			const failed: string[] = [];
			for (const path of this.core.config.disk.paths) {
				try {
					await this.observe(path, usedPct(await read(path)));
				} catch (err) {
					failed.push(`${path}: ${(err as Error).message}`);
				}
			}
			if (failed.length > 0) throw new Error(`disk watch failed for ${failed.join("; ")}`);
		});
	}

	private async observe(path: string, pct: number): Promise<void> {
		const { warnPct, criticalPct, clearPct } = this.core.config.disk;
		// A path never observed holds no crossing yet (docs/design/chat.md § Disk alerts).
		const before = this.levels[path] ?? "ok";
		const shown = `${path} is ${Math.round(pct)}% full on ${hostname()}`;
		let after = before;
		if (pct >= criticalPct && before !== "critical") {
			await this.owned.opsPost(`${shown} (at ${criticalPct}% or more).`, true);
			after = "critical";
		} else if (pct >= warnPct && before === "ok") {
			await this.owned.opsPost(`${shown} (at ${warnPct}% or more).`);
			after = "warn";
		} else if (pct < clearPct && before !== "ok") {
			await this.owned.opsPost(`${shown}, back under ${clearPct}%.`);
			after = "ok";
		}
		if (after === before) return;
		const next = { ...this.levels, [path]: after };
		await this.core.hs.putAccountData(this.core.systemUser, ACCOUNT_DATA, next);
		this.levels = next;
	}
}
