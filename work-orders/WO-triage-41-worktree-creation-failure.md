# A failed worktree creation fails the dispatch, naming git's error

**order**: WO-triage-41
**issue**: pcone/pi-config#41
**status**: open

## Task summary

`createWorktree` returns `null` for "not a git repo", for "`git worktree add` failed", and for any exception (`extensions/subagent-async/worktree.ts:30-158`). The caller turns that `null` into one prose note and spawns the child in the caller's own working tree (`extensions/subagent-async/index.ts:1596-1613`), so a transient git failure silently drops the isolation the dispatch asked for: the child edits the parent's tree, and the only symptom is a test like `tests/work-record-landing.test.ts:242` failing far from the cause.

## Change

`createWorktree` returns `null` only when isolation is impossible in principle — `rev-parse --show-toplevel` fails, i.e. the directory is not a git repo. Every other failure throws an `Error` naming the git command and its stderr:

- `git worktree add` (`worktree.ts:107`) — include the branch name, the path and `wtResult.stderr.trim()`.
- the `catch` arm (`worktree.ts:157`) — rethrow `UnusableWorktreeRootError` as today; rethrow everything else instead of returning `null`.

The caller's note then stays honest: it prints only for the non-repo case. Leave the message text alone apart from that.

## Rows

New file `tests/subagent-worktree-creation-failure.test.ts`:

- a repo whose branch `pi-subagent-<sessionId suffix>` already exists: `createWorktree` throws, and the message carries git's `already exists` plus the branch name. **Red today** (resolves `null`).
- a directory that is not a git repo: still resolves `null`. **Green today; pins the surviving arm.**
- a dispatch-level row: the registered `subagent` tool called with `isolate: true` in a repo whose target branch is taken returns `isError: true` and spawns no child. Red today (it spawns, and the result carries the isolation note instead).

## Prohibitions

- Do not remove the `null` arm; "not a git repo" must keep working, and `tests/subagent-worktree-paths.test.ts` pins the path shape.
- Do not add a retry, a fallback or an "isolation unavailable" option on failure.
- Do not touch the stale-leftover cleanup, the lock, or the carry overlay.

## Tests

`bun test tests/subagent-worktree-creation-failure.test.ts tests/work-record-landing.test.ts tests/subagent-worktree-paths.test.ts tests/subagent-worktree-lock.test.ts tests/subagent-isolation.test.ts 2>/dev/null || bun test tests/subagent-worktree-creation-failure.test.ts tests/work-record-landing.test.ts`, then `bin/test` on the landing tip.
