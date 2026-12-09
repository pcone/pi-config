/**
 * The derived waits any process can compute: the sources whose state is on disk.
 * `waits.ts` declares the ids (`DECLARED_DERIVED`); this file binds each disk id to
 * its collector, so chatd reads a seat's running children through the function the
 * seat registers. `waits.ts` stays free of feature imports (design:
 * docs/design/checkpoint-waits.md § Derived sources).
 */

import { lstatSync } from "node:fs";
import { inFlightWaits } from "./subagent-state.ts";
import { registerDiskSource, type DerivedWait, type DiskCollector, type DiskSourceId, type DropReport, type WaitCollection } from "./waits.ts";

/**
 * One collector per declared disk id, typed over them: tsc rejects a table that omits one. No
 * suite runs tsc, so a row checks the key set at run time.
 */
export const DISK_COLLECTORS: Readonly<Record<DiskSourceId, DiskCollector>> = Object.freeze({
	"subagent-async": ({ sessionId }, onDropped) => inFlightWaits(sessionId, onDropped),
});

/** Register the disk source `id` with the table's collector. The one registration call for a disk id. */
export function registerTableSource(id: DiskSourceId): void {
	registerDiskSource({ id, collect: DISK_COLLECTORS[id] });
}

/** Whether `path` does not exist (ENOENT). Any other failure to look is not "missing". */
function isMissing(path: string): boolean {
	try {
		lstatSync(path);
		return false;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "ENOENT";
	}
}

/**
 * Every disk source's waits for one session, whether or not any process registered the sources.
 * A malformed meta, or a registry directory that exists and cannot be read, throws naming it: the
 * caller decides a seat is idle on an empty answer. A missing directory is no children: the
 * registry is under /tmp, which a reboot empties, so none means no subagent has spawned since
 * (docs/design/checkpoint-waits.md § Derived sources). `collectors` is a seam for rows that need a
 * table of their own.
 *
 * Known gap: `inFlightWaits` also adopts a child whose `ownerPid` is the asking process's own
 * pid. This reader has a session id and no pid, so a child started before a session switch
 * (`checkpoint_fork`, `/go`) in the same process is missed.
 */
export function diskDerivedWaits(
	input: WaitCollection,
	collectors: Readonly<Record<DiskSourceId, DiskCollector>> = DISK_COLLECTORS,
): DerivedWait[] {
	const onDropped: DropReport = (target, kind) => {
		if (kind === "dir" && isMissing(target)) return;
		throw new Error(`disk wait source: cannot read the subagent registry ${kind === "dir" ? "directory" : "entry"} ${target}`);
	};
	return (Object.keys(collectors) as DiskSourceId[]).flatMap((id) => collectors[id](input, onDropped));
}
