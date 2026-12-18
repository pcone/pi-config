**Verdict: REJECT_AND_REWORK**

Reviewed `9ba680c8f^1..9ba680c8f` in a clean detached checkout. Build/tests were not run, per the trial instructions.

### Issues

| # | Severity | Issue | Location |
|---|---|---|---|
| 1 | HIGH | **Dead-slot captures are skipped whenever the allocation itself takes no slot.** The decider consumes the marks on an `Opens` allocation node and stamps them only on that node; the enclosing statement's duplicate marks hit the already-populated `materialized` set and stamp nothing. Lowering calls `materialize` only in the `Some(take)` arm, so a mark offered by an allocation that fits no offer is never captured. If a later allocation takes that offered slot, `lower_take` panics "never materialized". | `codegen/src/typed_ast/slot_decider.rs:597-598`, `:844-845`; `codegen/src/codegen/expression/memory.rs:843-846`; `codegen/src/codegen/expression/slot_table.rs:180-185` |
| 2 | HIGH | **`resolve` falls back to a parameter by name for any unplaced binder, including a shadowing local.** A local scalar `let a = 5` is marked but not placed; its last-use mark resolves to an arena-backed parameter also named `a` and stamps a `Pointer` capture for name `a`. Lowering then looks up the local scalar, reads/encodes it as a pointer, and panics at `lookup_on_heap_ptr_arena`. | `codegen/src/typed_ast/slot_decider.rs:498-507`, `:824-845`; `codegen/src/codegen/expression/slot_table.rs:128-147` |
| 3 | HIGH | **Sibling arms inherit each other's split remainders.** Captures are keyed by `(slot, region)`, so both arms materialize the same slot. `push_materialized_slot` removes the previous arm's entry but calls `inherit_remainders`, and `start_word` uses the first matching remainder and appends duplicates. If arm A split the slot and arm B splits at the same step then takes the remainder, arm B reads arm A's SSA value, which does not dominate it (LLVM verifier failure / wrong word). | `codegen/src/codegen/scope.rs:847-849`; `codegen/src/codegen/expression/slot_table.rs:66-74`, `:207-238`; `codegen/src/typed_ast/slot_decider.rs:844-845` |
| 4 | HIGH | **`BoxRef` allocation stamps are never read by lowering.** The decider classifies `BoxRef` as an allocation that opens storage and may stamp `slot_take` and `materialized_slots` on it. The static path returns without materializing; the non-pointer fallback passes the inner expression as both `expr` and `value` to `lower_placed_on_heap_alloc`, so the `BoxRef` node's `placement`, `slot_take`, and `materialized_slots` are discarded. A split remainder later taken panics in `lower_take`; a static `BoxRef` can also consume/reduce an offer without performing the allocation. Once fixed, `facts.rs` must also treat `BoxRef` as an allocation node rather than `Children`. | `codegen/src/typed_ast/types/expression.rs:2001-2009`; `codegen/src/codegen/expression/mod.rs:1046-1083`; `codegen/src/typed_ast/slot_decider.rs:597-598`, `:844-845`; `codegen/src/codegen/direct_fn_metadata/facts.rs:143`, `:169` |

Key snippets:

- Issue 1: `} else if let Some(take) = alloc.slot_take { super::slot_table::materialize(..., alloc)?; ... } else { // Normal path }` (`memory.rs:843-846`), while `slot_decider.rs:844` stamps with `if self.materialized.insert((slot, region))` so the enclosing statement gets no stamp.
- Issue 2: `self.params.iter().position(|(param, _)| param == name)...` (`slot_decider.rs:502-506`), then `stamp_materialized(expr, slot, mark.name.to_string(), form, span)` (`slot_decider.rs:845`), with `mark.form` being the parameter's `SlotForm::Pointer` (`slot_decider.rs:435`).
- Issue 3: `if let Some(previous) = frame.materialized.remove(&slot) { entry.inherit_remainders(previous); }` (`scope.rs:847-849`), and `remainders.iter().find(|(at, _)| *at == take.offset_units)` (`slot_table.rs:218`).
- Issue 4: `let alloc_result = lower_placed_on_heap_alloc(ctx, module, builder, scope, expr, expr, inner_ty, false)?` (`mod.rs:1080-1082`) — here `expr` is the `BoxRef` arm's inner field, not the `BoxRef` node; the static branch returns at `:1062` before any `materialize`.

### Verdict rationale

The landing centralizes slot reuse correctly in concept, but three independent bookkeeping failures make ordinary programs panic in lowering or emit non-dominating SSA (missing capture when the allocating statement takes no slot, parameter/local name collision in `resolve`, and cross-arm remainder inheritance), and `BoxRef` still disconnects the decider's stamps from lowering. All four are localized logic fixes with cross-path invariants, so re-review is required.
