/**
 * The one reap pass: 027's finished-subagent reap, then the general checkout reaper
 * over `~/Developer/wt` and the `.claude/worktrees` of each checkout, under a
 * cross-process lock. The session start and `bin/reap`
 * (the hourly `reaper.timer`) both call {@link runReapPass}; nothing else chains the
 * two reaps. Rules: `docs/design/checkout-reaper.md` § Entry points.
 */

import path from "node:path";
import {
	IDLE_DAYS,
	type ReaperReport,
	reapCheckouts,
	reaperHome,
	reportPath,
	wtRoots,
	writeReaperReport,
} from "../lib/checkout-reaper.ts";
import { dropOldJobDirs } from "../lib/jobs.ts";
import { dropIdleNotesBuildOutput } from "../lib/notes-build-output.ts";
import { acquireLock } from "../lib/run-lock.ts";
import { debugLog } from "./index.ts";
import { reapFinishedWorktrees } from "./recovery.ts";
import { removeWorktreeTree } from "./worktree.ts";

/** What a trigger says when the lock is held. */
export const REAP_SKIPPED_LINE = "reap: another pass is running";

/** `~/.cache/pi-config/reaper.lock`, under the home the reaper reads. */
export function reapLockFile(): string {
	return path.join(reaperHome(), ".cache", "pi-config", "reaper.lock");
}

export interface ReapPassOptions {
	/** The session whose finished subagents 027's reap may adopt. A trigger with no live
	 *  session (`bin/reap`) passes an id no meta carries: `decideRecoveryAdoption` then
	 *  adopts only a meta whose owner pid is this process's, which none is, so the reap
	 *  removes no subagent tree and the general pass reports each meta-named tree as 027's
	 *  without judging it. Removing less is the safe side of "whose tree is this". */
	selfSessionId: string;
	/** Test seam; defaults to {@link reapLockFile}. */
	lockFile?: string;
}

export type ReapPassOutcome = { ran: false } | { ran: true; report: ReaperReport };

/**
 * Run one pass, or return `{ ran: false }` at once when another process holds the lock.
 * Never waits. A throw from the pass or from taking the lock reaches the caller.
 */
export async function runReapPass(opts: ReapPassOptions): Promise<ReapPassOutcome> {
	const release = acquireLock(opts.lockFile ?? reapLockFile());
	if (!release) return { ran: false };
	try {
		return { ran: true, report: await chain(opts.selfSessionId) };
	} finally {
		release();
	}
}

/** 027's reap first, its verdicts and the worktree paths its metas name handed to
 *  the general pass, which gates everything else (WO-2026-092). */
async function chain(selfSessionId: string): Promise<ReaperReport> {
	const wt = wtRoots();
	const subagentMetaPaths = new Set<string>();
	let subagentScopeFailed = false;
	const scopeCauses: string[] = [];
	/** The first cause, plus how many others there were: a torn file must not
	 *  hide the processing throw behind it. */
	const scopeDetail = (): string | undefined =>
		scopeCauses.length === 0
			? undefined
			: scopeCauses.length === 1
				? scopeCauses[0]
				: `${scopeCauses[0]}; ${scopeCauses.length - 1} more`;
	const subagentResults = await reapFinishedWorktrees({
		selfSessionId,
		subagentMetaPaths,
		onScopeFailed: ({ error }) => {
			scopeCauses.push(error);
			// One meta's processing threw, or the list could not be read: those
			// trees are ungoverned, so the general pass reports them and judges
			// none of them (WO-2026-092, R10; decision 051).
			subagentScopeFailed = true;
		},
	}).catch((e) => {
		// The reap failed outside any meta's turn (its bound pass, say): no
		// verdicts at all, so the whole subtree is ungoverned.
		subagentScopeFailed = true;
		scopeCauses.push(e instanceof Error ? e.message : String(e));
		debugLog(`reap: unhandled: ${e instanceof Error ? e.message : String(e)}`);
		return [];
	});
	const { report } = await reapCheckouts({
		root: wt.root,
		subagentBase: wt.subagentBase,
		subagentResults,
		subagentMetaPaths,
		subagentScopeFailed,
		subagentScopeDetail: scopeDetail(),
		removeWorktree: (deps, rs, policy) => removeWorktreeTree(deps, rs, policy),
	});
	// The notes step runs under the same lock, after the checkouts. It adds its
	// result to the report, so the file is written again with it.
	const notes = await dropIdleNotesBuildOutput();
	report.notesDropped = notes.dropped;
	report.problems.push(...notes.problems);
	// The jobs step: the one sweep of ~/.cache/pi-jobs, under this pass's lock.
	const jobs = await dropOldJobDirs({ cutoffMs: Date.now() - IDLE_DAYS * 86_400_000 });
	report.jobsDropped = jobs.dropped;
	report.problems.push(...jobs.problems);
	try {
		writeReaperReport(wt.root, report);
	} catch (e) {
		report.problems.push(`${reportPath(wt.root)} not written: ${e instanceof Error ? e.message : String(e)}`);
	}
	return report;
}
