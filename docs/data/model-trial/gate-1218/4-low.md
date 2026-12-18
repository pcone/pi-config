**Code Review Report**

**Work Order:** WO-2026-548 (R3c)
**Round:** post-merge review at `a465554`
**Implementer:** R3c branch (subagent-ece463c6 rework)
**Verdict:** **REJECT_AND_REWORK**

### Order items (brief)

| item | status | evidence |
|---|---|---|
| Change R3c — resolving position requires the instance row | met | `instantiation.rs:320, 539, 586-629`; both `resolve_instance` returns route through `take_resolved_instance`; handler-op-body exception at `:609-613`. |
| Change R3c — every other mention keeps its row; q01, r05, u02 flip | **departed** | q01/r05 flip; `u02` remains `\| nyi` and the owner question is open — D6/W548-Q1. |
| Prohibition — no fourth `InstantiationContext` component | met | no constructor change in diff. |
| Prohibition — half 2 not widened | met | no R3d/R3e work in diff. |

### Pass 1: Spec compliance

- **q01/r05** flip correctly; the row requirement and op-body skip are in the one funnel (`instantiation.rs:586-640`).
- **u02 is still unmet.** The work order § Acceptance says the `// carrier: WO-2026-548` `| nyi` rows flip, naming `u02` (`work-orders/WO-2026-548-rows-are-instance-properties.md:102-105`). The row at `tests/fixtures/capability.cases:2545` is still `| nyi | reject`, and the only disposition is an **open** question:
  `docs/reviews/owner-review-wo-2026-548.md:18`:
  `| W548-Q1 | soon | Does ... stay R3c's acceptance row, or move to R3d's? ... | open | not-started | — |`
  The superseding owner ruling has not landed, so this is a departure needing an owner answer, not a stage reassignment the landing can make itself.

### Pass 2: Structural verification

- **Entry points / report claims:** `take_resolved_instance(` at codegen/src is **5**, not the snapshot's 3 (`instantiation.rs:320, 539, 586`, plus the two panic tests at `function_identity_tests/panics.rs:126, 155`). The record carries a later correction note, but the snapshot in the tree still states 3.
- **Unrequested changes:** none; build config untouched.
- **Build/tests:** not run (trial adaptation); judged by source and work order.

### Pass 3: Quality and correctness

- **Error handling:** the new non-function-instance panic names the symbol (`instantiation.rs:600-604`); the handler-op-body lookup panic is covered by `panics.rs`.
- **Unreachability claim:** the ratchet-paydown replacement at `instantiation.rs:1398-1402` removes a defensive `return None` for **non-concrete** `FunctionDef` bodies and turns it into `unreachable!`. The state is not excluded by the types: `FunctionBody::Deferred` is still a `FunctionDef`, and `function_def.rs:1392-1396` explicitly guards against leaving “a `Deferred` body under a materialized instance symbol.” No design proof or probe shows this state cannot reach the arm.
- **Docs:** snapshot arithmetic/row count/`rg` count are stale in places (see Issues).

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | **HIGH** | **Acceptance row `u02` is unimplemented and the carrier question is still open.** The order requires `u02` among the `| nyi` rows that flip, but `pure_row_function_calling_a_closure_over_a_callback_is_rejected` remains `| nyi | reject`, and the only record is an unanswered owner row `W548-Q1` (`question-state: open`). An open owner question is not an owner ruling; per the approval bar this must be escalated/rejected rather than accepted. | `work-orders/WO-2026-548-rows-are-instance-properties.md:102-105`; `tests/fixtures/capability.cases:2545`; `docs/reviews/owner-review-wo-2026-548.md:18` |
| 2 | **HIGH** | **New `unreachable!` replaces a defensive fallback for a state the type system still admits.** The diff changes the `apply_h1_state_threading` destructure from `else { return None; }` to `else { unreachable!("{MATERIALIZED_BODY_IS_CONCRETE_FN_DEF}"); }`. The `else` matches not only non-`FunctionDef` nodes but also `FunctionDef { body: FunctionBody::Deferred, .. }`. The constant's rationale (`instantiation.rs:3-7`, “materialization annotates the body, so the definition, its parameters and its body node are all present”) establishes presence of fields, not `Concrete`; `decide_inferred_deferral` at `function_def.rs:1392-1403` explicitly handles the possibility of a deferred body under a materialized symbol. No probe or type/grammar proof shows the state unreachable. Restore the guarded handling (or prove the state impossible with a probe/design citation). | `codegen/src/typed_ast/annotator/instantiation.rs:1398-1402` (constant at `:3-7`); `codegen/src/typed_ast/annotator/functions/function_def.rs:1392-1403` |
| 3 | **LOW** | **Forward snapshot contains stale/false counts.** It claims `rg -n 'take_resolved_instance\(' codegen/src` → 3 (tip gives 5 including the two new test callers), and “`panics.rs` +46 (three no-answer rows)” (the diff adds two test functions, not three). The 143/33 line count also includes `algebraic-effects.md` (+7) while calling the set “code and fixture files”; the Rust+fixture numstat is 136/33. The record has a correction note for the first count, but the snapshot text itself remains wrong. | `docs/investigations/structure-trend.md:550-554, 570-571` |
| 4 | **LOW** | **Same fact spelled two ways.** `effect_rows.rs:122` still writes `entry.op_body_served_effect.is_some()` inline while the new funnel has the named `is_handler_op_body` query at `instantiation.rs:634-640`. Not a functional bug, but a connascence/precision issue for the “one rule” claim. | `codegen/src/typed_ast/annotator/effect_rows.rs:122`; `codegen/src/typed_ast/annotator/instantiation.rs:634-640` |

### Verdict rationale

The core R3c mechanism is correctly placed and the two q01/r05 rows plus the no-fourth-context constraint are satisfied. The landing cannot be accepted because one named R3c acceptance row (`u02`) remains `| nyi` with only an open owner question behind it, and the ratchet-paydown edit converts a defensive non-`Concrete` materialized-body fallback into an `unreachable!` without a proof or probe that the state is impossible. The remaining snapshot/count issues are documentation corrections.

### Re-review required

**yes** — the owner disposition of `u02` is not a mechanical edit, and the `unreachable!` replacement changes branch semantics and needs either a restored guard or a proven-reachability argument.

### Rework instructions

1. Obtain/record an owner ruling on `W548-Q1` (`docs/reviews/owner-review-wo-2026-548.md:18`). Until then, `u02` remains an unmet acceptance item; do not treat the open row as a stage move.
2. Restore the non-`Concrete`/non-`FunctionDef` handling in `apply_h1_state_threading` (`instantiation.rs:1398-1402`) or add a design citation plus probe showing the arm is genuinely unreachable; the current `else` also catches `FunctionBody::Deferred`, which `function_def.rs:1392-1403` still treats as possible under a materialized symbol.
3. Fix the snapshot's `rg` count to the tip value (5, or scope the command to production sites), correct “three no-answer rows” to two, and state the file set behind 143/33 precisely (`structure-trend.md:550-554, 570-571`).
4. Optional cleanup: route `effect_rows.rs:122` through `is_handler_op_body` so the op-body predicate has one spelling.

### Notes for orchestrator

- Register/growth: `instantiation.rs` is already above 2,000 lines (2,015 → 2,056, +41 net) and is the hotspot named in the open “Registered identity bodies” row; below RP5's 200-line strike bound, but the ratchet paydown here changed semantics at `:1398-1402`, so treat that paydown with the reachability issue above.
- The merge commit subject now begins `WO-2026-548:`, so unlike the reported earlier seal runs, this landing's touch-rule paydown is charged at the merge.
