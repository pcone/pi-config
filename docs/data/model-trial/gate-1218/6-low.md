**Code Review Report**

**Work Order:** WO-2026-517 R2 steps 1-3  
**Verdict:** **REJECT_AND_REWORK**

### Order items

| item | status | evidence |
|---|---|---|
| Step 1 — trace loses nothing | not met | `SpeculationTrace` still loses caller scope bindings, overwritten entries, and removed entries; the implementation itself documents the `known_values` overwrite leak. |
| Step 2 — one hold/classify/release entry | met | `decide_deferral_at_slot` is the single entry; all five holding sites call it. |
| Step 3 — shape-decided fast path | met, with a diagnostic caveat | Exhaustive `deferral_shape_of`; literal fast path changes invalid-input diagnostics only. |

### Pass summary

- **Build/tests:** not run per instruction. The record's test output is for `a54a60aea`, before the later tip commits `66795aec3`, `291a8a051`, and `b2873387d`.
- **Spec compliance:** Step 1 fails its “trace loses nothing” requirement.
- **Files in scope:** the landing touches only `finalize_argument.rs`, `arg_acceptance.rs`, and the work-order record, matching the stage scope.
- **Structural:** The new trace is incomplete because it diffs only the presence of names in the last frame, not mutations or removals. It also omits the scope frame entirely.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | **HIGH** | **The discarded speculative pass still leaves caller state behind, including in the exact bug class Step 1 targets.** `SpeculationTrace` records only newly added keys from `fn_defs` / `known_values`; it does not restore overwritten or removed entries, and it does not snapshot `scope` at all. The comment explicitly admits: “a reshadow argument (`twice(n := 5)`) writes its `known_values` entry over the caller's ... so the folded value outlives the discard.” `annotate_shadow_assign` also writes the binding into the caller's current scope frame via `self.define(name.clone(), binding_ty.clone());`, which the trace never restores, and `reseed_known_value` removes the old entry before optionally inserting a new one, so a removal is invisible to `added_names`. Thus a deferred argument can change both caller scope and folded constants after the pass is supposedly discarded. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:1497-1502`, `:1556-1571`, `:1601-1613`; `codegen/src/typed_ast/annotator/expressions/assign.rs:239`; `codegen/src/typed_ast/annotator/expressions/known_values.rs:322-325` |
| 2 | **MEDIUM** | **The new removal assertion can panic on a valid multi-held-argument sequence.** A trace records a name only if it was absent before and present after a pass. If one held pass adds a `known_values` name and a later held pass removes it via `reseed_known_value` before discard, the frame no longer contains the recorded name when `discard_traces` runs, and the new `assert!(frame.remove(...).is_some(), ...)` panics instead of restoring state. This follows directly from the keys-only snapshot design. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:1185-1190`, `:1529-1553`, `:1601-1613`; `codegen/src/typed_ast/annotator/expressions/known_values.rs:322-325` |
| 3 | **MEDIUM** | **No row pins Step 1's caller-frame name/scope restoration.** Neither `call-form-deferral.cases` nor `call-form-twins.cases` contains any `:=` reshadow argument; the added `#[cfg(test)]` test only exercises `deferral_shape_of` directly, not the discard path through the real annotator entry point. Removing `SpeculationTrace.names` tracking would leave the named fixture rows green, so the stated pin does not cover the new mechanism and the defect in Issue 1 is unhidden. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:1766-1850`; `tests/fixtures/call-form-deferral.cases`, `tests/fixtures/call-form-twins.cases` |
| 4 | **LOW** | **The literal fast path changes diagnostics for non-fitting literals at a thunk parameter.** `DeferralShape::Literal` synthesizes the lambda before `codomain_takes` is checked, so an invalid literal now reports either the synthesized lambda's type mismatch or an error from inside the lambda rather than the base raw-literal mismatch. The program is still rejected, but this is an observable change in a step described as behaviour-preserving. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:877-900` |

### Verdict rationale

Steps 2 and 3 are structurally sound apart from the minor diagnostic change, but Step 1 is incomplete in the very state-preservation mechanism it belongs to. The retained `twice(n := 5)` path gives a stale folded value after discard, and `scope`/removal leaks are not even acknowledged by the current trace. This is a HIGH issue in the targeted bug class and blocks acceptance.

### Re-review required

**yes** — fixing the trace requires restoring the caller's scope binding and the previous `known_values` / `fn_defs` entries across overwrites and removals, plus adding a pinning row.

### Rework instructions

- In `codegen/src/typed_ast/annotator/functions/finalize_argument.rs`, make `SpeculationTrace` restore the caller's last `scope` frame entry as well as `fn_defs.last()` and `known_values.last()`, including **replaced** and **removed** values, not only newly added keys. Snapshot the actual entries needed for restoration (or the affected maps) rather than key sets.
- Keep the `discard_traces` restoration safe when one held pass removes a name another held pass added; do not rely on the current `assert!(frame.remove(...).is_some())`.
- Add a fixture row in `tests/fixtures/call-form-deferral.cases` or `call-form-twins.cases` exercising a deferred argument that reshadow-binds a caller name, checking that the caller's later value and scope binding are unchanged.
