Review tests for WO-2026-591 in /home/agent/Developer/wt/subagents/tfd-theta-da381b4522ed (cwd; read-only, do not edit). Work order path: work-orders/WO-2026-591-comptime-refuses-effectful-ops.md. Record: work-orders/records/WO-2026-591.md. Diff: `git merge-base 4d1a03777 HEAD..HEAD` at tip 8e3bbd126.

**The order says** (verbatim): rows for S2 are "the gh #615 row unedited, the pure `parseInt` conversion, and the literal division still folding"; S3 rows "the divided-slice shape in a `def` body, `emit-ir` on both, a required evaluation that reports the effect, and the hard-error row above"; S4 "a known-input call with a print reached and skipped keeps the output at run time even for a constant return, and the skipped case folds; a handler collecting output without I/O does not block the fold; each row reds alone under its own revert". Acceptance: "Every row from § Change items 3 and 4 is red under its own revert, run alone." Prohibitions: "Program and expect unchanged at `tests/fixtures/chain.cases::chain_fold_deep_is_stack_bound_on_unoptimized_lanes`" with one header hunk permitted; "No blanket refusal of compile-time evaluation: the same source with a literal divisor still folds."

**Dispatch for this continuation** (verbatim key parts): "Add a row pinning it if the existing eight rows do not already (they do; show one of them red at S2 and green at your fix)." "The first two likely fall with fix 1; verify. For the gh615 IR row, run it alone at your tip and read the actual diff between expected and emitted IR ... either the expectation is wrong for the shape or the fold is still declining where it should fold; say which with the emitted line." "The 5 stderr-missing rows, each with its own named cause ... Bisect each with the same single-row script."

**What landed**: cc700cc41 adds two unit rows in `reach.rs::fold_safety_tests` (`effect_row_is_not_a_value_position_gate`, `deferred_template_is_declined_by_classification`) and rewrites one stale unit row (`unresolved_name_row_is_not_a_declared_row_gate`) to distinguish value vs invoked position. 8e3bbd126 edits only the `ir_contains` line of `tests/fixtures/ir/comp_folds.cases::gh615_divided_slice_def_body_emit_ir` to `%add = add i32 14, %sdiv`; its program and `expect 32768i64` are unchanged. No other fixture changed in this continuation.

**Build/test output** (tip 8e3bbd126, git status ` M work-orders/records/WO-2026-591.md`):
- `LLVM_SYS_211_PREFIX=/usr/lib/llvm-22 cargo test -q -p codegen --target-dir /home/agent/.cache/cargo-target/tfd-591-theta fold_safety_tests` → `running 10 tests ... 10 passed; 0 failed`; full `/tmp/591-final-unit.log`.
- `... effect_gate_tests` → `running 15 tests ... 15 passed; 0 failed`; full `/tmp/591-unit.log`.
- Revert A (remove `|| type_has_nonempty_effects(callee.ty())`), row alone → exit 101 at reach.rs:2211; `/tmp/591-mut1.log`. Revert B (`Executes::None` for deferred body), row alone → exit 101 at reach.rs:2225; `/tmp/591-mut2.log`.
- Single-row runs via `python3 ~/Developer/notes/wo591-review/run_case.py . <bin> <row>` with the freshly built release `tfd`: all eight effects rows green (`hello`/`hellohello`); both `auto_comp_*` IR rows emit `%dcall_res = call i32 @fn_impl_1()`; the gh615 row emits `%add = add i32 14, %sdiv` and prints `32768i64`. Five stderr rows each exit 1 with the expected message at the final tip. `bisect3.log` shows them green at base/S2/S3/28a0b0eb5/final and red (exit 101, `into_value` panic) only at 75a23f361.
- Baseline burst at a9a721055: `5965 passed · 11 failed · 3 nyi-passed · 4 skip`, rc=1. Final burst at 8e3bbd126 queued, pending.

**Project-context digest**
- Testing convention and red-proof rule — `AGENTS.md` § Testing; work order Acceptance.
- NYI rows are snapshots of intent — `AGENTS.md` § Testing.
- One classification/no new walker — `codegen/src/codegen/comptime/reach.rs:80`, `AGENTS.md` § Design priorities.
- Decline is an answer, not a default — `codegen/src/codegen/comptime/request.rs:27-35`.

**Assumptions**: the eight effects fixtures are the end-to-end pins for the new classification; unit rows pin the two individual arms because no fixture isolates them. **Deviations**: none claimed. **Issues**: the gh615 IR expectation demanded a folded constant where the correct behaviour declines the effectful division.

Evaluate test surface, dimension matrix, whether each new row pins behaviour, the rewritten unit row, and the red proofs. Report verdict with findings and whether re-review is required. Do not edit files.