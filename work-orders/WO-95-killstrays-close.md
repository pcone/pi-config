# WO-95: killStrays waits for the killed child's close

Issue pi-config #95; triage pin C7 at f4f60c8 (`bug-triage/worktree-cleanup-race`), queue row e438eed. Carrier: rokusho on a Claude worker; Mira gates. Lands apart from heavy yield.

## Defect

`killStrays` in `tests/subagent-worktree-creation-failure.test.ts` sends `SIGKILL`, then sleeps a fixed 50 ms before unlinking the session's files. The child's `close` handler (`extensions/subagent-async/spawn.ts`, `proc.on("close", …)`) removes the session from `running` later than that under load. C6 then captures `runningBefore` with C5's entry still present, and fails when the entry leaves mid-row.

## Mechanism

- For each tracked session, register a one-shot `close` listener on its `proc` before sending `SIGKILL`, then await it, and only then unlink the files.
- spawn.ts's handler is registered first and reaches `running.delete(sessionId)` with no `await` before it. So by the time the test's listener runs, the entry is gone.
- An entry still in `_testRunning` has not closed, because its close handler deletes it. So the listener cannot miss an earlier close.
- Drop the 50 ms sleep. Add no other wall-clock wait or deadline; the runner's per-test timeout bounds a hang.
- Test files only. No production change.

## C7

Keep the row's intent: `killStrays` does not return while a killed child is still tracked. Rebuild it without a real timer, per the owner's ruling (2026-12-22, at rokusho's terminal): "yeah no real timers - we should fix up the existing cases too". The row as pinned models a late close with `setTimeout(…, 120)`.

- The fake `proc` is an `EventEmitter` with a `kill` that records the signal.
- A close listener that deletes the entry from `_testRunning` stands in for spawn.ts's handler.
- `close` is what releases `killStrays`. The row starts `killStrays()` without awaiting it and flushes microtasks (a loop of `await Promise.resolve()`, no macrotask or timer). Before `close`, it asserts the promise is unresolved, the entry is present, exactly one `SIGKILL` was sent, and the meta file the row wrote at `metaPath(sid)` still exists.
- It emits `close`, flushes microtasks only, and asserts the promise has resolved, the entry is gone, and the meta file is unlinked.
- The fixed 50 ms sleep is a macrotask, so it is still pending at the post-close flush. Unlinking before the close wait fails the pre-close meta-file assertion.

## Preparatory refactor

None. The change replaces one sleep in one helper, and `killStrays` has one producer of the wait (its own loop).

## Acceptance

- C7 passes at the tip. Restore the 50 ms sleep in place of the close wait, run C7 alone, and show it red.
- `tests/subagent-worktree-creation-failure.test.ts` passes in full.
- `rg -n 'setTimeout|Bun\.sleep' tests/subagent-worktree-creation-failure.test.ts` shows no hits at the tip.

## Out of scope

`waitUntilUntracked` in `tests/helpers/subagent-lifecycle.ts` polls every 25 ms, and its callers are in four files. It belongs to pi-config's own no-real-timers order (agent-chat `WO-no-real-timers-in-tests` § Carrier). Carrier: rokusho, to be written after agent-chat stage 1.
