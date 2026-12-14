/**
 * Ambient subagent control for tests that drive the subagent tool gate.
 *
 * The harness injects PI_SUBAGENT_ALLOWLIST / PI_SUBAGENT_DEPTH / PI_IS_SUBAGENT
 * into every subagent process, and the gate (extensions/subagent-async) reads
 * them: an inherited allowlist refuses the `implement`/`orchestrator` spawns a
 * boundary row is about, and an inherited depth counts against the nesting cap.
 * It also sets PI_PEER_NAME to the session id (docs/design/subagent-tools.md § The child), so a suite run
 * inside a named session hands that name to every child a file that does not
 * scrub it spawns, and sibling subagents collide on one chat account. That env
 * sensitivity is the feature under test, so the suite must not inherit it
 * (pi-config#9): a file whose rows are not about env control scrubs it in
 * `beforeAll`, and a row that *is* about env control sets the value it exercises.
 *
 * A spawn that omits `env` gets whatever the runner's default is, and that
 * default changed under us: bun 1.3.11 handed the child the env snapshot taken at
 * process start, 1.4.5 hands it the live env (pi-config#7, commit afe16c9). Spawns
 * therefore pass `childEnv()`,
 * which spreads the *live* env, so the child's env does not depend on which
 * runner ran us.
 *
 * The gate vars are injected into every run by `.env.test` (pi-config#22), so the
 * scrub is not a workaround for an inherited value: it is how a file says its rows
 * are about the gate's behaviour rather than the ambient env.
 */

import { SPEND_ROLE_ENV, SPEND_SEAT_ENV, SPEND_WORK_ORDER_ENV } from "../../extensions/lib/spend-attribution.ts";

/** The vars `.env.test` injects into every run (the harness's own subagent vars). */
export const INJECTED_ENV_VARS = ["PI_SUBAGENT_ALLOWLIST", "PI_SUBAGENT_DEPTH", "PI_IS_SUBAGENT"] as const;

/**
 * The vars a scrub clears: the injected gate vars, `PI_PEER_NAME`, and the spend
 * stamps a dispatch sets (WO-spend-why).
 */
export const SUBAGENT_ENV_VARS = [
	...INJECTED_ENV_VARS,
	"PI_PEER_NAME",
	SPEND_SEAT_ENV,
	SPEND_ROLE_ENV,
	SPEND_WORK_ORDER_ENV,
] as const;

/** Unset the `SUBAGENT_ENV_VARS`. `scrubSubagentEnv` is this plus a snapshot. */
export function unsetSubagentEnv(): void {
	for (const key of SUBAGENT_ENV_VARS) delete process.env[key];
}

/**
 * Snapshot the `SUBAGENT_ENV_VARS`, unset them, and return the restore to call from
 * `afterAll` (which bun runs even when a row failed). At row level the same
 * call brackets the value the row sets, so the file's scrubbed baseline comes
 * back afterwards instead of the harness's inherited one.
 */
export function scrubSubagentEnv(): () => void {
	const saved = SUBAGENT_ENV_VARS.map((key) => [key, process.env[key]] as const);
	unsetSubagentEnv();
	return () => {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
}

/**
 * Set (or with `undefined`, unset) `name` for one row and return the restore to
 * call from `finally`. The one save/restore in the suite: a row that sets a root
 * and a row that must read the *unset* production default differ only in the
 * value they pass.
 *
 * The restore puts back what was there — the preload's temp root — rather than
 * deleting the variable: an unset override is the production path, so a row
 * that deletes it mid-file hands the next row the box's real `/tmp` or cargo
 * root (WO-2026-099).
 */
export function setEnvForRow(name: string, value: string | undefined): () => void {
	const previous = process.env[name];
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
	return () => {
		if (previous === undefined) delete process.env[name];
		else process.env[name] = previous;
	};
}

/**
 * The env to hand a child process explicitly: the live env plus `overrides`
 * (`undefined` removes a key), always without `NODE_ENV`. Never spawn without it
 * — see the startup-snapshot note above.
 */
export function childEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	// `bun test` sets NODE_ENV=test and loads `.env.test` at startup (pi-config#22): a bun child
	// started in this repo with it set re-reads that file into its own snapshot, and the three
	// vars come back after the parent scrubbed them (the owner-asks print-mode row went red that
	// way). Nothing in the suite reads NODE_ENV.
	delete env.NODE_ENV;
	for (const [key, value] of Object.entries(overrides)) {
		if (value === undefined) delete env[key];
		else env[key] = value;
	}
	return env;
}
