/**
 * Subagent nesting depth, read from `PI_SUBAGENT_DEPTH` (decision 028). Chat
 * and the subagent harness both read it, so it lives outside the harness.
 */

/**
 * Decision 028: nesting depth of the *current* process. The root session
 * is 0; each subagent spawn adds one. Used to cap orchestrator nesting
 * at one level. Malformed stamps fail closed (deny, never grant).
 */
export function subagentDepth(env: NodeJS.ProcessEnv = process.env): number {
	const raw = env.PI_SUBAGENT_DEPTH;
	if (raw === undefined || raw === "") return 0;
	const n = Number(raw);
	if (!Number.isFinite(n) || n < 0) return MAX_ORCHESTRATOR_NESTING_DEPTH;
	return Math.floor(n);
}

/** Decision 028: the depth stamped on a child spawned by this process. */
export function nextSubagentDepth(env: NodeJS.ProcessEnv = process.env): number {
	return subagentDepth(env) + 1;
}

/** Decision 028: an orchestrator may nest once — depth 1 may spawn orchestrators, depth 2 may not. */
export const MAX_ORCHESTRATOR_NESTING_DEPTH = 2;
