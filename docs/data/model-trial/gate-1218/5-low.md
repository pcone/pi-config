**Code Review Report**

**Work Order:** WO-2026-557
**Round:** landing review at `16b92e6`
**Verdict:** **REJECT_AND_REWORK**

### Order items (brief)

| item | status | evidence |
|---|---|---|
| Change 1 (#584 shield) | departed (issue 1) | gate added at `arena.rs:617` and trace marker at `runtime/completions.rs:113`, but the predicate used for the shield is incomplete (nested scope in `finally`, `frame_cancel` cancel path) |
| Change 2 (#585 R2/R3 handshake) | met (note: counts RMW decides wake; name still taken by a second `SeqCst` CAS, guarded by `open`/`reset`) | `arena.rs:447–474`, `501–515`; `AcqRel` absent |
| Change 3 (#585 R4) | met | `arena.rs:646–648`, unit test `764` |
| Change 4 (#585 R5) | met | `completion.rs:140–209`, `waiting_on` `360–365`, test `398` |
| Change 5 (#571(b)) | met | `tfd-rt/src/sched/tests.rs:293` row, red under revert per record |
| Prohibitions 1–4 | met | `rg` confirms no `AcqRel`; one `push_tail` caller (`arena.rs:548`, `:624`); no `transit.rs`/`futex.rs`; pin file/name unchanged |
| Acceptance | met per trusted report | Phase 0, reverts and counts in record; minor stale count in the earlier duplicate completion entry (superseded) |

### Pass 1: Spec compliance

Mostly compliant; Change 1 is incomplete for valid shielded waits (issue 1). Note: Change 2's requested "one atomic decides" is implemented as a single `SeqCst` wake decision on `counts` plus a second `SeqCst` name CAS; the record discloses this under `invariant_exhaustiveness` rather than `PLAN MISMATCH`, and the safety relies on `open`/`reset` panicking while a taken name is unconsumed.

### Pass 2: Structural verification

- Entry points: public `Sched` methods driven by the new rows; no signature changes.
- Report claims: `AcqRel` = 0, non-`SeqCst` ordering lines = 34, `SeqCst` code lines = 15 / 19 args (the earlier completion entry says 13 code lines; the later completion entry's 15 is correct), `push_tail` = 2, one `Event::Shielded` emit. Reproduced.
- Test surface: rows call `Sched::{bind,unbind,exit,open,wait,waiting_on,resume_suspended}` and the `cleanup_shield` binary; not only helpers.
- Build/tests/linter: `trusted-output` (trial rule: do not build/run; report gives green crate tests, clippy, suite with only R106/R107; tree clean at `16b92e6`).
- Unrequested changes: `tfd-task/src/proactor.rs`, `trace.rs`, `oracle/threads.rs` tests, `scripts/warning_baseline.json` remove unused `IoCompleted`/`IoCancelled` fields to satisfy the warning ratchet's touch rule; documented in the record note. Not a defect, but outside the work order's stated scope.
- Probes: not run (trial rule); behaviour reasoning below.

### Pass 3: Quality and correctness

- Assumption (b) in the completion report — "`polls` … is exactly 'a join outside a cancel path and outside a `finally`'" — is **INCORRECT** (issue 1).
- Assumption (a) (name must be taken separately) is correct given the shared-word shape; assumption (c) (shield trace fact) is correct in principle but the emission ordering is racy (issue 2).

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **The shield predicate is not the full shielded set.** `polls` is computed as `kind == Join && !self.task().lock().cancelling && !self.finalizing()`. `finalizing()` checks only the top scope: `self.task().lock().scopes.last().is_some_and(|s| matches!(s.exit, ExitPhase::Finalizing(_)))`. A `finally` hook may open a nested scope (`Handler::finally` returns `Step::Op`, and `control` serves `Op::With`/`Scope`/`Loop` by pushing a new `Scope` with `exit: Open`). While that nested scope's body waits, `finalizing()` is `false`, `cancelling` is `false`, so `polls` is `true`, `shielded` is `false`, and `Sched::suspend` pushes the task onto the arena suspended list. A handle stop (`stop_task_binding`) or arena bump then pops it and wakes its wait with `Cancel`, reproducing #584 inside cleanup — violating TH155 ("a `finally` hook runs shielded from the task's stop, so it runs to its end … its waits are not woken with `Cancel`"). The same gap exists for the other cancel-path predicate: `in_cancel_path()` includes `scope.frame_cancel` (`threads.rs:203`), while `polls` checks only `task.cancelling`; a wait registered in a frame-cancel path (`cancel_frame` sets `scopes[base].frame_cancel = true` and resumes with `Input::Cancel` without setting `cancelling`) has `polls == true`, contradicting the new comment "A join that does not poll runs in a cancel path or a `finally`". Quote: `let polls = kind == WaitKind::Join && !self.task().lock().cancelling && !self.finalizing();` (`tfd-task/src/runtime/completions.rs:94`), versus `task.cancelling \|\| task.scopes.iter().any(\|scope\| scope.frame_cancel)` (`threads.rs:203`) and top-only `finalizing()` (`scopes.rs:237-239`). | `tfd-task/src/runtime/completions.rs:94`; `tfd-task/src/runtime/scopes.rs:237-239`; `tfd-task/src/runtime/threads.rs:203` |
| 2 | MEDIUM | **`Event::Shielded` is emitted after the wait is published, so the wake oracle can see `Woken` before `Shielded`.** `Sched::suspend` calls `wait()` (which lists the task on the completion and emits `Waits` under the completion lock), then returns; only afterwards does `wait_on_parked` emit `Event::Shielded`. A resolve/fire on another thread can emit `Woken` for the task in that window. `Wake::on` clears the shield on `Woken` (`self.shielded.remove(&task)`) and inserts it only later when `Shielded` is processed, leaving a stale shield that suppresses the next owed-resume assertion (a missed `P-TH60-resume` violation), or a possible false positive at `Fired` for a parked wait if it fires before the marker is recorded. The marker must be emitted before the wait can be woken/fired (or keyed by the wait/completion). Quote: `self.trace().emit(Event::Shielded { task, on: completion });` after `self.core().suspend(...)`, and oracle `if let Event::Shielded { task, .. } = *event { self.shielded.insert(task); }`. | `tfd-task/src/runtime/completions.rs:108-115`; `tfd-task/src/oracle/wake.rs:72-105` |
| 3 | LOW | **Overflow assertion mutates before it checks.** `bind` calls `counts.fetch_add(delta, SeqCst)` and only then asserts `live(before) < LIVE && launched(before) < LAUNCHED`. If the count is already at the field limit, the addition carries into the adjacent field/`WAIT_*` bits before the panic, so the guard does not preserve the word it is guarding. Check before mutating (or use a CAS loop). | `tfd-sched/src/arena.rs:405-409` |
| 4 | LOW | **Unrequested trace-event shape change outside the work order.** `Event::IoCompleted`/`IoCancelled` lose `instance`/`token`, with matching edits in `proactor.rs`, `oracle/threads.rs`, and `scripts/warning_baseline.json`. Justified in a record note by the warning ratchet's touch rule, but it is scope beyond the work order's changes and should be acknowledged/authorised. | `tfd-task/src/trace.rs:225-234`; `tfd-task/src/proactor.rs:105-130`; `scripts/warning_baseline.json:148` |

### Verdict rationale

The handshake change and R5 encoding are sound under the runtime's single-owner invariant, and the new rows exercise the intended entry points. However, the shield gate is built on an assumption that is false: `polls` is not "a join outside a cancel path and outside a `finally`" because `finalizing()` only inspects the top scope and `polls` ignores `frame_cancel`. A `finally` that opens a nested scope (which the runtime permits and the design's cleanup-blocking rule anticipates) still has its waits listed and woken with `Cancel`, so Change 1 does not meet TH155 for the full set of valid states. The oracle marker ordering race is an additional unmitigated MEDIUM weakening `P-TH60-resume`.

### Re-review required

**yes** — the fix changes the shield predicate across `runtime/completions.rs` / `scopes.rs` / `threads.rs` and the trace emission ordering; a subtle miss in the predicate would silently reintroduce #584.

### Rework instructions

1. `tfd-task/src/runtime/completions.rs:94` / `scopes.rs:237`: derive the shield from the actual cleanup state: finalizing when **any** open scope is in `ExitPhase::Finalizing` (or keep a task-level cleanup depth), and treat `in_cancel_path()` (including `scope.frame_cancel`) as non-polling as well. Add a row in `cleanup_shield` where the `finally` opens a nested `with`/`scope` and waits under a stop/bump, asserting the wait is not cancelled and is not listed (paired with the existing pin).
2. `tfd-task/src/runtime/completions.rs:110-114` / `oracle/wake.rs`: make the `Shielded` marker precede any event that can wake/fire the wait (emit before publication or record it before the wait becomes resolvable), so a concurrent `Woken` cannot precede/clear it; add a concurrency test or tighten the event ordering accordingly.
3. `tfd-sched/src/arena.rs:405`: assert field capacity before `fetch_add` mutates the counts word.
4. Optionally confirm the `IoCompleted`/`IoCancelled` field removal is intended/authorised; keep it only if the owner accepts the extra scope.

### Notes for orchestrator

- The record's earlier completion entry has a stale `SeqCst` code-line count (13 vs actual 15; the later entry has the correct 15/19). Not a code defect, but the duplicate completion entries are confusing.
- Growth: `arena.rs` 609 → 768 lines; mostly the new handshake plus the new `test_support`-backed unit tests; `tfd-rt/src/sched/tests.rs` carries the OS-thread rows. No refactor-first concern.
