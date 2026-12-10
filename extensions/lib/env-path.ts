/**
 * The rule for a harness path override: an environment variable that replaces a
 * default path, or fails the call. Never a fallback.
 *
 * Three overrides answer the same question — "where does this path come from
 * when there is no argument to say?" — and each one is resolved from inside
 * code a test drives with no argument (`createWorktree`, the `session_start`
 * recovery scan, the reap's cargo bound). Process state is the only seam a test
 * has, so the rule lives once, here:
 *
 * - `PI_SUBAGENT_WT_ROOT` — the subagent worktree base.
 * - `PI_SUBAGENT_META_DIR` — the `pi-subagent-*` metas dir.
 * - `PI_SUBAGENT_CARGO_HOME` — the home whose `.cache/cargo-target` the reap
 *   bounds and prunes.
 *
 * Empty, relative or NUL-bearing values throw rather than fall back: the
 * fallback is the bug, because a typo would put a test's files in a human's
 * directory (or make a test read the box's live registry) silently.
 *
 * {@link envOverride} is the blank-is-an-error half alone, for a caller whose
 * directory may be relative and whose unset answer is a real default (the spend
 * ledger, the request log). {@link absoluteEnvPath} adds the absolute and NUL
 * checks.
 *
 * An absorb-all path an override travels through calls
 * {@link rethrowIfUnusableEnvPath}: a recovery scan tolerates a torn meta, not a
 * root it could not resolve. A caller that can read the override outside its
 * catch, or before the chain that would absorb it, does that instead.
 *
 * A best-effort writer is the exception: it abandons the write and reports the
 * throw once, and substitutes no path, so it is not the fallback this rule
 * forbids. The request log's writer is that shape (docs/design/model-proxy.md
 * § Stage 1), so it does not call the rethrow.
 *
 * Decisions: decisions/subagents/049-injectable-worktree-root.md (the shape),
 * 053-recovery-scan-process-wide-root.md (the other two).
 */
import { isAbsolute } from "node:path";

/**
 * An override is set but cannot name a path. Thrown, never absorbed as a path:
 * the value replaces the real path or fails the call. A best-effort writer may
 * abandon its write and report the throw once instead (module rule above).
 */
export class UnusableEnvPathError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UnusableEnvPathError";
	}
}

/**
 * `$name` when it is set, `fallback` when it is unset, and an error when it is
 * set to nothing: `""` names the cwd, so a typo would put a directory somewhere
 * nobody chose. A set value is returned unchanged, whitespace and a relative
 * path included; {@link absoluteEnvPath} is this rule plus the absolute check.
 */
export function envOverride(name: string, fallback: string, label?: string): string {
	const value = process.env[name];
	if (value === undefined) return fallback;
	if (value.trim() === "") throw new UnusableEnvPathError(`${label ? `${label}: ` : ""}${name} is set but empty`);
	return value;
}

/**
 * `$name` when it is set and absolute, `fallback` when it is unset.
 *
 * `makeError` keeps a caller's own error class where the failure has a name of
 * its own (`UnusableWorktreeRootError`). That class extends
 * {@link UnusableEnvPathError}, so one `instanceof` covers every variable.
 */
export function absoluteEnvPath(
	name: string,
	fallback: string,
	makeError: (message: string) => Error = (message) => new UnusableEnvPathError(message),
): string {
	const value = process.env[name];
	if (value === undefined) return fallback;
	if (value.length === 0 || value.includes("\0") || !isAbsolute(value)) {
		throw makeError(`${name} must be an absolute path, got ${JSON.stringify(value)}`);
	}
	return value;
}

/**
 * Re-throw an unusable override from a `catch` that absorbs every other
 * failure. A scan that reads the fallback after a failed override is exactly
 * the leak the override removes, so the failure must reach the caller.
 */
export function rethrowIfUnusableEnvPath(e: unknown): void {
	if (e instanceof UnusableEnvPathError) throw e;
}
