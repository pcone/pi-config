Read-only test review of WO-2026-424 stage 5 step (a) at branch tip dcc29b1df in /home/agent/Developer/wt/subagents/tfd-sigma-6409d17729ae. Do not edit code.

**Work order (authority):** `work-orders/WO-2026-424-param-consume-mode.md` § Stage 5 replanned / State 2026-12-16 / Step a resolutions; owner rulings in `docs/reviews/owner-review-wo-2026-424.md` rows Q40/Q43/Q44/Q45 (quoted text); round-2 record note `work-orders/records/WO-2026-424.md` 2026-12-14T10:20:00Z.

**Specified test expectations:** six `ir/return_slot_placement/argument_shape_*` rows keep their stores and go green; three Q45 programs chain/chain_callee_construction, structural-named-args/structural_args_chain_{option,comma}_item pass; Q43 refusal names the unstamped parameter; Q44 key slot/spill bits must differ for a let + array-literal same-type example; brief temporary-until-MM74 comments at producer/key. No full suite. Each new/changed pin needs mutation-red evidence run alone. Out of scope: Q41/Q42 rows, step a2/b/e.

**What landed:** wrap_record.rs new rows `a_fresh_slot_and_a_spill_of_the_same_types_are_distinct_entries`, `a_fixpoint_marks_a_forwarded_parameter_only_through_an_arena_slot_owner`, `a_def_side_env_parameter_marks_the_position_it_is_forwarded_to`; scope.rs new row `a_caller_storage_parameter_refuses_to_decode`; escape_analysis_tests.rs obsolete row replaced by `a_temporary_at_a_return_slot_position_is_a_fresh_slot` (Q44) plus `a_temporary_away_from_the_return_slot_position_records_no_slot`; on_heap.cases copy pin updated for K2 claim funnel; collect_lazy_step_names added in escape_analysis.rs; shared lazy_step_names config; producer marks return-slot positions and forward edges; WrapRecord key (types,bits) + fixpoint. Record note appended.

**Full build/test/lint output (exact commands, clean tip dcc29b1df):** untruncated logs at /tmp/wo424-final-unit.log, /tmp/wo424-final-groups.log, /tmp/wo424-gate-docs.log, /tmp/wo424-gate-record.log, /tmp/wo424-gate-comments.log, /tmp/wo424-gate-wildcard.log. `env -u CARGO_TARGET_DIR cargo test -p codegen --lib` → 980 passed, 0 failed, 7 ignored. `env -u CARGO_TARGET_DIR python3 tests/run_tests.py no_copy on_heap return_slot ref_form lur heap closures struct chain structural-named-args dyn` → 1308 passed, 0 failed, 1 nyi-passed, 1 skip. docs_validate.py, wo_record.py check, comment_id_gate.py, wildcard_ratchet.py all pass; warning baseline 5→4 for runtime.rs, no other rise. Diff: `git diff 10cb5d52b..HEAD` (16 files, 560 insertions) and `git diff origin/hamster..HEAD` for the branch.

**Mutation evidence (each run alone, then reverted):** remove decode_arena refusal → scope refusal test FAILED; ignore slot/spill bits in WrapMap::entry → distinct-keys test FAILED; suppress producer's return-slot mark → fresh-slot test FAILED with left [false]; take(0) forward edges → env-forward unit row FAILED; trampoline-only env role → the three Q45 programs FAILED on the `env` refusal.

**Project-context digest:**
- Test conventions and no-full-suite rule: `AGENTS.md` Testing section.
- Wrap record key and unit rows: `codegen/src/typed_ast/wrap_record.rs:20-30,315-370`.
- Producer/fresh-slot rows: `codegen/src/typed_ast/escape_analysis.rs:3401+`; `codegen/src/typed_ast/escape_analysis_tests.rs:420-460`.
- Q43 refusal row: `codegen/src/codegen/scope.rs:1690-1700,2084+`.
- Q45 env role: `codegen/src/codegen/expression/functions.rs:1250-1270`; `codegen/src/typed_ast/escape_analysis.rs:3401+`.
- Design intent: `docs/design/memory-reuse.md#parameters-borrowing-and-consuming`, MM70/MM74.

Build your own dimension matrix from the order (Q43 gate/refusal, Q45 env, Q44 wrap/fresh/forward/key/fixpoint, six argument_shape rows, three programs), check each row pins the intended behaviour and mutation evidence is sufficient. Identify missing rows, tests that pass without the behaviour, or scope creep. Return verdict APPROVED / APPROVED_WITH_NOTES / REJECT_AND_REWORK with findings by severity and `re_review_required`.