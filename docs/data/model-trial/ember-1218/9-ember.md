**Code Review Report**

**Work Order:** WO-2026-424 (stage 3a+3b — decider, stamp reader, pool deletion)
**Verdict:** REJECT_AND_REWORK
**build_verification:** trusted-output — not re-run, per trial instruction; record claims at `b2fd3e988` (full suite 5743/2 registered reds, `ir/lur` 29/29) taken as given, defects below are reasoning from code, no probe executed.

### Order items
| item | status | evidence |
|---|---|---|
| Change 1 decider | met | `typed_ast/slot_decider.rs`, grown from return-slot rule in `slot_placement.rs:205` |
| Change 2 codegen lowers every stamp, pool deleted | departed | pool names `rg` 0 in `codegen/src`, but stamp-reading sites miss stamps — Issues 1–2 (no departure id) |
| Change 3 bit from stamps, replay deleted | met | `facts.rs:566` reads `slot_take`; one derivation in `derivation.rs:63` |
| Stage 3c (MM79 mechanism, Q10 gate retirement, MM52 chain lists) | departed | not in merge: gate still at `derivation.rs:108`, no `consumes:` in `stdlib/chain.tfd` (`rg` 0) — known split per reworked §3a/3b/3c, separate dispatch |
| Stage 4–7 holds | met | channel readers/form/native-flight untouched, correctly held |
| Prohibition: no pool caller / one clobber producer | met | `rg 'push_dead_slot\|pop_dead_slot_for\|pending_dead_slot\|may_offer_dead_slot\|dead_mark_storage\|offerable_dead_slot\|dead_slot_offset'` → 0 in `codegen/src` |

### Pass 1: Spec compliance
- Spec items: FAIL — decider/reader split landed, but not every stamp is lowered (Issues 1–3).
- Files NOT modified: PASS — no build-config or runner changes; baselines only fall (`warning_baseline.json`, `wildcard_baseline.json`); `nyi_baseline.json` −1 `lur.cases` matches the four `// carrier: gh #27` annotations added there.
- Invariants: one-clobber-producer HOLDS; "every compile-time reuse lowered from a stamp" VIOLATED (Issues 1–2); entry points (pass wiring in `lib.rs:322-341`, JIT seam `jit_lower.rs:74`) PASS.

### Pass 2: Structural verification (brief)
- Entry points PASS. Report claims: pool-name census reproduced by my `rg` (0); `.slot_take` writer 1 (`slot_decider.rs:998`), readers `facts.rs:566`, `mod.rs:567/2493`, `memory.rs:843` — confirms Issues 1–2 are the only reader sites and both miss stamp-bearing nodes.
- Test surface: fixtures drive `tfd emit-ir/run`; decider rows are `place()`-level by design (accepted).
- Probes: none run (instruction); equivalent shapes reasoned in Issues 1–3.

### Pass 3: Quality and correctness (brief)
- Error handling: CONCERNS — fail-hard panics in `slot_table.rs:182,221` reachable from valid programs (Issues 1–3), instead of covering stamp sites.
- Growth: `return_slot.rs` net +416 (occupancy + ~430-line test module) — noted, not graded.
- Doc accuracy: LOW (Issue 5).

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | Marks stamped on an allocation node are materialized only if that same node takes. The decider stamps at entry for every `Opens` node (`slot_decider.rs:598` → `:845` `stamp_materialized`), and propagation puts marks on the value/alloc child, not the statement root (`escape_analysis.rs:3370` Assign arm). Lowering materializes only in the take branch: `"} else if let Some(take) = alloc.slot_take { super::slot_table::materialize(…)"` (`memory.rs:843-844`); the static-encode early return, the `forced_ptr` arm (`memory.rs:841-842`), and the no-take bump arm all skip it. Shape: `let b = onheap(f(a))` where `b`'s request exceeds `a`'s freed slot (or site-mismatches) so `b` takes nothing, then a smaller allocation takes `a`'s remainder → `lower_take` panics `"slot {} … but was never materialized"` (`slot_table.rs:182`). The comment at `memory.rs:839-841` ("so a slot is always materialized before the take that names it") is false for this class. Same hole at `lower_scope` no_scope tail (`control_flow.rs:1088` materializes every statement *except* the last, vs `lower_block:812`). | `codegen/src/codegen/expression/memory.rs:843` |
| 2 | HIGH | `BoxRef` stamps are never read. Decider classifies `BoxRef` as Allocation (`types/expression.rs:2001`) and stamps the take on the BoxRef node; lowering's fallback passes the *inner* expression as the alloc node: `"let alloc_result = lower_placed_on_heap_alloc(ctx, module, builder, scope, expr, expr, inner_ty, false)?;"` (`mod.rs:1080-1082`, `expr` shadowed by the pattern at `:1046`), and `facts.rs:143` classifies `BoxRef` as `Children`, never `consume_allocation`. So a BoxRef take is silently ignored (decider already consumed/split the offer); a later allocation taking the split remainder hits `"no split of it left a remainder"` (`slot_table.rs:221`) — compiler panic; and had the take landed, the clobber bit would miss (live caller not copied, #371 class). | `codegen/src/codegen/expression/mod.rs:1080` |
| 3 | MEDIUM | Reshadow over a split remainder panics. `pick` with `only=old` can return the remainder region (`start>0`) after an intervening allocation split the shadowed offer (`slot_decider.rs` draw/`offer_region` dedup keeps the remainder offer), but the gate asserts `"a reshadow's take starts at the shadowed binding's storage"` / `take.offset_units == 0` (`mod.rs:579`), and files the offset-0 word with the remainder's span. No decider row covers split-before-reshadow. | `codegen/src/codegen/expression/mod.rs:573` |
| 4 | LOW | Docs overstate: "moved the slot-reuse input into escape analysis" (`memory-reuse.md:329`) — it is `slot_decider`, deliberately not a new escape-analysis walk; "Cross-arena slot reuse is excluded" (`last-use-reuse.md:280`) vs Caller-class param offers serving any site (`slot_decider.rs` `pick`). | `docs/design/memory-reuse.md:329` |

### Verdict rationale
The decider, pool deletion, and clobber-model rewiring are real and the `rg` acceptance claims reproduce. But the reader does not lower every stamp the decider emits: materialization is gated on the *same* node taking (Issue 1), and `BoxRef` stamps are read from the wrong node entirely (Issue 2) — both turn ordinary programs (an oversized allocation after a death, a boxed plain value after a death) into compiler panics, exactly the fail-in-production/pass-the-suite shape. Issue 3 is the same class on the reshadow path. No mitigation in tree; the record's green suite simply contains no fixture for these shapes.

### Re-review required
yes — fixes touch materialization sites and the BoxRef node plumbing; each needs a red-without-fix fixture row (non-taking alloc freeing a slot a later alloc takes; BoxRef taking front + remainder take; reshadow after split).

### Rework instructions (REJECT_AND_REWORK only)
1. Materialize an allocation node's stamped slots at its lowering unconditionally (all paths of `lower_on_heap_alloc`: static, forced, no-take), not only in the take branch (`memory.rs:843`); cover the `lower_scope` no_scope tail (`control_flow.rs:1088`) the same way. Add the oversized-alloc-then-smaller-take fixture.
2. Pass the outer `BoxRef` node (not the shadowed inner `expr`) as the alloc node in the `mod.rs:1080` fallback, and classify `BoxRef` in `facts.rs` (`OriginStep`) so its take sets `written_in_place`. Add a BoxRef-front + remainder-take row.
3. Either forbid remainder picks for `Draw::Shadow` in the decider (`pick` `only` + `start==0`) or handle offset>0 in `heap_reshadow_reuse`; pin with a decider row split-before-reshadow.
4. Fix the two doc sentences (Issue 4).

### Notes for orchestrator
Stage 3c (MM79, Q10 gate at `derivation.rs:108`, MM52 chain lists) is absent by the reworked split, not smuggled scope-creep; track it as its own landing. Paydown refactors in the merge (`on_heap_inner`, `name_read`, `DrainEnd` merge) checked equivalent.
