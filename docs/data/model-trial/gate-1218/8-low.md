**Code Review Report**

**Work Order:** WO-2026-552
**Round:** —
**Implementer:** subagent (landing at `48ac90377`)
**Verdict:** REJECT_AND_REWORK

### Order items
| item | status | evidence |
|---|---|---|
| Pre. refactor 1 (test module own file, no re-export) | met | `direct_fn_metadata_tests.rs` (927 lines); `#[cfg(test)] #[path = "direct_fn_metadata_tests.rs"] mod tests;` (`direct_fn_metadata.rs:671-673`); entry points stay in `direct_fn_metadata.rs` |
| Pre. refactor 2 (three module-private items, one `finalize_summary`) | met | `facts.rs`, `derivation.rs`, `registry.rs`; producers `Group::analyze` / `Group::builtin_summary` (`direct_fn_metadata.rs:599-611`) |
| Pre. refactor 3 (Q17 arm deleted; survivor of the duplicated filter) | met | `reference_bits` survives; clobber gate unions `return_alias_set` (`derivation.rs:53`, `:103`) |
| Acceptance 1 (<1,200 lines, test module own file) | met | 672 lines; tests 927 lines in own file |
| Acceptance 2 (rows green, mutations red) | departed | upheld on record only; not run here (trial) |
| Acceptance 3 (no `#[allow]`, no baseline rise) | met | baselines fall (`direct_fn_metadata.rs` 7→1 wildcard, warning entry removed; `expression/mod.rs` 12→11, 35→33) |
| Prohibition 1 (no behaviour change beyond Q17 arm deletion) | departed | D-below: Q18/Q19 behaviour, diagnostic text, OnHeap panic |
| Prohibition 2 (deferred empty answer deleted, reader fails) | departed | retained gap: deferred under `BinaryOp`/`UnaryOp`/`Annotation` still yields empty summary |
| Prohibition 3 (no second producer / `finalized` flag / empty summary) | met | one `deferred_method_call` constructor, no flag, no deferred arm answering |

### Pass 1: Spec compliance
- Spec/refactor split: the split itself is faithful (line-multiset diff shows only imports, visibility, and the intended dedup). The Q17 arm deletion is present in both recorders.
- Prohibitions 1–2: **FAIL** — see Issues 1 and 2.
- Invariants: no new producer, no fallback summary on the result-flow path (but issue 2 breaks the invariant off that path).

### Pass 2: Structural verification
- Entry points: `summarize_def`, `summarize_defs_in_scope`, `Group::builtin_summary`, `lower_expression` are exercised. `direct_callee` merge (`expression/mod.rs:2249-2270`) is extensionally equal to the old `direct_call_impl_fn` + `direct_call_metadata`.
- Recovery logic: Q18's unconditional recording also changes `predeclare_sibling_fns`'s speculative analysis (`expression/functions.rs:2473`) from `Ok` to `Err`.
- Build/tests/lint: `build_verification: not run — trial adaptation forbids build/test runs`; record's claimed green logs were not re-derived.
- Unrequested changes: `codegen/src/error.rs` (new public constructor), `expression/mod.rs` `direct_callee`/`format!` merge (forced by the fall-only baseline), plus the items in Issues 1–4.
- Probes: not written (trial forbids running the compiler); the deferred-under-`BinaryOp` gap is admitted by the record itself (`work-orders/records/WO-2026-552.md:334-342`, `:372-377`).

### Pass 3: Quality and correctness
- Error handling / assumptions: record's assumption that the deferred failure is unconditionally correct (Q18) and that the distinct variant keeps "the text" (Q19) conflicts with the registry (`docs/reviews/owner-review-wo-2026-424.md:32-33` both `open`, `ruled —`) and with `error.rs:1012-1017`.
- Architectural simplification: PASS (the split and the survivor dedup are the requested refactor).
- Growth: none newly problematic; `facts.rs` 930 lines is noted in the record as near the 1,000 floor.

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **Unanswered owner asks (Q18, Q19) implemented and cited as authority; behaviour change beyond Q17.** `record_deferred_failure` drops the `records_failures` gate for deferred nodes: `pub(super) fn record_deferred_failure(&self, error: SummaryError) { self.failure.borrow_mut().get_or_insert(error); }` — while Q18 is still `open` (`docs/reviews/owner-review-wo-2026-424.md:32`, `ruled —`). The doc comment claims the ruling: "the failure is recorded wherever the analysis meets the node, whether or not it speaks for the program ... ([Q18])" (`facts.rs:462-472`; `direct_fn_metadata.rs:377-384`). `SummaryError::Deferred` likewise rests on the open Q19 (`direct_fn_metadata.rs:95-101`, row 33 `open`). Also changes `summarize_defs_in_scope`/`predeclare_sibling_fns` from `Ok` to `Err` for a deferred node, violating "No behaviour change beyond Q17's arm deletion". Needs an owner ruling before landing. | `codegen/src/codegen/direct_fn_metadata.rs:393-395`; `facts.rs:462-476`; `docs/reviews/owner-review-wo-2026-424.md:32-33` |
| 2 | HIGH | **Retained path still answers a deferred node with an empty summary (Q17/Prohibition 2 bug class).** `keep_flow` short-circuits the walk on `BinaryOp`/`UnaryOp`/`Annotation` with `Some(ClobberSet::default())` (`facts.rs:442-443`), and `ResultFlowVisitor::visit_special` returns early on `Some`, so a deferred node under one is never visited and `record_deferred_failure` is never called; `OriginStep::of` classifies `Deferred(..)` as `Children` (`facts.rs:142`) and `simulate_value_origin` never records a failure either. Result: `(p) => (deferred_call) + 1` (and statements/assignments off the result chain) still produce `Ok(DirectFnMetadata { keep_set: [] })` — the exact empty answer Q17 deletes. The record measures this and parks it as debt (`work-orders/records/WO-2026-552.md:334-342`, `:372-377`); debt is not mitigation, and it is in the targeted bug class. | `codegen/src/codegen/direct_fn_metadata/facts.rs:142`, `:442-443`, `:473-476` |
| 3 | MEDIUM | **User-visible deferred diagnostic text changed beyond the arm deletion.** The shared constructor appends ``: deferred method `{method}` never resolved`` (`error.rs:1012-1017`) where base reported `DeferredMethodCall reached codegen — this is an annotator/comptime bug` (`expression/mod.rs:1549-1555`). Q19's recommended reading says "the text stays", and the fixture pins only the prefix (`tests/fixtures/bounded_generics.cases:545`), so the change passes silently. Note it is also what Q17's "naming the node" might be read to require — an owner ruling on the text is needed. | `codegen/src/error.rs:1012-1017` |
| 4 | LOW | **Preparatory refactor changed a non-OnHeap `OnHeapAlloc` type from `ValueOrigin::Fresh` to a panic.** Base returned `Fresh`; tip panics (`panic!("an `on heap` allocation's type is `OnHeap(inner)`, got {on_heap_ty}")`) with a new row pinning the panic. Malformed IR only, and lowering already `unreachable!`s on the same shape (`expression/mod.rs:1018`), but it is disclosed only as a baseline-pay measure, not in the order. | `codegen/src/codegen/direct_fn_metadata/facts.rs:750-752`; `direct_fn_metadata_tests.rs:360` |
| 5 | LOW | **Record's `deviations_from_spec: none` is inaccurate.** The record itself lists `owner_asks: Q18, Q19` (`work-orders/records/WO-2026-552.md:350`) and discloses the OnHeap panic and extra `direct_callee`/diagnostic changes, yet claims no deviation from a work order prohibiting behaviour beyond Q17 and asking questions through the registry. | `work-orders/records/WO-2026-552.md:137-143`, `:350` |

### Verdict rationale
The split and dedup are faithful and the acceptance size/baseline items are met, but the landing implements two open owner asks (Q18, Q19) as settled, changes the deferred diagnostic text, and still leaves a measured path where a deferred node yields an empty summary. Issues 1 and 2 are HIGH by the approval bar (unheld rulings and a retained wrong value in the work order's bug class); neither is mitigated by a ruling or an in-tree guard. Issue 1 needs the owner's answer, so this cannot be approved past it.

### Re-review required
yes — Issues 1–2 involve behaviour decisions and a walker-completeness fix across files; Issue 3 needs a ruling.

### Rework instructions
1. Route Q18 and Q19 to the owner (`docs/reviews/owner-review-wo-2026-424.md:32-33` are both `open`, `ruled —`). Until answered, either gate deferred failure on `records_failures` as base did (`direct_fn_metadata.rs:372-375`) and keep the legacy message text, or land the owner's answer and update the Q18/Q19 rows to `answered`. Do not cite an open row as authority for behaviour.
2. Close the deferred-empty-summary gap: a deferred node must record the failure wherever the analysis meets it, not only on the result-flow chain — at minimum the no-descent arms at `facts.rs:442-443` and the `OriginStep::of` `Deferred(..)` classification at `facts.rs:142` must not let a deferred subtree return an empty summary. Add the `BinaryOp(Deferred(...))` row the record says was measured.
3. Settle the diagnostic text (`error.rs:1012-1017`) with the owner/Q19 (legacy text as Q19 states, or the naming form with Q17 explicitly covering the lowerer).
4. Correct the record's `deviations_from_spec` to list the Q18/Q19 and panic deviations rather than `none`.

### Notes for orchestrator
- The preparatory refactor (move + split + filter dedup) itself is clean and I found no behaviour change in it outside Issue 4; `direct_callee` in `expression/mod.rs` is extensionally identical to the old pair.
- `return_alias_set` at `expression/functions.rs:5221` remains unpinned (recorded debt) — for review-tests, not this seat.
- Registry citation check: Q17/Q18/Q19 headings and rows all resolve; Q18/Q19 are open.
