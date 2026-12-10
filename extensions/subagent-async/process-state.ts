/**
 * The runner's process-wide state, in one registry on `globalThis`.
 *
 * pi can evaluate this extension twice in one process. jiti resolves a relative
 * import through the importing file's realpath, while pi's loader hands jiti the
 * configured path unresolved (`dist/core/extensions/loader.js:528`). Loaded through
 * a symlinked component of its own path, `index.ts`'s cycle re-entry (`index.ts` →
 * `worktree.ts` → `index.ts`) therefore lands on a second module record, and
 * every module-level binding exists twice.
 *
 * A duplicate evaluation must be harmless, so the state cannot live on module
 * identity. It lives here, keyed on `globalThis`: whichever evaluation sets a
 * value, the other one reads it. Same pattern as `extensions/go.ts`.
 *
 * Only `index.ts`'s module-level state belongs here. Its siblings are
 * single-instance by the same realpath collapse that duplicates `index.ts` — one
 * evaluation per pid, census in
 * `docs/investigations/subagent-wait-wake-2026-11.md` — so their timers and
 * `caffeinate` handle stay where they are.
 *
 * `liveSession` carries the id of the evaluation that set it, so a clear is
 * owned rather than anonymous: the registry is shared, so any evaluation that
 * reaches it could otherwise drop a ctx another one set. See
 * `setLiveSession`/`clearLiveSession` in `index.ts` and
 * `decisions/subagents/052-duplicate-extension-evaluation.md`.
 *
 * It carries the instance's API beside the ctx because a `/reload` replaces
 * both: a delivery must reach the instance that owns the session now, through
 * its own `sendUserMessage` (BT6 in `docs/reviews/bug-triage.md`).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ReviewerKind } from "./agents.ts";
import type { RunningSubagent } from "./index.ts";

/** One reviewer (or plan) spawn under a parent, for the review-round count. */
export interface SpawnEntry {
	reviewerKind: ReviewerKind;
	childSessionId: string;
	childAgentName: string;
	spawnedAt: number;
}

/** A parent's reviewer spawns: the in-memory view of
 *  `/tmp/pi-subagent-<parentKey>.reviewers.json`. */
export interface TrackerState {
	spawns: SpawnEntry[];
	reviewRounds: number;
	reviewCapReached: boolean;
}

/** The pi instance that owns the live session: its ctx, its API, and the
 *  evaluation that set them. `owner` is the evaluation id
 *  (`clearLiveSession` compares it); the API is the one delivery sends through. */
export interface LiveSession {
	ctx: any;
	api: ExtensionAPI;
	owner: string;
}

export interface RunnerState {
	/** Every child this process is running, keyed by subagent session id. */
	running: Map<string, RunningSubagent>;
	/** The instance that owns the live session, or null when no session is
	 *  live. */
	liveSession: LiveSession | null;
	/** The pending `wait(seconds)` timer, at most one per process. */
	activeWaitTimer: ReturnType<typeof setTimeout> | null;
	attachedSessionId: string | null;
	/** Captured from `/attach` for editor-internal notify. */
	attachCtx: any;
	parentReviewerSpawns: Map<string, TrackerState>;
}

const KEY = "__pi_subagent_async_runner_v1__";

/** The process's runner state, created on first call. */
export function runnerState(): RunnerState {
	const store = globalThis as Record<string, unknown>;
	return (store[KEY] ??= {
		running: new Map(),
		liveSession: null,
		activeWaitTimer: null,
		attachedSessionId: null,
		attachCtx: null,
		parentReviewerSpawns: new Map(),
	} as RunnerState) as RunnerState;
}
