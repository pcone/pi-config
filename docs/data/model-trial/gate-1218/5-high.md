**Code Review Report**

**Work Order:** WO-2026-557
**Round:** n/a (landed merge review, HEAD `16b92e619`)
**Implementer:** branch commits `bbba1992e..e52b1db88` (record: `subagent-0332c411-b880-4349-89ae-c4b0306991cd`)
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 | met | Shield gate added at `tfd-sched/src/arena.rs:617,620`; trace marker at `tfd-task/src/runtime/completions.rs:112-114`; pin un-ignored and control retained. Residual shielded-region gap in Issue 1. |
| Change 2 | met | Counts word carries wait bits (`arena.rs:65-70`), `unbind` uses one `SeqCst` CAS loop (`:447-458`), handshake sites are `SeqCst`; `AcqRel` count is 0. |
| Change 3 | met | `resume_suspended` panics on no binding (`arena.rs:646-649`); R4 row cited in record. |
| Change 4 | met | `WaitNode` now stores one `on` word (`completion.rs:140-148,193-210`); `kind` field/store removed; `waiting_on` reads the pair atomically (`:363-367`). |
| Change 5 | met | `Event::Bound` emitted before binding stores (`arena.rs:411-425`); row in `tfd-rt` cited. |
| Prohibition 1 | met | `AcqRel` absent; handshake code lines are `SeqCst`; remaining orderings itemised in record. |
| Prohibition 2 | met | One registration call: `push_tail` definition `arena.rs:548`, sole caller `:624`. |
| Prohibition 3 | met | No `pub` additions in `tfd-sched` (`lib.rs`; no `pub` diff in arena/completion); pin file/name unchanged. |
| Prohibition 4 | met | No diff in `tfd-sched/src/transit.rs` or `tfd-rt/src/sched/futex.rs`. |
| Acceptance 1 | met | Record lists per-row reverts and green pin/rows; not re-run per trial adaptation. |
| Acceptance 2 | met (caveated) | Full suite output is at `aa0a35c16`; tip code equals code at `88f6ed4b4`, where `cargo test -p tfd-task` was green in 36 binaries. No full-suite rerun after the cleanup commit. |
| Acceptance 3 | met | Re-derived: `AcqRel` 0; `SeqCst` 21 lines = 15 code/19 arguments; ordering lines 34; `push_tail(` 2; one `Event::Shielded` emit site. |
| Acceptance 4 | met | Phase 0 outputs present in record; not re-run. |

### Pass 1: Spec compliance
- Spec items: FAIL — the shield is not applied to waits inside a cleanup that opens a nested scope (Issue 1).
- Files to modify: PASS — no explicit file list in work order; all touched files are in scope, with the documented cleanup note.
- Files NOT modified: PASS — `transit.rs`, `futex.rs`, and pin names untouched.
- Integration contract: PASS — no public API additions; `Suspended::Waits` documentation updated.
- Invariants:
  - TH155 shield: **VIOLATED** for nested-scope cleanup (Issue 1); holds for direct finally waits.
  - R2/R3 handshake: HOLDS.
  - R4 twin panic: HOLDS.
  - R5 single-word publication: HOLDS.
  - #571(b) `Event::Bound` move: HOLDS.
- Out of scope: PASS — `IoCompleted`/`IoCancelled` field cleanup and warning baseline reduction are unrequested but documented as warning-gate cleanup, behaviour-preserving (render unchanged).

### Pass 2: Structural verification
- Entry point correctness: PASS — public `Sched` ops, runtime `wait_on_parked`, and trace event sites are wired as described.
- Report claims: REPRODUCED — `AcqRel` 0; `SeqCst` 21 lines (15 code/19 args); ordering 34; `push_tail` 2; `Event::Shielded` emit site 1. One load-bearing assumption is DIFFERS: "`polls` is exactly join outside a cancel path or a finally" is false for a finally that pushes a nested scope (Issue 1).
- Input validation: PASS — `until_of`/`wait_bit` exhaustive; `open`/`reset`/name-take assertions name the failure.
- Test surface: PASS — tests drive public `Sched`/runtime entry points; only test-helper issue is the vacuous `listed > shielded` assertion (Issue 3).
- Recovery logic: PASS — R2 stalled-unbind corollary closes the stale-name path; retract/name-take assertions do not swallow errors.
- Build verification: trusted-output — trial adaptation forbids running builds/tests; audited record output (`aa0a35c16` full suite, `88f6ed4b4` `cargo test -p tfd-task` and gates). Tip code matches `88f6ed4b4`; subsequent commits are record/docs-only.
- Build: PASS (audited output).
- Tests: PASS (audited output; only expected R106/R107 host failures; cleanup commit tfd-task suite green).
- Linter: PASS (audited clippy/gates; warning baseline lowered).
- Unrequested changes: LIST — `tfd-task/src/trace.rs`, `proactor.rs`, `oracle/threads.rs`, `scripts/warning_baseline.json`: dead-field removal + baseline drop, justified by the warning ratchet and documented in the record note; no behavioural change.
- Build config integrity: PASS — only `scripts/warning_baseline.json` entry removed (`tfd-task/src/trace.rs`: 2 sites gone).
- Probes: not run (trial adaptation forbids execution). Static counterexamples for Issues 1–2 are given below; neither has a covering row (**MISSING ROW**).

### Pass 3: Quality and correctness
- Error handling: PASS — panic messages are informative (`open`/`reset` split asserts; `unbind` name-take assert; `resume_suspended` names task); no bare unwrap or silent fallback.
- Assumptions:
  - (a) exit name is a second word consumed with a CAS — CORRECT.
  - (b) `polls` is exactly "join outside a cancel path and outside a finally" — **INCORRECT** (nested scope in a finally; Issue 1).
  - (c) oracle reads the shield as a trace fact — CORRECT, but emission order can make the shield stale (Issue 2).
- Code style: PASS — naming/docs/comments align with surrounding code and updated docs.
- Architectural simplification: CONCERNS — see Issue 1: TH155 specifies a per-task cleanup depth; the landing relies on top-scope `finalizing()`, which does not survive a nested scope push.
- Connascence: CONCERNS (minor) — the shield predicate is duplicated as `kind == Join && !polls` in `runtime/completions.rs:98` and `arena.rs:617`; both must stay in sync so the trace marker matches the actual listing decision.
- Growth: NONE — no large function or closed-area growth.
- Parallel mechanisms: NONE — no second suspended-list path.
- Decision placement: PASS — `polls` is decided in the runtime and passed into `Sched::suspend`.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **Shielded waits are still interruptible when cleanup opens a nested scope.** `finalizing()` checks only `scopes.last()`: `"Whether the top scope's finally is running"` (`scopes.rs:236-239`). `open_scope` pushes a new scope with `exit: ExitPhase::Open` (`scopes.rs:77-83`). Therefore a `with` (or any nested scope) inside a `finally` makes `polls = kind == Join && !cancelling && !finalizing()` (`completions.rs:94`) true; `Sched::suspend` then computes `let shielded = kind == WaitKind::Join && !polls;` (`arena.rs:617`) as false and lists the wait on the arena's suspended list (`:622-625`). A bump or handle stop during that wait pops and interrupts it with `Cancel`, violating TH155: `"while a cancelled clause or a handler's finally runs ... a wait inside it is not woken with Cancel for that stop"` (`docs/design/concurrency-and-suspension.md:459-461`) and `"A per-task cleanup depth, read only on a poll's slow path, carries it"` (`docs/reviews/concurrency.md:4782`). The same top-scope test also makes `drive`'s op-boundary poll cancel the task inside such a nested cleanup (`threads.rs:261-266`). No row covers a nested-scope finally wait. | `tfd-task/src/runtime/scopes.rs:237-239`; `tfd-task/src/runtime/completions.rs:94`; `tfd-sched/src/arena.rs:617` |
| 2 | MEDIUM | **`Event::Shielded` is emitted after the wait is already visible as resolved, so the wake oracle can retain a stale shield.** The runtime emits `Event::Shielded` only after `self.core().suspend(...)` returns `Suspended::Waits` (`completions.rs:110-114`). Inside `suspend`, `self.wait(...)` emits `Event::Waits` and calls `self.unlock(id, state)` (`completion.rs:303-304`), then `suspend` only releases the list lock at `arena.rs:629`. On the simulator, `SimWord::store` places `atomic_point()` *before* the store (`tfd-task/src/platform.rs:34-37`), so another virtual thread can lock the now-unlocked completion and emit `Event::Woken` before `unlock_list` and before `Event::Shielded`. `oracle/wake.rs:99-105` inserts on `Shielded` and removes on `Woken`; a `Woken` that arrives first is overwritten by the later `Shielded`, leaving the task permanently in `self.shielded`. The next unshielded wait of that task under a bumped arena then has its `Fired(value)` exempted from P-TH60-resume (`oracle/wake.rs:76-79`), masking a real lost-suspension regression. The rule says the shield is ended by its `Woken` or `Fired` (`docs/internals/tfd-task.md:290`), which this ordering violates. No row exercises Woken-before-Shielded. | `tfd-task/src/runtime/completions.rs:110-114`; `tfd-sched/src/arena.rs:619-629`; `tfd-task/src/oracle/wake.rs:99-105` |
| 3 | LOW | **The marker-negative test's `listed` count includes shielded lines.** `listed` filters `line.contains(" waits ")`, which also matches `"TaskId(...) waits shielded on ..."`, while `shielded` filters `"waits shielded"` (`cleanup_shield.rs:150-151`). Thus `assert!(listed > shielded.len(), "every listed wait carries the shield marker")` (`:159-162`) is vacuous whenever the `shielded.len() == 1` assertion passes. It cannot detect the stated failure mode; only the equality assertion does. The record even reports `(listed, shielded) = (4, 1)` for 3 actual `Waits` lines. | `tfd-task/tests/cleanup_shield.rs:150-161` |

### Verdict rationale
The handshake rewrite, R3 ordering, R4 panic, R5 single-word encoding, and #571(b) event move check out. However, the shield gate rests on the false claim that `polls` exactly identifies cleanup: because `finalizing()` inspects only the top scope, a `finally` that opens a nested scope still has its waits listed and interrupted — a retained path in exactly the #584/TH155 bug class. The trace/oracle shield ordering is also unsound for a reachable interleaving. Issue 1 is HIGH and unmitigated; Issue 2 is MEDIUM and unmitigated.

### Re-review required
yes — the cleanup-depth fix and oracle ordering change involve interacting invariants and cross-file logic.

### Rework instructions (REJECT_AND_REWORK only)
1. **Fix the cleanup shield predicate (Issue 1).** Implement TH155's per-task cleanup depth (increment while a `cancelled` clause or `finally` hook runs, including any nested scope it opens; use it for both the wait shield in `runtime/completions.rs`/`arena.rs` and `drive`'s `Boundary::Finalizing` decision in `runtime/threads.rs:261-266`) instead of top-scope-only `finalizing()` (`scopes.rs:237-239`). Add a row: a `finally` opens a nested `with`/scope and waits inside it while the outer arena bumps / the handle is stopped; expected resume with value, not `Cancel`; show it red under top-scope `finalizing()`. If you believe nested scopes inside a finally are outside TH155, stop and record an owner ruling rather than keeping the current guard.
2. **Fix the oracle shield ordering (Issue 2).** Either emit/record the shield before the wait can be observed resolved (e.g., from the suspend listing path before releasing the completion lock) or make `Wake` associate shields with the wait identity/state and ignore a `Shielded` arriving after that wait's `Woken` (and clear a shield if the wait never lists). Add a row/trace unit for `Woken` before `Shielded` and prove a subsequent unshielded `Fired(value)` still panics `P-TH60-resume`.
3. **Fix the marker-negative assertion (Issue 3).** Count actual unshielded waits (`line.contains(" waits ") && !line.contains("waits shielded")`) so `listed` excludes the shield-marker lines, and assert the expected unshielded count explicitly.
4. After the fixes, rerun the required Rust tests, `cleanup_shield`, and the language suite; the current full-suite evidence predates the `88f6ed4b4` cleanup commit.

### Notes for orchestrator
- Record hygiene: duplicate departure ids `D1` (lines 314 and 324) and `D2` (373 and 381); work-order metadata says `invariant_exhaustiveness: explicit` while the completion report says `implicit` and lists three unstated invariants, one of which (b) is the false premise in Issue 1.
- The full language suite was last run at `aa0a35c16`; the final code cleanup `88f6ed4b4` was covered by `cargo test -p tfd-task` and gates. Tip code matches `88f6ed4b4`, but the next landing should rerun the full suite after this rework.
- The dead-field cleanup is coherent and documented; keep the note pointing at the warning-ratchet reason.
