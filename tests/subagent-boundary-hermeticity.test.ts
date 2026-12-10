/**
 * The suite's verdict must not depend on the invocation-context PI_SUBAGENT_* environment
 * (pi-config#9, #22).
 *
 * What happened: `bun test` run from INSIDE a subagent failed 11 rows across three files. The
 * harness injects PI_SUBAGENT_ALLOWLIST / PI_SUBAGENT_DEPTH / PI_IS_SUBAGENT into every subagent
 * process; the boundary rows exercise real spawns through the tool gate (extensions/subagent-async
 * reads process.env.PI_SUBAGENT_ALLOWLIST for the allowlist check and subagentDepth() for the
 * nesting cap), so an inherited allowlist refused the `implement`/`orchestrator` spawns those rows
 * are about. Two work-order verifications red identically at base AND landed: the verdict was a
 * property of the invocation context, not of the code under test.
 *
 * The mechanism is injection, always on (owner ruling 2026-11-20, pi-config#22). `.env.test` in
 * the repo root carries the three vars; `bun test` sets NODE_ENV=test and loads it into the env
 * snapshot taken at process start, which is the snapshot a child spawned without `env`
 * receives — so the values reach spawns, not only in-process readers, and a real environment
 * variable still wins. A file whose rows are about something else scrubs them in `beforeAll`
 * (`tests/helpers/subagent-env.ts`), and every spawn passes `env: childEnv()`, which spreads the
 * live env and drops NODE_ENV: a bun child started in this repo with NODE_ENV=test set would
 * re-read `.env.test` and undo the parent's scrub (the owner-asks print-mode row went red that
 * way).
 *
 * Why this replaces the row that ran a child suite: it cost 292 s against a 300 s cap — a single
 * test, marginal by construction, and it grew with every file that gained a spawn site. Injection
 * covers what it covered from the other direction: every file now runs under the injected env in
 * every run, so a file that must be hermetic and is not shows up in the ordinary suite rather than
 * in a nested run of a derived subset. What is lost is the *clean-env* verdict from a plain
 * `bun test` (a dev's run is injected; `PI_SUBAGENT_ALLOWLIST= bun test` restores it) — accepted,
 * because the scrubs are what the rows depend on and they are pinned here.
 *
 * Rows:
 *
 * 1. The run carries the injected env. Without this the other rows pass on a machine where the
 *    injection silently stopped happening, which is the failure mode a vacuous check has.
 * 2. `childEnv()` drops NODE_ENV, so a scrubbed parent's bun child cannot re-read `.env.test`.
 * 3. A spawned child carries PI_PEER_NAME unless an explicit override or a scrub removes it:
 *    the row separates the two mechanisms and pins the spread.
 * 4. Every file that makes billed model calls scrubs the gate env. Those rows are the ones whose
 *    verdict a stray allowlist or depth changes for the largest cost, and the detector used to
 *    match only `createAgentSession` — turn-cap's four E rows spawn a real pi and were missed
 *    (2026-11-07), which is why the detector names the pi entry points too.
 * 5. Static: every spawn call site anywhere under tests/ passes an explicit `env`. A spawn that
 *    omits it inherits the startup snapshot even when the parent scrubbed, and that is invisible
 *    until a child which reads the vars appears — so it is pinned, not waited for. The detector
 *    takes spawn names from the node:child_process import list plus Bun.spawn/Bun.spawnSync,
 *    which makes it a LOWER BOUND: a site reached through a renamed helper
 *    (`const run = promisify(execFile)`) is not seen. Row 4 is a lower bound the same way.
 * 6. The static detector fires on a bare spawn and clears an explicit env — the row's own
 *    self-test, so a scanner that sees nothing cannot pass row 5. It reads a trailing comma
 *    (`spawnSync(cmd, args, { env: childEnv() },)`) as punctuation, not as an empty argument,
 *    keeps an elided first argument in place so the options object stays second
 *    (`spawnSync(, { env })` is cleared, not repaired), and still reports a spawn with no
 *    options object or options without `env` (pi-config#44).
 *
 * Not covered here: PI_SUBAGENT_WORKTREE / PI_SUBAGENT_PARENT_CWD
 * (extensions/worktree-guard.ts:298-299) are a different class, read once at extension load inside
 * a pi process, always overwritten at subagent spawn (extensions/subagent-async/rpc.ts,
 * `buildSubagentEnv`), so they cannot survive from a caller; the scrub set is the injected gate
 * vars plus `PI_PEER_NAME` and the spend stamps — see docs/investigations/structure-trend.md.
 *
 * Run: bun test tests/subagent-boundary-hermeticity.test.ts
 */

import { describe } from "bun:test";
import { join } from "node:path";
import { hermeticityRows } from "./helpers/hermeticity.ts";

describe("subagent-boundary hermeticity", () => {
	hermeticityRows({
		roots: [import.meta.dir],
		base: join(import.meta.dir, ".."),
		self: join(import.meta.dir, "subagent-boundary-hermeticity.test.ts"),
		// Row 4. 5 files when this row landed: turn-cap's four E rows, the two e2e files, the chat
		// live rows and model-inheritance. The chat live rows moved to agent-chat, so the floor is
		// 4. turn-cap is required because it is the file the createAgentSession-only detector
		// missed (2026-11-07).
		billedFloor: 4,
		requiredBilled: [join(import.meta.dir, "turn-cap.test.ts")],
		// Row 5. The floor is a vacuity guard, not a census.
		spawnFloor: 8,
	});
});
