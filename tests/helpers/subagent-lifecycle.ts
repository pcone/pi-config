/** Wait for a child close handler to finish writing its log footer.
 *
 * The close handler removes the running session only after logging its
 * completion footer. Deleting the log earlier races that write and leaks a
 * newly recreated file under /tmp.
 */
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { _testRunning, metaPath } from "../../extensions/subagent-async/index.ts";

/** Remove everything a real spawn leaves for a handle: its meta, log, socket and
 *  its child transcript under `~/.pi/agent/sessions`. One mechanism for the
 *  cleanup row, so a K-row run leaves no `/tmp` or `/resume` litter behind. */
export function removeSpawnArtifacts(sid: string): void {
	const files = [metaPath(sid), `/tmp/pi-subagent-${sid}.log`, `/tmp/pi-subagent-${sid}.sock`];
	const sessionsRoot = join(homedir(), ".pi", "agent", "sessions");
	try {
		for (const dir of readdirSync(sessionsRoot)) {
			let entries: string[] = [];
			try {
				entries = readdirSync(join(sessionsRoot, dir));
			} catch {
				continue;
			}
			for (const entry of entries) if (entry.endsWith(`_${sid}.jsonl`)) files.push(join(sessionsRoot, dir, entry));
		}
	} catch {
		// no transcripts directory
	}
	for (const f of files) {
		try {
			rmSync(f, { force: true });
		} catch {
			// best-effort
		}
	}
}

/**
 * Resolves once the harness no longer tracks `sid`, after the child's `close`. The one close waiter: it subscribes
 * to `close` only while the running record exists, and that fixes the order the wait stands on.
 *
 * - A record exists only between `spawnSubagent`'s `running.set` (spawn.ts, after `spawn()` and the handlers, with
 *   no `await` in between) and the first of the `close` handler's `running.delete` (before its first `await`) and
 *   the `error` handler's. `close` is a later event than any code that finds the record, so the listener added here
 *   is in time. A record outlives its child's `close` only when the extension's `close` listener throws before
 *   `running.delete`; a caller arriving after that waits until the runner's timeout.
 * - The extension's `close` listener is registered at spawn, so it runs before this one: the footer is logged and
 *   the record deleted when the wait resolves. A record still present then throws.
 * - No record: the child is untracked, whatever its close did, and the wait resolves. A failed spawn (`error`,
 *   then `close`, on bun and node) reaches that state through the `error` handler.
 * - A record with no child (a re-attached session, `proc: null`) has no `close` to wait on and throws.
 *
 * The record is deleted before the delivery (`deliverCloseResult`, after awaits): a row that reads what was
 * delivered waits on the delivery.
 */
export async function untracked(sid: string): Promise<void> {
	const rs = _testRunning.get(sid);
	if (!rs) return;
	if (!rs.proc) throw new Error(`${sid} is tracked without a child process: no close event to wait on`);
	const proc = rs.proc;
	await new Promise<void>((resolve) => proc.once("close", () => resolve()));
	if (_testRunning.get(sid)) throw new Error(`${sid} is still tracked after its child closed`);
}
