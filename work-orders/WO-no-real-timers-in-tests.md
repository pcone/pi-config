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
- **Stage 2, background-jobs slice, waits on TL15** (`docs/reviews/tooling.md`). Its proposed exit-file publication changes `WO-jobs-extension.md` § 3.
- **Wait-wake slice (#105).** `tests/subagent-wait-wake-e2e.test.ts` `runChain` ends its watch on the subject's `SUBJECT-WOKE` turn or the outer pi's exit, through an `EventBox`, in place of a 30 s wall deadline polled every 250 ms. The row budget bounds a chain that never wakes, and an `afterEach` reaper kills its process group and removes its files. Teardown removes only the metas whose `cwd` lies in the chain's own tree; the registry writer (`metaPath`, `extensions/subagent-async/index.ts`) ignores `PI_SUBAGENT_META_DIR`, so the chain cannot have a registry of its own. Row 3's `wait(30)` and 6 s tail stay: they pin a timer-backed wait and carry to the remaining stages.
- **Remaining stages:** one per file cluster.
- **Heavy-slot files:** `heavy-slots.test.ts` and `heavy_slot.py` are converted only after #96, heavy yield and #97 land, so no landing in flight is touched.
