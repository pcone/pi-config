**Code Review Report**

**Work Order:** WO-2026-589 — the shield is decided once, at the bind
**Landing:** `d1b79663e` (merge of `ee15e4f36` and `30bf367b2`; tree clean at HEAD)
**Verdict:** APPROVED_WITH_NOTES

### Order items (brief)

| item | status | evidence |
|---|---|---|
| Change 1 | met | `Suspended` now has `Shielded` and `Waits`, both unit variants, docs at `tfd-sched/src/arena.rs:213-218`. |
| Change 2 | met | `arena.rs:658-666`: one `shielded` local; `Waited::Listed if shielded => Suspended::Shielded`; other listed arm pushes and returns `Waits`. |
| Change 3 | met | `completions.rs:106-114`: no recomputed predicate; `Suspended::Shielded` emits `Event::Shielded`, both arms return `Waited::Listed`. |
| Change 4 | met | `tfd-rt/src/sched/tests.rs:416` still asserts `Waits`; `:460-481` asserts `Shielded` and `Waits`; all `Suspended::` sites updated (4/4/5 across `tfd-sched`/`tfd-task`/`tfd-rt`). |
| Change 5 | met (minor doc nits below) | `docs/internals/tfd-task.md:308-314,219,321`; `docs/investigations/structure-trend.md:952-956,963-966`; `61a827f66` exists and is WO-2026-587/TH166. |
| Prohibitions | met | No behavior change in the two arms; no payload on `Waits`/`Shielded`; no added `#[allow]`/`#[expect]` or `_` arm. |
| Acceptance | met as far as verifiable without running | One predicate by grep (`arena.rs:658`); sole emission at `completions.rs:111`; rows present with mutation evidence in record. Test/gate outputs not re-run per trial rules. |

### Pass 1–3 summary

- **Spec / scope:** PASS. Only the five ordered files plus the record are touched; `polls` computation (`completions.rs:94`) and oracles are untouched.
- **Behavior equivalence:** PASS. Old path returned `Waits` + emitted `Shielded` iff `kind == Join && !polls`; new path returns `Shielded` exactly when that guard holds and emits from it, so listing and trace events match. Stale branch is disjoint because `shielded` implies `!polls`. Only production match on `Suspended` names all four variants.
- **Claims verified:** `kind == WaitKind::Join && !polls` → 1 hit (`arena.rs:658`); `Event::Shielded {` emission → 1 at `completions.rs:111`; `Suspended::` sites → 4/4/5; baseline JSON sums are 853 wildcard / 740 warning, matching the completion report. Test run (375 passed) and gate runs are recorded but not independently re-run.
- **Test surface:** PASS. New row calls public `Sched::suspend`/`resume_suspended` through the real `Records`/`Os` harness.
- **Quality:** Implementation is small and correctly factored. Only documentation-precision issues remain.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Doc still says the shield answer comes "from the bind's answer", although the decider is `Sched::suspend` (as the same doc says at `:311-312`) and `bind` is a different operation. The trace-table row also attributes `Shielded` to `Completions`/the completion protocol, whereas the sole emitter is `Ctx::wait_on_parked`. Snippet: `` `Shielded` from the bind's answer `` | `docs/internals/tfd-task.md:321` |
| 2 | LOW | The landed record's review-code round states: `"the bind" as a name for Sched::suspend is gone from code and tests`, but the phrase survives in the newly added doc row above. Snippet: `"the bind" as a name for `Sched::suspend` is gone from code and tests` | `work-orders/records/WO-2026-589.md:259` |

### Verdict rationale

The implementation meets the rule: one producer of the shield class (`Sched::suspend:658`) and the sole reader/emitter (`wait_on_parked`) takes its answer; behavior is preserved and all ordered code/doc changes landed. The only findings are two LOW documentation-accuracy nits (`docs/internals/tfd-task.md:321`, and the matching overstatement in the landed record), neither affecting code, tests, or an acceptance row.

**Re-review required:** no.
