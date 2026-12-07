/**
 * A cross-process run lock: a file holding `<pid> <start time>`, taken whole and
 * replaced under a claim file. Moved from agent-chat's `apps/headless-run/lock.ts`
 * (agent-chat imports pi-config, never the reverse); the checkout reaper's pass
 * takes it (`docs/design/checkout-reaper.md` § Entry points).
 *
 * Linux only. The start time is read from `/proc/<pid>/stat`. Where `/proc` does not
 * exist (macOS), `processStart` answers undefined for every pid, so a holder is never
 * alive and a contender always replaces the lock: the lock excludes nothing there.
 * It does not wedge or throw either, so a pass on macOS runs as it did before the lock.
 */

import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Field 22 of `/proc/<pid>/stat`: the process's start time in clock ticks since boot. Undefined when the pid is gone. */
export function processStart(pid: number): string | undefined {
	let stat: string;
	try {
		stat = readFileSync(`/proc/${pid}/stat`, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw e;
	}
	// The comm field may hold spaces and parentheses: count fields after its last `)`.
	return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
}

/** `<pid> <start time>`: what a lock file and a claim file hold. */
export const lockLine = (pid: number): string => `${pid} ${processStart(pid) ?? "unknown"}\n`;

/** A holder is alive only if its pid exists and its start time is the recorded one, so a reused pid is not a holder. */
function holderAlive(file: string): boolean {
	const [pid, start] = readFileSync(file, "utf8").trim().split(" ");
	if (!/^\d+$/.test(pid ?? "") || !start) throw new Error(`${file} is malformed: ${JSON.stringify(readFileSync(file, "utf8"))}`);
	return processStart(Number(pid)) === start;
}

/**
 * Returns the release, or undefined when a live process holds the lock or is replacing it.
 * A lock appears whole: written to a temp file, then `link`ed (fails if one exists). A dead holder's
 * lock is replaced under a claim file taken the same way, so two contenders cannot delete each other's lock.
 */
export function acquireLock(file: string): (() => void) | undefined {
	const claim = `${file}.replace`;
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, lockLine(process.pid));
	const take = (target: string): boolean => {
		try {
			linkSync(tmp, target);
			return true;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
			throw e;
		}
	};
	try {
		if (take(file)) return () => unlinkIfOurs(file);
		if (holderAlive(file)) return undefined;
		if (!take(claim)) {
			if (holderAlive(claim)) return undefined;
			unlinkSync(claim);
			if (!take(claim)) return undefined;
		}
		try {
			if (holderAlive(file)) return undefined;
			unlinkSync(file);
			if (!take(file)) throw new Error(`could not take ${file} after replacing a dead holder's lock`);
			return () => unlinkIfOurs(file);
		} finally {
			unlinkSync(claim);
		}
	} finally {
		unlinkSync(tmp);
	}
}

/** A lock already replaced or removed is not ours to release: on macOS a contender replaces a live holder's lock, and that holder's release then finds none. */
const unlinkIfOurs = (file: string): void => {
	let held: string;
	try {
		held = readFileSync(file, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
		throw e;
	}
	if (held === lockLine(process.pid)) unlinkSync(file);
};
