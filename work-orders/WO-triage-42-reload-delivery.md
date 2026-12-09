# A subagent's result survives its parent's /reload: one delivery funnel through the live instance

**order**: WO-triage-42
**issue**: pcone/pi-config#42
**ruling**: BT6 (`docs/reviews/bug-triage.md`) — owner agreed to deliver to the live instance
**status**: open

## Task summary

After `/reload`, a seat running `subagent-async` dies on `uncaughtException` "This extension ctx is stale after session replacement or reload", thrown from `pi.sendUserMessage` at `extensions/subagent-async/index.ts:1081` (stale-turn timer) and `extensions/subagent-async/sleep-guard.ts:468` (`deliverResult`, reached from the child's close handler at `spawn.ts:817`). tfd-sigma sat dead for about 22 hours.

Cause: every post-turn path guards on `liveSessionCtx()` — "is any session live" — and then sends through the `pi` captured when the extension instance was created. A reload replaces the instance, the new one's `session_start` refills the shared registry slot (`index.ts:1135`), so the stale instance's guard passes and its dead API throws. The registry already records an `owner` (`process-state.ts:55`); nothing compares it, and the API is not stored at all.

Ruling BT6: the result must reach the live instance, not be dropped.

## Change

1. `process-state.ts` / `index.ts`: the live-session slot becomes `{ ctx, api, owner }`. `setLiveSession` stores both, called from `session_start`; `clearLiveSession` stays owner-checked.
2. One funnel, e.g. `deliverToParent(text, opts): "delivered" | "no-live-session"`, in `sleep-guard.ts` beside `deliverResult`: it reads the live slot, and sends through the live instance's API only. If the slot is empty, it returns `"no-live-session"` and records the drop in the debug log (the child's log and session file still hold the output).
3. Every delivery site goes through it: `deliverResult` (`sleep-guard.ts:468`), the four stall wake-ups (`index.ts:1068-1099`), the wait timer (`index.ts:2143`), and `worktree.ts:591`'s cleanup steer. Delete the direct `pi.sendUserMessage` calls at those sites.
4. A test hook that can install a *foreign-owned* live session — today `_testSetLiveSessionCtx` stamps the importing evaluation (`index.ts:734`), so no row can reproduce the post-reload state. Add e.g. `_testSetLiveSessionCtxFor(owner, ctx, api)`.
5. `worktree.ts:591` keeps its try/catch until it routes through the funnel; after step 3 it needs neither the catch nor its own guard.

## Rows

- Post-reload delivery: install a foreign-owned live slot (new hook), then call `deliverResult` from the stale instance; the text arrives through the foreign API exactly once and nothing throws. **Red today** (throws the stale-ctx error; delivered zero times).
- Stale instance with no live slot at all: returns `"no-live-session"`, sends nothing, throws nothing (the existing row at `tests/subagent-session-lifetime.test.ts:303` covers the shutdown case — it must keep passing).
- Stall wake-up and wait timer, same two states: delivered through the foreign API once, or skipped with no throw. Red today for the foreign-slot arm.
- `worktree.ts` cleanup steer through the funnel: no throw on a dead API.

## Prohibitions

- No try/catch around a stale-API call as the fix: the guard is the funnel's job, and a caught stale throw leaves the delivery silently lost.
- Do not change the recovery scan's adoption rules (`recovery.ts`), the child's meta shape, or the delivery text.
- Do not add a retry: a drop is a recorded answer, not a failure to retry.

## Tests

`bun test tests/subagent-session-lifetime.test.ts tests/subagent-recovery-ownership.test.ts tests/abnormal-stop*.test.ts` (the delivery row files), then `bin/test` on the landing tip.
