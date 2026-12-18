**Verdict: REJECT_AND_REWORK**

**Work Order:** WO-2026-517 — R2 steps 1–3 (landing merge `358ba57`, tree clean)

### Order items (concise)

| item | status | evidence |
|---|---|---|
| R2 step 1 — trace loses nothing | FAIL | `SpeculationTrace` still restores only additions; overwritten/removed caller-frame entries leak (Issue 1). |
| R2 step 2 — one deferral entry | met | `decide_deferral_at_slot` routes the holding sites and recurses once with the synthesized lambda (`finalize_argument.rs:880-923`). |
| R2 step 3 — shape fast path | met, test surface weak | exhaustive `deferral_shape_of` (`:1685-1748`); only a direct internal-helper test is added (Issue 4). |
| R2 step 4 — M1 | stopped, sound | Experiment moved nine unnamed rows, including `deferral_propagate_rejected`/`deferral_return_rejected`; WO forbids unnamed row changes. |
| R2 step 5 — FS18 | FAIL | Stop premise is false: inferred candidates' runtime params are available (Issue 3). |
| WO Prohibitions — touch-rule paydown | FAIL | `arg_acceptance.rs` touched without falling either baseline (Issue 2). |

### Pass 1–3 summary

- Files match the landed scope (`finalize_argument.rs`, `arg_acceptance.rs`, record). No build-config changes. Integration contract of `decide_deferral_at_slot` is consistent with its call sites.
- Build/test verification: **not re-run**, per trial adaptation; the record's log is from `a54a60aea`, before the later review-fix commits included in the merge, so it is not tip evidence.
- No new `_` arms; new match is exhaustive.
- No unrequested source changes.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | **HIGH** | **Step 1 does not actually restore replaced/removed caller-frame state.** `PassSnapshot` stores only key sets (`fn_defs`/`known_values`) and `added_names` records only keys absent before; `discard_traces` removes only names that were added. The doc admits the gap: "A caller-frame entry the pass *replaces* is not restored: a reshadow argument (`twice(n := 5)`) writes its `known_values` entry over the caller's, and a key diff cannot see the overwrite, so the folded value outlives the discard." (`finalize_argument.rs:1498-1502`). But `annotate_shadow_assign` writes caller state through `self.define(...)`, `reseed_known_value(...)`, and `register_fn_body_if_present(...)` (`expressions/assign.rs:239,246,252`). Thus a deferred `n := 5` can leave the caller folding `n` as `5` after the speculative pass is discarded — the opposite of FS4's twin semantics and step 1's "trace loses nothing" requirement. Disclosure is not mitigation. Snapshot/restore the *values* (and removals) for affected caller entries, including scope state as applicable, or otherwise make the pass fully transactional. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:1497-1502,1538-1572,1601-1613,1173-1191`; `codegen/src/typed_ast/annotator/expressions/assign.rs:239,246,252` |
| 2 | **HIGH** | **Landing merge fails the per-file ratchet touch rule.** The diff changes `codegen/src/typed_ast/types/arg_acceptance.rs` at line 308 (`fn is_function` → `pub fn is_function`), but both baselines still hold nonzero counts: `scripts/wildcard_baseline.json:85` = `2` and `scripts/warning_baseline.json:98` = `1`. There is no `**Waiver: WO-2026-517**` line in `docs/reviews/`. `ratchet.unpaid_files`/`unpaid_findings` (`scripts/ratchet.py:615-656`) charges every changed file whose count does not fall below baseline, so at the merge `wildcard_ratchet.py` will report `RATCHET_UNPAID` for this file in both halves. This violates the WO Prohibitions check ("`wildcard_ratchet.py` passes with each touched file's count falling") at `work-orders/WO-2026-517-call-form-deferral.md:329-330`. Pay one wildcard arm and one warning in `arg_acceptance.rs` down, or obtain the owner's one-landing waiver naming WO-2026-517 and this path. | `codegen/src/typed_ast/types/arg_acceptance.rs:308`; `scripts/wildcard_baseline.json:85`; `scripts/warning_baseline.json:98`; `scripts/ratchet.py:615-645,648-656` |
| 3 | **HIGH** | **Step 5's stop is based on a false premise; the inferred candidate's runtime parameter list is available.** `function_params()` returns the outer inferred type-parameter list, but `bottom_level_runtime_params`/`runtime_fn_params` already descends `is_inferred` layers (`functions.rs:537-572`), and the existing `signature_accepts_operands` uses exactly that for inferred candidates (`overload.rs:621`, with the doc at `:607-612` explaining the bottom-level runtime signature). `codomain_takes` already handles a `TypeVar` codomain by unification (`arg_acceptance.rs:273-284`). The three ranking sites currently call `function_params()` (`functions.rs:4473`, `method_table.rs:3016`, `overload.rs:504`), so the FS18 fit test can read `() -> T` before the pass. `auto_apply_inferred_method_for_call` declining an unbound `T` at `functions.rs:5164-5167` is an ordering/implementation issue to address, not a missing input that justifies `PREMISE FALSIFIED`. Implement step 5 and add the flipped row plus its method twin. | `codegen/src/typed_ast/annotator/functions.rs:4473,537-572,5113-5123,5164-5167`; `codegen/src/typed_ast/annotator/overload.rs:504,607-621`; `codegen/src/typed_ast/annotator/method_table.rs:3016`; `codegen/src/typed_ast/types/arg_acceptance.rs:273-284` |
| 4 | **MEDIUM** | **New tests only call an internal helper, not the compiler entry point.** The only added test (`the_source_shape_answers_only_what_it_proves`) calls `deferral_shape_of` directly (`finalize_argument.rs:1768-1829`) and never exercises `decide_deferral_at_slot` or `deferral_shape`. Existing fixture rows are behavior-preserving for steps 1–3, so removing the shape fast path or its wiring would leave the suite green; the new test also says mutation rows "red alone" but the record contains no run of those mutations at the landing tip. Add at least an end-to-end row pinning the shape path (the named `twin_direct_lambda`/`deferral_pure_value` mutations) and a trace row for caller-state restoration; `review-tests` should audit the full matrix. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:1768-1829` |

### Notes for orchestrator

- Step 4's stop looks substantiated: the attempted M1 mechanism moved nine unnamed rows (including R1b's two A124 reject rows and six `frame_*` rows) while the five named rows stayed green, and the order says any other row changing is `PLAN MISMATCH`. The remaining question is whether an owner ruling authorizes a route outside M1; do not route step 4 back as a straightforward fix.
- The landing record's test output predates the review-fix commits included in `358ba57`; if any gate run is used to seal landing, it must be captured at the merge tip.
- `deferral_shape_of` is a new exhaustive `Expression` classification while `ScanSite::of` already exists; the new classifier is for a new per-kind fact, so I did not record it as a parallel-mechanism finding, but the WO's "extend that one rather than adding a second" wording should be read narrowly at landing.
