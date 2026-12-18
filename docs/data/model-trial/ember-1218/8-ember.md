**Code Review Report**

**Work Order:** WO-2026-552-summary-extraction
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (test module to own file) | met | `direct_fn_metadata.rs:670-672` `#[path = "direct_fn_metadata_tests.rs"]`; main file 672 lines |
| Change 2 (producer split, one `finalize_summary`) | met | `derivation.rs:52`; two call sites only, `direct_fn_metadata.rs:631,645` |
| Change 3 (Q17 arm deletion) | departed | direct value/callee positions fail (`facts.rs:473`, `direct_fn_metadata.rs:517`), but see Issue 1 — not in the record as a departure; carried only as a `debt` entry |
| Prohibition 1 (no behaviour change beyond Q17) | departed | Issues 3–4 (dead-slot widening, `Fresh`→panic) |
| Prohibition 2 (deferred empty answer deleted, not defaulted) | departed | Issue 1 |
| Prohibition 3 (no second producer / `finalized` flag / empty summary) | met | no `finalized`; one derivation (empty-answer half is Issue 1) |
| Acceptance 1 (<1,200 lines) | met | 672 lines |
| Acceptance 2 (rows green, mutations red) | met | per record's final completion; trusted, not re-run (trial adaptation) |
| Acceptance 3 (no `#[allow]`, baselines only fall) | met | diff touches no `#[allow]`; both baselines fall |

### Pass 1: Spec compliance
- Spec items: FAIL — Change 3/Prohibition 2 only partially landed (Issue 1).
- Files NOT modified: disclosed extras (`error.rs`, `expression/mod.rs`, `functions.rs`, baselines) are the toll/Q17 constructor; their semantic changes are Issues 3–4.
- Invariants: split verified by line-multiset diff (old file vs the four new files): production lines move verbatim except the toll items, the reference-filter dedup (`derivation.rs:88-94`, extensionally equal to the old loop), and Q17.

### Pass 2: Structural verification (brief)
- Entry points correct; `direct_callee` merge in `expression/mod.rs` is extensionally equal to the old pair (checked arm by arm).
- `build_verification: trusted-output` — record's final entry claims suite/workspace/ratchet green at the tip (5717 passed, 2 documented pre-existing box reds); not re-run per trial adaptation.
- Probes (reasoning only, per adaptation): body `BinaryOp(Deferred(MethodCall "offset"), Add, Literal 1)` through `summarize_def` → `Ok(keep_set: [])`. This is the implementer's own measured result recorded at `work-orders/records/WO-2026-552.md:334-338`; no landing row covers it — **missing row**.

### Pass 3: Quality (brief)
- Split structure is sound; no parallel mechanism. `facts.rs` at 930 lines is just under the 1,000-line floor — growth to watch, noted in the record.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **Q17's empty answer survives wherever the result-flow walk doesn't descend.** The two recorders fire only in callee position and when `visit_special` reaches the node in result position. `keep_flow` answers `Some(ClobberSet::default())` for `BinaryOp`/`UnaryOp`/`Annotation` without visiting operands (`facts.rs:440-452`), so a deferred node under one is never recorded; likewise a deferred node in an `Assign` value, an `If` condition, or a non-tail statement. The `FunctionAnalyzer` walk *does* meet every such node — `Deferred` is classed `Children` (`facts.rs:142`) and walked at `facts.rs:877-882` — but records nothing there. The record itself measured this: *"the scope analysis answered `None`, the program analysis `Ok(DirectFnMetadata { … keep_set: [] })`"* (`WO-2026-552.md:336-338`). That is exactly the "keeps nothing" answer the order's Prohibition 2 deletes and Q17 bans; "pre-existing" is not mitigation for a path in the targeted bug class, and the comment claiming otherwise is false: *"The failure is recorded wherever the analysis meets the node"* (`facts.rs:463-465`). | `codegen/src/codegen/direct_fn_metadata/facts.rs:440`, `:877`; `work-orders/records/WO-2026-552.md:334` |
| 2 | MEDIUM | **Q18 and Q19 implemented on recommendations, cited as settled.** The registry lists both `open` with only a recommendation (`docs/reviews/owner-review-wo-2026-424.md:32-33`: Q18 "Does Q17's … cover the in-scope analysis … (recommended: fail there too) | open"; Q19 distinct-variant question likewise open). The landing makes the speculative scope fail unconditionally and adds the distinct `SummaryError::Deferred` variant, with comments citing `[Q18]`/`[Q19]` as authority (`direct_fn_metadata.rs:100,383-384`; `facts.rs:465,472`). No owner ruling in the tree answers either. Mitigation: none in tree — this needs the owner ruling (approval bar). The Q18 block is also now stale against the code: it still claims `summarize_defs_in_scope` "returns `Ok` with empty sets" (`owner-review-wo-2026-424.md:316-318`). | `docs/reviews/owner-review-wo-2026-424.md:32` |
| 3 | LOW | **`reuse_slot_size` widens behaviour beyond the split and its comment overstates the size.** Base code declined wrapper (`Named`/`Constrained`) params over `OnHeap` unless by-pointer; the new code accepts them via `is_on_heap` (`facts.rs:595-605`). Safe direction (superset clobber), but a behaviour change the order's Prohibition 1 does not authorise, and the comment's claim that such a param "offers its inner storage" is wrong: `on_heap_inner` strips only a direct `OnHeap` layer and returns `self` for a wrapper (`typed_ast/types/resolved_type/mod.rs:4007-4013`), so the slot is sized as the wrapper (pointer-sized), not the inner type. | `codegen/src/codegen/direct_fn_metadata/facts.rs:596` |
| 4 | LOW | **Malformed-`on heap` panic replaces `Fresh`, and the pinning row doesn't pin the type.** Base returned `ValueOrigin::Fresh` when `on_heap_ty` was not `OnHeap(inner)`; the toll made it panic (`facts.rs:758-760`) — another change beyond Q17 (fail-hard is defensible, but it is a change, reachable-or-not unverified). The row `an_on_heap_allocation_without_an_on_heap_type_panics_naming_it` expects only the prefix `"…, got"` (`direct_fn_metadata_tests.rs:359`), which still matches if `{on_heap_ty}` is dropped from the message — it does not pin that the type is named, despite the record's note claiming the opposite. | `codegen/src/codegen/direct_fn_metadata/facts.rs:758`; `direct_fn_metadata_tests.rs:359` |
| 5 | LOW | **Broken relative doc links in the new locations.** `facts.rs:471-472` and `expression/mod.rs:3642` cite `../../../docs/reviews/…`; from `direct_fn_metadata/` and `expression/` those resolve to `codegen/docs/…`, which does not exist (one more `../` needed). The same link is correct only in `direct_fn_metadata.rs` itself. | `codegen/src/codegen/direct_fn_metadata/facts.rs:471` |

### Verdict rationale
The split itself is clean and verified verbatim, but the landing's one authorised behaviour change is incomplete in a way the record itself measured: a deferred node under a `BinaryOp` (and other non-result-flow positions) still gets the empty summary Q17 and Prohibition 2 delete, while the code comment falsely claims the failure is recorded wherever the node is met. Q18/Q19 were additionally resolved on recommendations rather than owner answers. Issues 1–2 are unmitigated.

### Re-review required
yes — fixing Issue 1 changes where failure is recorded across two walks; needs logic review.

### Rework instructions
1. **Issue 1:** record the deferred failure where the analysis actually meets every node — e.g. in `FunctionAnalyzer::simulate_value_origin` (give `Deferred` its own `OriginStep` that records via `record_deferred_failure` before/alongside walking children), so positions the result-flow walk stops at (`BinaryOp`/`UnaryOp`/`Annotation` operands, `Assign` values, `If` conditions, non-tail statements) fail through both `summarize_def` and `summarize_defs_in_scope`. Add rows for at least the `BinaryOp` operand shape (the record's own probe) through both entry points, each shown to red under the gated recorder. If the owner instead narrows Q17 to result/callee positions, record that ruling and delete/fix the false "wherever the analysis meets the node" claim at `facts.rs:463-465`.
2. **Issue 2:** obtain owner answers to Q18/Q19 (or a ruling adopting the recommendations), update the registry rows/block text to match the landed behaviour, and only then cite them as authority in code comments.
3. **Issues 3–5:** correct the `reuse_slot_size` comment (or restore base semantics), strengthen the panic row's expected text to include the actual type, and fix the two relative links.

### Notes for orchestrator
`facts.rs` (930 lines) is the growth to watch against the 1,000-line floor. The record's `debt` entries (this Issue 1, and the unpinned `return_alias_set` read at `functions.rs:5221`) are honestly disclosed but, per the approval bar, disclosure is not mitigation.
