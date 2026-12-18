**Code Review Report**

**Work Order:** WO-2026-567  
**Implementer:** delta (working tree at `c19e24b`)  
**Verdict:** REJECT_AND_REWORK

### Order items (brief)

| item | status | evidence |
|---|---|---|
| Change 1 | met | `state: UnsafeCell<State>` + `futex::Lock`, malloc-backed lists, `Drop` clears both. |
| Change 2 | departed | `submit_read` issues `EV_ADD` only for the first waiter and outside the lock: `kqueue.rs:411-414`. |
| Change 3 | met | `withdraw` unlinks under lock; empty list goes to `EV_DELETE`; ENOENT tolerated at `kqueue.rs:420-428`. |
| Change 4 | met (with finding 2) | Fire moves group to `pending`; missing-entry arm silently returns instead of failing. |
| Change 5 | met | `pack`/`unpack`/`GENERATION_BITS`/udata token removed; `rg` shows only field and null initialisers. |
| Change 6 | met | All requested rows present (plus extras), all call `Kqueue` entry points. |
| Prohibitions 1–5 | met | `rg` checks pass; `wake` body unchanged; no futex/`records.rs` changes; no non-macOS cfg added. |
| Acceptance | unverified | Per trial adaptation I did not build or run tests; no completion report is present in the checkout. |

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **`submit_read` departs from Change 2: EV_ADD is per-first-waiter and outside the lock.** The order requires "under the lock, push `token` on `fd`'s list and `EV_ADD | EV_ONESHOT`" (`work-orders/WO-2026-567-kqueue-fan-out.md:68-69`). The landing does: `if self.with_state(\|state\| state.add(fd, token)) { self.change(&read(fd, EV_ADD | EV_ONESHOT)); }` (`tfd-rt/src/sched/kqueue.rs:411-414`), where `add` returns `false` when `fd` already has a group (`kqueue.rs:220-226`). If waiter A remains listed, its descriptor is closed (kernel drops the knote) and the number is reused, waiter B joins the list and no `EV_ADD` is issued, so B waits forever. Keeping the kernel change outside the lock also leaves table and kernel non-atomic across threads (`&Kqueue` is `Sync`): a concurrent withdraw's `EV_DELETE` can remove a fresh `EV_ADD` (or fail with ENOENT and panic before the add lands). | `tfd-rt/src/sched/kqueue.rs:220-226`, `tfd-rt/src/sched/kqueue.rs:409-415` |
| 2 | HIGH | **Silent pass-over for a fire with no waiter entry is an undocumented fallback citing ruling TH159 that does not hold it.** `fn fire` ends `let Some(mut at) = self.detach(fd) else { return; };` (`kqueue.rs:248-251`) with the comment "That is the withdraw racing a fire that the standing registration tolerates as `ENOENT` (TH159), and the fire is passed over as one nobody waits on" (`kqueue.rs:243-247`). TH159's text says only "a fire completes each one once, and the last `withdraw` deletes the kevent" (`docs/reviews/concurrency.md:4971`); it says nothing about a fire arriving for a descriptor with no waiter entry, nor about ENOENT/pass-over. Neither the work order nor design docs define this state (WO Change 4 covers only a fire moving an existing fd's list). The added row `a_withdraw_between_the_write_and_the_read_passes_the_fire_over` bakes the no-panic arm in (`tfd-rt/src/sched/tests.rs:742-759`). Per the fallback rule and the ruling-citation rule this must not silently drop the event without an owner ruling; the current state needs a ruling (drop vs panic) and a corrected cite/tests. | `tfd-rt/src/sched/kqueue.rs:243-251`, `tfd-rt/src/sched/tests.rs:742-759` |

### Verdict rationale

Two HIGH findings: a direct departure from Change 2 with a real missed-wake case on a closed/reused descriptor plus a non-atomic table/kernel update, and a silent fallback for an undefined kernel state attributed to TH159, which does not rule on it. Both are unmitigated and require rework, not approval on notes.

### Re-review required

yes — both fixes change logic and one needs a ruling on the undefined fire state; rows must change alongside the code.

### Rework instructions

1. `tfd-rt/src/sched/kqueue.rs:220-226,409-415`: make every `submit_read` push its token and issue `EV_ADD | EV_ONESHOT` in one locked section, as WO Change 2 states. `State::add` need not return a first-waiter boolean. Add a row for the second waiter/closed-reused-descriptor arming case (or a direct add-count row).
2. `tfd-rt/src/sched/kqueue.rs:243-251` and `tfd-rt/src/sched/tests.rs:742-759`: do not silently `return` on a fire for a descriptor with no waiter entry, and remove the TH159 citation of ENOENT/pass-over. Either fail hard naming `fd` (and make the withdraw-race row reflect that question) or obtain an owner ruling / work-order amendment defining the state before keeping a drop.

### Notes for orchestrator

- Later descendant commits present in this repository (`0874750ac`, `0dc53ba14`, carrying FS20/FS21) independently confirm both defects and their expected fixes; they are not part of `c19e24b`.
- Build/tests/lint/probes were not run, per the trial adaptation; the macOS-only rows and cross-target check are therefore unverified here.
