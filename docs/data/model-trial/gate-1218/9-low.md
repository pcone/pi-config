**Code Review Report**

**Work Order:** WO-2026-424  
**Reviewer:** review-code (blind landing review of `9ba680c8f`)  
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Change — one decider owns parameter/local/reshadow reuse; codegen pool deleted | met | `rg` finds no `dead_mark_storage`, `offerable_dead_slot`, `dead_slot_offset`, `push_lur_tier2_dead_slots`, `may_offer_dead_slot`, `clear_dead_slots_for_arena`, `arena_backed_params` in `codegen/src`; `SlotTake` is read at `mod.rs:567`, `mod.rs:2493`, `memory.rs:843`, `facts.rs:566`, `return_slot.rs:1745`. |
| Change — preparatory refactor (`stamp_return_slot_placement` → `stamp_slot_placement`) | met | pass ordering and renamed entry in `return_slot.rs`, `jit_lower.rs`; no extra `escape_analysis.rs` walk. |
| Acceptance — dead-slot metadata replay removed; single producer of clobber bit | met | `written_in_place.set(` occurs only twice, both in `direct_fn_metadata/facts.rs:574` and `:602`. |
| Acceptance — existing fixtures (`lur`, `return_slot_placement`, `no_copy`) and build/tests | process | Not re-run under the trial instruction; the record's round-1 counts are plausible, but the defects below are not covered by existing fixtures. |

### Pass 1: Spec compliance

- Spec items: PARTIAL — the pool removal, single decider, and preparatory refactor landed; the decider drops two front-end facts the old pool consulted (`static_region`, and block result `on_heap`).
- Files to modify / NOT modified: PASS — touched files are the codegen/typed-AST/docs/baseline/fixture set named by the order; no build config changed.
- Integration contract: PASS — `SlotTake` consumers and `SlotMaterialization` shapes match the stated design; `Team` scope and `ScopeStack` materialized table are bounded to the function frame.
- Invariants: PARTIAL — “one decider” HOLDS; “every storage reuse is lowered from a stamp” HOLDS; “every marked dead slot a take names was materialized” VIOLATED for marks stamped on an allocation assertion statement node that does not itself take (issue 2); “static-segment storage is never offered/reused” VIOLATED (issue 1).
- Out of scope: PASS — no unrelated changes spotted.

### Pass 2: Structural verification

- Entry point correctness: PASS at graph level; `SlotTake` readers match the five listed sites.
- Report claims: REPRODUCED — pool identifiers 0 matches; `.slot_take` readers match the report (`mod.rs:567`, `mod.rs:2493`, `memory.rs:843`, `facts.rs:566`, `return_slot.rs:1745`); clobber bit has two writers in the one model. UNVERIFIED — the claim that the pass and model stay in sync on marks with no take is falsified by issue 2.
- Input validation: FAIL — the decider accepts static-region and block-on-heap shapes that lowering treats differently (issues 1 and 3).
- Test surface: PASS — the new tests include integration fixtures (`lur.cases`, `return_slot_placement.cases`, `no_copy.cases`) and unit tests of the decider; however none exercises the failing shapes in issues 1–3.
- Recovery logic: N/A — no retry/error-recovery paths in this diff.
- Build verification: not re-run — trial instruction forbids build/test execution; audited the record's reported suite output instead.
- Build: not re-run — audited record reports 5743 passed / 2 registered reds.
- Tests: not re-run — audited record reports `ir/lur` 29/29, `ir/return_slot_placement` 13/13, `no_copy` 62/62.
- Linter: not re-run; baseline diffs remove warnings rather than add them.
- Unrequested changes: NONE.
- Build config integrity: PASS — no `Cargo.toml`/build config edits.
- Probes: not run (trial instruction). The defects below are stated with a concrete source-level path.

### Pass 3: Quality and correctness

- Error handling: CONCERNS — the pass emits stamps that lowering silently ignores or panics on as a result of issue 1/2.
- Assumptions: the assumption that no codegen-time fact the old pool consulted is absent from the typed IR is INCORRECT — `static_region` and the block `on_heap` flag are on the typed IR but never consulted by the decider.
- Code style: PASS.
- Architectural simplification: N/A.
- Connascence: CONCERNS — the decider and codegen duplicate the block escape rule; the decider's version omits `|| result_ty.contains_on_heap()` that codegen applies at `control_flow.rs:464` and `:635` (issue 3).
- Growth: NONE.
- Parallel mechanisms: NONE.
- Decision placement: CONCERNS — the “never reuse static-region storage” decision was formerly enforced in codegen's pool filter; it is now neither in the decider nor in the lowered take.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **Static-region storage can be offered, taken, and overwritten.** The decider never reads `TypedExpression::static_region` (`rg static_region` finds no match in `slot_decider.rs` or `slot_table.rs`). A dead all-constant `on heap` binding is still offered by `offer_marks` (`slot_decider.rs:843-859`), and `slot_table::materialize`/`capture` have no `is_static_on_heap` check. The code comment in `lower_assign` claims the guard exists: `// Mirror the `is_static_on_heap` guard the slot take applies` / `(`slot_table::materialize`)` at `codegen/src/codegen/expression/mod.rs:534-537`, but `slot_table.rs` performs no such check. Reusing a static-backed word via `lower_take` decodes the bit-31-tagged static offset and writes into the read-only static segment, or corrupts the tag, instead of allocating a fresh arena slot. The same missing fact lets a statically-encoded `OnHeapAlloc` take a dead slot that its static lowering path (`memory.rs:740`) ignores. | `codegen/src/typed_ast/slot_decider.rs:812-860`; `codegen/src/typed_ast/slot_decider.rs:594-602`; `codegen/src/codegen/expression/slot_table.rs:103-160`; `codegen/src/codegen/expression/memory.rs:740-760` |
| 2 | HIGH | **Marks can be stamped on an allocation assertion node that never materializes them unless that node takes a slot.** `walk` offers an allocation node's marks before drawing (`slot_decider.rs:594-602`), so `stamp_materialized(expr, …)` at `slot_decider.rs:844-846` stamps marks on that allocation expression node. `lower_on_heap_alloc` only calls `slot_table::materialize(ctx, builder, scope, alloc)` inside the `else if let Some(take) = alloc.slot_take` arm (`memory.rs:841-846`); on the normal bump-arena arm, forced-pointer arm, and static/pre-lowered early returns, `alloc.materialized_slots` is never processed. If a later allocation takes the offered slot, `lower_take` looks for it in `scope.materialized_slot(take.slot)` and panics with `"slot {} is taken at this allocation … but was never materialized"` (`slot_table.rs:180-186`). The decider test `a_statement_and_its_value_offer_one_region` (`slot_decider_tests.rs:976-1007`) constructs exactly this shape. The test passes only because it inspects stamps and never lowers the later take. | `codegen/src/typed_ast/slot_decider.rs:594-602`; `codegen/src/typed_ast/slot_decider.rs:843-846`; `codegen/src/codegen/expression/memory.rs:841-846`; `codegen/src/codegen/expression/slot_table.rs:180-186` |
| 3 | MEDIUM | **The decider's block-escape test disagrees with lowering for an on-heap block result.** `NodeRole::Block` computes `on_heap: result_ty.contains_on_heap()` (`types/expression.rs:2016-2020`), but `slot_decider.rs:535-540` destructures `Block { result_escapes_scope, needs_scope_arena, .. }` and ignores `on_heap`. In return position, lowering passes `result_escapes_scope || result_ty.contains_on_heap()` (`control_flow.rs:464`, `:635`) to `lower_scope`, so a block whose stored flag is `false` but whose result is on heap does not tighten `arena_caller` in codegen, while the decider classifies the block as non-escaping. A take in that block can then reuse block-arena storage for a value that actually escapes in the outer arena (or classify an outer-arena allocation as block-scoped), producing a different arena/occupant than lowering expects. | `codegen/src/typed_ast/types/expression.rs:2016-2020`; `codegen/src/typed_ast/slot_decider.rs:535-540`; `codegen/src/codegen/expression/control_flow.rs:464` and `:635` |

### Verdict rationale

The landing removes the codegen dead-slot pool and establishes the one-decider structure as ordered, but the decider omits two facts the removed pool path depended on: the static-region exclusion (issue 1) and complete materialization of marks stamped on non-taking allocation nodes (issue 2). Both are production bugs that existing fixtures do not cover, and issue 2 includes a deterministic lowering panic. The block-escape desync (issue 3) is a further place where the decider and lowering disagree on the same fact.

### Re-review required

yes

### Rework instructions

1. Make static-region storage ineligible in the decider rather than relying on a codegen filter: inspect the `static_region` fact when placing an allocation/binding and when offering marks, and skip offering static-backed storage; either remove the misleading `slot_table::materialize` comment in `mod.rs:534-537` or implement the claimed check in a way that keeps decider and lowering consistent. Ensure a statically encoded `OnHeapAlloc` never consumes a dead slot.
2. Materialize marks stamped on an allocation expression before it can return on any path: process `alloc.materialized_slots` in `lower_on_heap_alloc` (and in `lower_on_heap_alloc`'s static/pre-lowered/forced-pointer early-return paths where stamps can land), or stamp marks at the owning statement node consistently. Add a lowering-level test for the `a_statement_and_its_value_offer_one_region` shape that later takes the slot.
3. Include `on_heap` in the decider's block escape decision (`result_escapes_scope || on_heap`) or derive both places from one helper so codegen and decider cannot diverge.

### Notes for orchestrator

Report claims were verified with `rg`; no source modifications made. There is no completion report in the working tree itself beyond the record's round-1 notes, so build/test status was not independently re-run per the trial instruction.
