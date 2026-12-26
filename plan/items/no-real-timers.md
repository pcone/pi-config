---
title: Replace timer-backed waits in pi-config tests
purpose:
  refactor: timer-backed test waits
features: [pi-config:no-real-timers]
stages: [lifecycle, worktree-locks, wait-wake, wait-wake-row3, background-jobs, heavy-slots, clusters]
needs:
  - stage: background-jobs
    question: 'pi-config:docs/reviews/tooling.md#TL15'
  - stage: background-jobs
    question: 'pi-config:docs/reviews/tooling.md#TL16'
  - stage: heavy-slots
    item: 'pi-config:heavy-live-slot'
---
Order: `work-orders/WO-no-real-timers-in-tests.md`. Sibling item: `agent-chat:no-real-timers`, whose order is agent-chat `work-orders/WO-no-real-timers-in-tests.md`.

Landed before `Item:` trailers: `lifecycle`, `worktree-locks` and `wait-wake`, listed in `plan/landed-before-trailers.md`.

`wait-wake-row3` replaces the timer-backed `wait(30)` and observation tail and keeps the exactly-once delivery check.

`background-jobs` waits on TL16, what to report when the exit-file rename fails. TL15, which authorizes the rename, is answered.

`heavy-slots` waits on #97, recorded as the need `pi-config:heavy-live-slot`.
