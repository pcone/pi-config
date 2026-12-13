/**
 * The run's subagent roots and suite-wide row deadline are set before any test
 * file loads. Both live here because `bunfig.toml` `[test] preload` loads this
 * file in every `bun test` process, including a nested run.
 *
 * Three paths are resolved from inside code a test drives with no argument, so
 * the only seam is process state:
 *
 * - `PI_SUBAGENT_WT_ROOT` — the worktree base `createWorktree` derives from.
 * - `PI_SUBAGENT_META_DIR` — the `pi-subagent-*` dir the `session_start`
 *   recovery scan reads. Unset, that is the box's live `/tmp` registry: other
 *   sessions' running children, their logs, their metas.
 * - `PI_SUBAGENT_CARGO_HOME` — the home whose `~/.cache/cargo-target` the reap's
 *   bound walks, and over the bound prunes with `cargo clean -p`.
 *
 * Per-file opt-in (`tests/helpers/subagent-wt-root.ts`, per-row setters) makes
 * the leak a matter of every file remembering; this makes it impossible for a
 * file that never thinks about it. A nested `bun test` loads this preload too,
 * so each process gets its own roots and deadline.
 *
 * Realpath'd, because the guard compares symlink-resolved prefixes
 * (`WORKTREE_ROOT_PREFIX` in extensions/worktree-guard.ts): on macOS `tmpdir()`
 * is `/var/folders/…`, whose realpath is `/private/var/folders/…`.
 *
 * Limit: an explicit argument wins over every override, so a consumer that
 * derives from a path it was handed — `subagentWorktreeBase(home)` — is not
 * redirected, and `reapFinishedWorktrees({ dir, home })` uses the fixture it is
 * given. The pass still resolves the overrides (and refuses an unusable one):
 * the argument names a value, it does not switch the rule off. See
 * docs/design/subagent-worktree-root.md.
 */
import { afterAll, setDefaultTimeout } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heavyEntry } from "./heavy-entry.ts";
import { PI_SUBAGENT_META_DIR_ENV } from "../extensions/lib/subagent-state.ts";
import {
	PI_SUBAGENT_CARGO_HOME_ENV,
	PI_SUBAGENT_WT_ROOT_ENV,
} from "../extensions/lib/subagent-worktree.ts";

// First statement: a suite not already under bin/heavy re-runs itself through
// `bin/heavy --` and exits with its status, before the env changes below.
const reentryStatus = heavyEntry(import.meta.dir);
if (reentryStatus !== undefined) process.exit(reentryStatus);

/**
 * Bun 1.4.5 ignores `bunfig.toml` `[test] timeout` but honours `[test] preload`
 * (pi-config#3). The deadline lives in this preload, the one home that also
 * reaches a nested `bun test`: a bare `bun test --timeout` is overridden here;
 * `bin/test` translates its `--timeout` to PI_TEST_TIMEOUT_MS so nested runs
 * inherit the deadline. A per-file `setDefaultTimeout` covers only that file's
 * run.
 *
 * Registry python rows measured 198 ms on a quiet box and 422 ms at loadavg
 * ~52. The 5 s default killed one at 5014 ms at loadavg 15/26/33 — that is a
 * kill point, not the row's requirement. 15 s bounds a hung default-governed
 * row at ~35x the loaded observation. Rows with their own `{ timeout: … }`,
 * including the sleep guard's 20_000/30_000, do not inherit this default. The
 * env lever is for the nested-run pin and fails hard rather than leaving a run
 * with no deadline.
 */
export const DEFAULT_TEST_TIMEOUT_MS = 15_000;

/** Resolve the suite deadline: an unset lever uses the default; a bad one is an error. */
export function timeoutFromEnv(value: string | undefined): number {
	if (value === undefined) return DEFAULT_TEST_TIMEOUT_MS;
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		throw new Error(`PI_TEST_TIMEOUT_MS: expected a positive finite number of milliseconds, got ${JSON.stringify(value)}`);
	}
	return parsed;
}
setDefaultTimeout(timeoutFromEnv(process.env.PI_TEST_TIMEOUT_MS));

const roots = {
	[PI_SUBAGENT_WT_ROOT_ENV]: realpathSync(mkdtempSync(join(tmpdir(), "pi-subagent-wt-run-"))),
	[PI_SUBAGENT_META_DIR_ENV]: realpathSync(mkdtempSync(join(tmpdir(), "pi-subagent-meta-run-"))),
	[PI_SUBAGENT_CARGO_HOME_ENV]: realpathSync(mkdtempSync(join(tmpdir(), "pi-subagent-cargo-run-"))),
	// The spend pace's state dir (extensions/lib/spend-pace/index.ts): a test never writes ~/.cache.
	SPEND_PACE_DIR: realpathSync(mkdtempSync(join(tmpdir(), "spend-pace-run-"))),
};
for (const [name, dir] of Object.entries(roots)) process.env[name] = dir;

// The chat extension in every pi session a test starts connects to `CHATD_SOCKET`,
// else the live `$XDG_RUNTIME_DIR/chatd.sock`, which registers test sessions as
// puppets on the production homeserver. A path nothing listens on gives a test
// the "chatd not running" state; a test that needs chatd passes its own socket.
process.env.CHATD_SOCKET = join(roots[PI_SUBAGENT_META_DIR_ENV], "no-chatd.sock");
// socketPath() falls back to $XDG_RUNTIME_DIR/chatd.sock when CHATD_SOCKET is deleted; point that
// at the same root so a row that unsets CHATD_SOCKET still reaches no live chatd (gh #32).
process.env.XDG_RUNTIME_DIR = roots[PI_SUBAGENT_META_DIR_ENV];

// `afterAll` at preload scope runs once, after the process's last test file,
// on a failed run too. Not `process.on("exit")`: bun test never emits it
// (verified on 1.3.11 — an exit handler's file write never appears). A killed
// run leaves the dirs; they are empty and under `$TMPDIR`.
afterAll(() => {
	for (const dir of Object.values(roots)) {
		try {
			rmSync(dir, { recursive: true, force: true });
		} catch {
			/* best-effort: a leftover temp dir is not the leak this pins */
		}
	}
});
