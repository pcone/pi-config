---

**Code Review Report**

**Work Order:** WO-2026-518 stage 4
**Round:** —
**Implementer:** subagent-bf0de8c5-67b0-4db5-997a-da1ceedef93d (record dispatch)
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Stage 4 step 3: fresh-fill node, annotator emits it, dispatch arm deleted, `@builtin("slice_fill")` stays | met | `SliceFill` at `codegen/src/typed_ast/types/expression.rs:1462`; arm emits it at `annotator/functions.rs:9093-9106`; codegen dispatch deleted (`expression/functions.rs` −18 lines); registry and name-list entries remain (`builtin_registry.rs:215`, `name_resolution.rs:636`) |
| Stage 4 step 1: `keep_set` reaches `maybe_runtime_copy_for_claim_arg` for every callee shape | departed | No D-id in the record; debt text only, `work-orders/records/WO-2026-518.md:1998` |
| Stage 4 step 2: MM87 lifetime comparison at the call site | departed | same |
| Literal-count fix + `.cases` row (WO:515) | departed | arm's check unchanged, `annotator/functions.rs:9081`; no direct-`@builtin` literal row added |
| W518-Q2 size row; no-redundant-copy / no-always-copy IR rows | departed | absent from diff; gate admits, `records/WO-2026-518.md:1973` |
| Prohibitions: no new surface, no second path, no buffer migration, no touching other owners' rows | met | diff touches none of `from_c_struct`/`Chain`/`c_malloc` etc.; no new `@builtin` name; `buffer_*` sites unchanged |
| Named edit: `Buffer.fill` stays `from(@builtin("slice_fill")(n, v))` | met | already the form at base and tip, `stdlib/arrays.tfd:142` |
| Acceptance B: BuiltinRef producer gone, four names stay | met | `"slice_fill".to_string()` producer deleted; registry/name-resolution/stdlib sites remain |
| Acceptance C: `lower_slice_fill` authors no `alloc_arena_slice` (WO:204) | departed | Issue 3 |
| Acceptance D: perf within noise | departed | no measurement in diff or record; gate admits |
| Acceptance E (Dec-02): four callee shapes print `65u8 65u8` | departed | no such rows in tree; parked outside it per debt text |
| Acceptance F: one keep consumer | departed | escape pass holds no mark (holds), but no call-site consumer exists yet (Issue 1) |
| Acceptance G: missing summary panics, no fallback | departed | no call-site summary read at all |

### Pass 1: Spec compliance
- Spec items: **FAIL** — step 3 (node) landed; steps 1–2, Q7's registry mark, literal-count row, size/IR rows, and perf did not (Issues 1, 2, 4). The WO file itself is unchanged by this landing: the debt text lives only in the record, whose carrier line points at a WO section that does not contain it.
- Files to modify / NOT modified: PASS — no out-of-scope row touched.
- Integration contract: FAIL — `SliceFill{count, value, ty, escapes_scope}` and its per-kind filings are coherent, but the keep fact's stated home (registry, W518-Q7) is not where the code puts it.
- Invariants: per-kind facts stated once — HOLDS (one arm per exhaustive match, no new `_`); allocation authored in typed IR — PARTIAL (node exists; allocation call remains in the lowering, Issue 3); Buffer trio untouched — HOLDS.

### Pass 2: Structural verification
- Entry point correctness: PASS — annotator dispatch `annotator/functions.rs:3975`, node dispatch `expression/mod.rs:1594`, lowering re-signed to the node's operands.
- Report claims: DIFFERS — gate/record claims re-derived under Issues 1, 3, 6 (steps 1–2 absent; "authors no `alloc_arena_slice`" false; snapshot numbers/hashes don't match the diff).
- Input validation: PASS with note — count check at `annotator/functions.rs:9081` already widens singletons via `integer_count_type` (`:9264-9271`), so the literal-count defect WO:515 describes may already be cured upstream; but this landing neither touches the check nor adds the required row (Issue 4).
- Test surface: PASS (basic sanity) — new row goes through the public `fill` entry point, but it is a guard, not a pin: the commit itself says the zero-length row "is green before the swap too" (`278727a7a` body).
- Recovery logic: N/A.
- Build verification: trusted-output — in-tree gate artifact (`records/WO-2026-518.md:1973` ff.: 5758 passed, 2 known mainline reds gh #615/#616; `cargo test -p codegen --lib` 855). Not re-run per trial adaptation.
- Build / Tests / Linter: PASS per gate output; warning baseline for the one touched nonzero file fell 22→20 (`scripts/warning_baseline.json`), consistent with the census rule.
- Unrequested changes: `tests/fixtures/ir/ref_form.cases` weakening (Issue 5) is not among the WO's named test edits.
- Build config integrity: PASS — no build-config changes.
- Probes: none run (trial adaptation: no builds). Behavioural expectations below are stated from code reading with file:line; the four shape programs remain unwritten in-tree, which is itself Issue 1.

### Pass 3: Quality and correctness
- Error handling: PASS — lowering still errors "fill: no arena in scope" (`arrays.rs:1826`) rather than defaulting.
- Assumptions: "registry's `#keeps value`" comment — INCORRECT (Issue 2). Snapshot numbers — INCORRECT (Issue 6).
- Code style: PASS — filings follow sibling kinds (`ArrayRangeCopy`, `OnHeapAlloc` patterns).
- Architectural simplification: CONCERNS — the node is the right shape, but see Issue 2: stating the keep in `keep_flow` *and* leaving a markless registry entry is the two-statements outcome Q7 ruled against.
- Connascence: CONCERNS — name/meaning: the comment at `facts.rs:370` and the registry entry now disagree about one fact (Issue 2).
- Growth: PASS — `expression.rs` +65 is one variant plus its filings; no function grew materially (`lower_slice_fill` −9/+16 respaced).
- Parallel mechanisms: NONE new — `sequence_elem_ty` widened to `pub(crate)` is reuse, not a copy.
- Decision placement: CONCERNS — keep decision duplicated between registry (absent) and `keep_flow` (present), contrary to Q7 (Issue 2).

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | Steps 1–2 of the Dec-02 rework do not land: `keep_set` never reaches `maybe_runtime_copy_for_claim_arg`, no MM87 lifetime comparison, and with them the four callee-shape rows (Acceptance E), the no-redundant/no-always-copy IR rows, the Q2 size row, Acceptance G, and perf D. The record's own gate admits it — "Stage 4's first half is green and lands; steps 1-2 do not" (`work-orders/records/WO-2026-518.md:1973`) and "the claim-typed copy stays clobber-driven" (`:1998`) — but a disclosed gap is not mitigation, the WO text still specifies all three steps `work-orders/WO-2026-518-builtins-to-tfd.md:520`, and the WO file carries no departure id or debt note (the debt's stated carrier is that same WO file, which says none of this). The only row added, zero-length, is green with or without the swap per the commit body, so the landing pins placement only. | `work-orders/records/WO-2026-518.md:1973`, `:1998`; `work-orders/WO-2026-518-builtins-to-tfd.md:520` |
| 2 | HIGH | W518-Q7 ruled "(a) Registry mark, read by the node — `slice_fill` gains `#keeps value`; the annotator states no second copy" (`docs/reviews/owner-review-wo-2026-518.md` W518-Q7). The registry entry is unchanged and markless: `Entry { name: "slice_fill", source: r#"{T: type} => (n: u32, value: T) -> [T] => @builtin("slice_fill")"# }` (`codegen/src/codegen/builtin_registry.rs:215`), so every registry reader still derives "keeps nothing" (`direct_fn_metadata/registry.rs:64` `reaches_result: self.signature.keeps().clone()` = ∅). Meanwhile the code asserts the opposite as fact: "the registry's `#keeps value` on `slice_fill`, read here as the node's own fact (W518-Q7)" (`codegen/src/codegen/direct_fn_metadata/facts.rs:370-373`) — the cited mark does not exist, and nothing reads the registry for this node. This is exactly the two-contradictory-statements outcome Q7 option (a) was ruled to prevent; the comment falsifies its own premise. | `codegen/src/codegen/builtin_registry.rs:215`; `codegen/src/codegen/direct_fn_metadata/facts.rs:370-373` |
| 3 | MEDIUM | Acceptance C as written (`WO:204`: "`lower_slice_fill` authors no `alloc_arena_slice`") still fails, and the landing's docs assert it passes. The lowering still allocates: `let alloc = super::memory::alloc_arena_slice(ctx, module, builder, scope, arena, total_bytes, n_pi, elem_stride as u32)?;` (`codegen/src/codegen/expression/arrays.rs:1827-1836`, arena from `scope.alloc_arena(escapes_scope)` at `:1825`). The added decision text claims "`lower_slice_fill` sizes, allocates and fills the claim … and authors no allocation of its own" (`decisions/lur-size-based-reuse/005-allocations-authored-in-the-ast.md:86-89`) and the snapshot claims it "authors no `alloc_arena_slice` call" (`docs/investigations/structure-trend.md:616`) — both contradicted by `:1827`. (The WO's own fact table at its Stage-4 overview also says the lowering is "one `alloc_arena_slice` of `n` elements, then `tfd_slice_fill`", so W518-Q2/005's sentence and the fact table disagree; the landing papers over the disagreement with a false doc claim instead of resolving it.) | `codegen/src/codegen/expression/arrays.rs:1825-1836`; `decisions/lur-size-based-reuse/005-allocations-authored-in-the-ast.md:86-89` |
| 4 | MEDIUM | Literal-count fix and row absent. WO:515: "The stage fixes it in the arm it rewrites, with a `.cases` row." The arm rewrite (`annotator/functions.rs:9093-9106`) does not touch the check at `:9081` (`if integer_count_type(typed_args[0].ty()).is_none()`), and no row calls `@builtin("slice_fill")` with a literal count — the new row calls the stdlib `fill` function, whose `n` is a parameter (`tests/fixtures/slices.cases` `slice_fill_zero_length`). Reasoning only (no run): `integer_count_type` at `:9264-9271` already widens singletons, so the behaviour is likely already correct at this tip — but then the row is owed precisely to pin that, and it is missing. | `codegen/src/typed_ast/annotator/functions.rs:9081`; `tests/fixtures/slices.cases` (new row) |
| 5 | MEDIUM | `ir/ref_form.cases` rows weakened beyond the stated reason. Was `%off_stripped = and i32 %slice_base, 2147483647` / `%off_tag = and i32 %slice_base, -2147483648` (operand association pinned); now four separate `ir_contains` lines (`%off_stripped = and i32`, `%off_tag = and i32`, `2147483647`, `-2147483648`) at `tests/fixtures/ir/ref_form.cases:262-265` and `:284-287` (tip numbering). The constants can now appear anywhere in the IR and still satisfy the row. The commit rationale is only renumbering after the lowering swap — that justifies pinning the new SSA names, not dropping the operand. This edit is also not among the WO's named test edits. | `tests/fixtures/ir/ref_form.cases:262-265` |
| 6 | LOW | Structure-trend snapshot added by the landing does not describe this diff: "391 insertions, 85 deletions over 44 files" (`docs/investigations/structure-trend.md:593`; actual merge diff is 473/91 over 47 files), range `1743be89d..2c9cae601` and test commit `66a06c20a` (neither `2c9cae601` nor `66a06c20a` resolves in this repo), "warning_baseline 1,233 → 1,231" (actual totals 1232→1230), and "the builtin dispatch arm and the name-list entry go" (`:599`) — the name-list entry did not go (`name_resolution.rs:636` unchanged; the file is not in the diff), and commit `278727a7a` repeats the name-list claim. The number cited in the gate (1,230) also disagrees with the snapshot's (1,231). | `docs/investigations/structure-trend.md:593-616` |
| 7 | LOW | Kind fixture states an impossible type for the node: `ty: ty()` where `fn ty()` is `ResolvedType::Integer(32, true)` (`codegen/src/typed_ast/kind_fixture.rs:19-21`, used at `:414-421`), while the annotator always emits `ResolvedType::Slice { elem }` (`annotator/functions.rs:9087-9089`). Every per-kind pin that reads `ty()` (classification counts, `contains_heap`-style questions) exercises `SliceFill` at `i32`, a shape that cannot occur; a filing that is only wrong for slice types would pass all twelve pins. | `codegen/src/typed_ast/kind_fixture.rs:414-421` |

### Verdict rationale
The node half (step 3's filings, annotator emit, dispatch deletion) is competently done and behaviour-preserving on the evidence in the tree, but the landing does not meet the work order it cites: steps 1–2 with their rows (Acceptance E/F/G, D, Q2) are absent with no departure record in the WO, the Q7 registry ruling is unimplemented behind a comment claiming the opposite, and the added design-record claims about allocation authorship are false against `arrays.rs:1827`. Issues 1–2 are structural and unmitigated by any artifact that satisfies the approval bar (a gate note inside the landing's own record is a disclosure, not an owner ruling recorded against the WO).

### Re-review required
yes — the fixes involve landing the copy-lane mechanism (logic across call sites and summaries) or recording an owner ruling, neither mechanical.

### Rework instructions (REJECT_AND_REWORK only)
1. **Steps 1–2 + rows (Issue 1):** land `keep_set` at the copy lane for direct/indirect/method/partial shapes with the MM87 comparison, add the four shape rows red-on-node-commit per W518-Q6, the no-redundant/no-always-copy IR pair, and a perf note for Acceptance D — or obtain and record an owner ruling/departure in `work-orders/WO-2026-518-builtins-to-tfd.md` itself (with a departure id in the record) narrowing stage 4 to the node, so the WO no longer specifies unlanded work.
2. **Q7 (Issue 2):** add `#keeps value` to the `slice_fill` entry at `builtin_registry.rs:215` in the registry's existing spelling (cf. `as_slice` at `:218`) and have the node's keep read that entry, per Q7 option (a); or strike the false comment at `facts.rs:370-373` and record why the ruling was departed from. Do not leave both statements.
3. **Acceptance C (Issue 3):** either remove the `alloc_arena_slice` call from `lower_slice_fill` (`arrays.rs:1827`) so the node fully authors the allocation, or correct the WO:204 check, `decisions/.../005:86-89`, and `structure-trend.md:616` to state that the lowering executes the node's allocation — resolving the WO's internal contradiction explicitly rather than by doc assertion.
4. **Literal-count row (Issue 4):** add a `.cases` row driving `@builtin("slice_fill")(3u32, v)` (or the direct-`fill` literal form) pinning the widened count, and note in the report that the widening pre-exists at this tip if no arm change is needed.
5. **ref_form (Issue 5):** restore operand association by pinning the tip's actual SSA names in the two `ir_contains` blocks.
6. **Docs (Issues 6–7):** correct the snapshot's counts/hashes/name-list claim (or drop the snapshot), and give the `SliceFill` fixture a `Slice` type.

### Notes for orchestrator
- The gate artifact in the record is candid about steps 1–2; the defect is merging it against a WO whose Dec-02 text still demands them, with the debt carried only in the record. Future partial landings should amend the WO (or record a departure id) in the same merge.
- Commit messages in this range (`1ebf1ee90`, `278727a7a`) assert facts the diff contradicts ("authors no allocation", "name-list entry go"); the contract that comments/commit bodies are checked against `rg` output would have caught Issues 2, 3, 6 at dispatch.
- Growth strike: none recorded against this area (`expression.rs` growth is the mandated one-variant-per-classification pattern, with the fixture censuses moved together 58→59).
