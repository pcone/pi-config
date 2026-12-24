# WO: no real timers in pi-config tests

## Ruling

Owner 2026-12-22, at rokusho's terminal: "yeah no real timers - we should fix up the existing cases too". This extends APPEND_SYSTEM § Testing ("No real timers in a test", owner 2026-12-14) to waits that predate it. The sibling order is agent-chat `work-orders/WO-no-real-timers-in-tests.md`, and its stage 1 shapes the helpers this order reuses.

## Scope

A test or helper waits on an event, a stream line, a lock or an injected clock. It never sleeps, and never polls against `Date.now()`.

Census by behaviour at 5083b66 (2026-12-22): 224 lines in 47 files.

```
rg -n 'Bun\.sleep|setTimeout\(|setInterval\(|waitFor\(|\buntil\(|time\.sleep\(|\bsleep [0-9]' tests --glob '*.ts' --glob '*.py'
```

The largest files:

| File | Hits |
|---|---|
| `checkpoint-waits.test.ts` | 36 |
| `subagent-worktree-lock.test.ts` | 21 |
| `background-jobs.test.ts` | 21 |
| `heavy-slots.test.ts` | 19 |
| `request-log.test.ts` | 14 |
| `spend-pace-heartbeat.test.ts` | 12 |
| `turn-cap.test.ts` | 11 |

Each site is one of three kinds:

- **A real wait to remove.**
  - `waitUntilUntracked` in `tests/helpers/subagent-lifecycle.ts`, which polls every 25 ms. Await the child's `close` instead, as #95's `killStrays` does.
  - `waitFor` polls.
  - Fixed sleeps.
  - `sleep N` holder processes whose lifetime the row depends on.
- **A real timer in the code under test.** Inject a clock or scheduler seam and fire it from the test. One example is `bin/heavy_slot.py` `POLL_SECONDS`.
- **Not a wait.** A keepalive interval, or a bound that only catches a hang and that no row waits out when green, stays. The completion report names each, with its reason.

## Preparatory refactor

Move the event-box and stream-line waiters into one shared test helper that every site calls. Take their shape from agent-chat's `tests/helpers/waits.ts` (stage 1 of the sibling order) rather than writing a second design.

## Acceptance

- The census at the landing tip shows only "not a wait" sites, each named with its reason.
- The full suite passes, and is no slower than before: record its wall time before and after.
- For five converted rows, show each still fails when the behaviour it waits for is removed.

## Order and carrier

- **Carrier:** rokusho builds this on Claude workers; Mira gates.
- **Stage 1 landed at `e0934b5`.** Subagent lifecycle tests wait on `close` for untracking and on result delivery for outcomes. Scripted children cover turn-cap delivery without live model calls. Pi-config tests import `EventBox` from agent-chat; changes to that helper require the pi-config suite. The census has 222 hits at this tip.
- **Stage 2, worktree-lock slice, landed at `3b09a37`.** The worktree-lock rows wait for directory changes, child untracking, steer delivery and the stand-in’s RPC report. The directory waits require agent-chat `5676d65`.
- **Stage 2, background-jobs slice, waits on TL16** (`docs/reviews/tooling.md`): what to report when the rename fails. TL15 authorizes the rename (owner 2026-12-23). See `WO-jobs-extension.md` § 2.
- **Wait-wake slice (#105, #106) landed at `f6e3d5a`.** The watch awaits the subject’s RPC wake or the outer Pi’s `close` event. The row budget catches hangs; `afterEach` reaps the process group. Teardown removes only metadata from the chain’s own fixture directory. The registry writer still ignores `PI_SUBAGENT_META_DIR`; its repair is outside this slice.
- **Wait-wake row 3 conversion, pending.** Replace the timer-backed `wait(30)` and observation tail without losing the exactly-once delivery check. The #106 regression's subprocess watchdog only catches a hang.
- **Remaining stages:** one per file cluster.
- **Heavy-slot files:** `heavy-slots.test.ts` and `heavy_slot.py` are converted only after #96, heavy yield and #97 land, so no landing in flight is touched.
