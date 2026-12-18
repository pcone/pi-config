**Code Review Report**

**Work Order:** WO-2026-555
**Round:** n/a (landed merge review)
**Implementer:** subagent-c98a89a7 / subagent-e6424264 / subagent-f5d239ec (per record)
**Verdict:** APPROVED_WITH_NOTES

### Order items (from `work-orders/WO-2026-555-identity-funnel-and-canonical-path-repin.md`)

| item | status | evidence |
|---|---|---|
| Change 1: `DefinitionIdentity::of(path)` one constructor, walk path is the only source, no fallback | met | `types/function_identity.rs:104-109`; `instantiation.rs:2156-2161`; `identity.rs:353-361` |
| Change 2: `definition_path` deleted / absorbed | met | no `fn definition_path` left under `codegen/src` |
| Change 3: walk gains `ImplBlock` `{impl #k}` arm, members in enclosing scope | met | `identity.rs:661-669`; rows `identity_tests.rs:710`, `:741` |
| Change 4: CIFE/method copies take walk identities (no `0..0`, no `span_of_expr`) | met | `parameterized_impl.rs:399`; `impl_block.rs:1676`; `method_table.rs:8378` |
| Change 5: `jit_probe` origin from definition unit; `Origin::Unknown`/`instance_symbol_offset` gone | met | `jit_probe.rs:332-365`, `:1288-1328`; `rg Origin::Unknown`=0, `rg instance_symbol_offset`=0 |
| Change 6: nominal declaration key keeps span text, carrier named | met | `declarations.rs:226-255` doc names WO-2026-226 |
| Change 7: stage-3 rows added/re-pinned | met | `function_identity_tests.rs:167`; `identity_tests.rs:710,741`; jit rows at `jit_probe.rs:2267-2353` (renamed to unit semantics per W555-Q2 replan) |
| Change 8: fixture + census re-pin, ordinal | met | `tests/test_instance_key_census.py:56-113`; 10 fixture files token-only except authorised rows |
| Preparatory Stage 1: one registered-body table, one writer/remover, `ho_threaded` folded, `retained_names` gone | met | `mod.rs:376-423`; `instantiation.rs:297-590`; `rg` shows `self.bodies` mutated only in `place_body`/`evict_body` (`:465,:498`) and `materialized_bodies` only `:423,:524,:568` |
| Preparatory Stage 2: `Declaration.start` folds into `name.start`; parser-recorded starts through per-kind constructors; `start_of_expr` reads own start | met | `parser/src/ast/leaves/mod.rs:590-608` (no `start` field); `parser/src/ast/expression.rs:88-145`; `span_helpers.rs:67-68` |
| Stage 4: deferred, not implemented | met | `_c[0-9]` loop remains (`instantiation.rs:2332-2354`, `:2060-2067`); W520-Q15 recorded in record note |
| Prohibition: no span/counter in definition id or context encoding; no new suffix site | met | `identity.rs:130-133` hashes segments only; only pre-existing suffix loops remain; nominal span key carried per author's choice |
| Prohibition: one path builder, one identity constructor, no second type-side builder | met | `CanonicalPath::new` only at `identity.rs:545`; `DefinitionIdentity::of` only constructor; `merged`/`factory` ruled builders |
| Prohibition: no fallback on identity table (`unwrap_or_default`, finalized flag) | met | `rg unwrap_or_default` on identity/instantiation/jit = only test code (`jit_probe.rs:1661`) |
| Prohibition: `tests/instance_ids.py` untouched (does not exist) | met | `ls` shows absent |
| Prohibition: no Order B work | met | occurrence/bands untouched |
| Prohibition: preparatory commits move no fixture byte | met (recorded) | record round-2/3: `git diff 9bb72db6e --name-only -- tests/` empty; fixtures only in re-pin/paydown commits |
| Prohibition: baselined files pay the touch rule | met (audited output) | round-4/5 record: `TFD_SEAL=1` wildcard 897=897, warnings 1,270=1,270, comment-owner 17=17, comment-id 0, docs valid |
| Acceptance: suite green except two registered host rows; codegen lib green; three gates green | met (trusted output) | round-5 record; rebased run at `349c03a58`; branch tip differs from reviewed `afb02e90b` only in 3 doc/record files (`git diff --stat afb02e90b 7efba87d1^2`) |
| Acceptance: rg checks | met | reproduced below |
| Acceptance: rows green with per-row revert shown | met (audited) | record completion tables list mutation→row; review-tests re-ran 11 |
| Stop clauses | none triggered | no `PREMISE FALSIFIED`/`PLAN MISMATCH`; 4a landed inside landing |
| Replan 4a: every anchor kind records its own start, descent deleted | met | `parser/src/parser/expressions/operator.rs:2899+` uses `own_start()` via constructors; `span_helpers.rs:67-68`; `recorded_start` covers all but `Import`/`TupleDestructure` (`expression.rs:126`) |

### Pass 1: Spec compliance
- Spec items: **PASS** — stages 1–3 and 4a present; one LOW documentation discrepancy in the order text itself (Issue 1).
- Files to modify: **PASS** — code changes are within the Lane (`codegen/src/typed_ast/`, `jit_probe.rs`, `parser` AST/start, fixtures/census) plus docs/record/process files.
- Files NOT modified: **PASS** — `tests/instance_ids.py` absent; no Order B files touched.
- Integration contract: **PASS** — `DefinitionIdentity`, `CanonicalPaths`, `BodySlot`/`RegisteredBody`, `Origin` interfaces match the order/rulings (W555-Q2, W555-Q5).
- Invariants: **HOLDS** — definition id hash of path segments alone (`identity.rs:130-133`); unit kept beside id and read from definition identity in `jit_probe` (`jit_probe.rs:341-358`); two-body rule seated at symbol (`instantiation.rs:332-360`); registered-body writer/remover single (`instantiation.rs:465,498`); one anchor byte per definition start (`identity.rs:401-406` panics on duplicate).
- Out of scope: **PASS** — no Order B, no stage 4 suffix deletion, no new public syntax/stdlib surface.

### Pass 2: Structural verification
- Entry point correctness: **PASS** — `definition_identity`/`parsed_definition_identity`/`synthesized_definition_identity` call sites all use recorded starts (`annotation.rs:627,765`; `functions.rs:1585,8806`; `impl_block.rs:1676`; `parameterized_impl.rs:399`; `handler_install.rs:538`; `finalize_argument.rs:997`).
- Report claims:
  - `instance_symbol_offset` → 0 (REPRODUCED).
  - `Origin::Unknown` in `jit_probe.rs` → 0 (REPRODUCED).
  - `DefinitionStart::at(self.span_of_expr` → 0 (REPRODUCED).
  - `_c[0-9]` → 4 hits, all test text (`function_identity_tests.rs:186,255,268`, `identity_tests.rs:650`) (REPRODUCED).
  - `Declaration.start` → 0; declaration carries name/type_ann/is_nominal/nominal_rhs/is_def only (REPRODUCED, `parser/src/ast/leaves/mod.rs:590-608`).
  - One builder / one identity constructor / one body writer+remover: REPRODUCED (`identity.rs:545`; `function_identity.rs:104`; `instantiation.rs:465,498`).
- Input validation: **PASS** — parser covers all 39 `Expression` variants in `recorded_start` (`expression.rs:88-126`) with explicit `None` only for statement-only `Import`/`TupleDestructure`; `Construct::of` exhaustive (`annotation_asserts.rs:29-86`); `Factory` type checked at registration (`capability_surface.rs:66-86`), making `takes_policy` panic unreachable for valid programs.
- Test surface: **PASS** — rows include real annotation entry points (`with_stdlib`, `row_plan`, `parser::parse_source`) plus direct funnel unit rows; no internal-helper-only concern beyond `review-tests`' seat.
- Recovery logic: **N/A** — no new retry/recovery path; eviction un-reserves failed materializations and drain panics on an unfilled reservation (`instantiation.rs:585-599`).
- Build verification: trusted-output — trial rules prohibit building/running tests; audited record gates and verified `afb02e90b..7efba87d1^2` diff is 3 doc/record files only.
- Build: **PASS** (audited record).
- Tests: **PASS** (audited record: `cargo test -p codegen --lib` 820/0/7; language suite 5,738 · 2 registered host · 1 nyi-passed; parser 176/0).
- Linter: **PASS** (audited `TFD_SEAL=1` gates: wildcard 897=897, warnings 1,270=1,270, comment-owner 17=17, comment-id 0, docs valid).
- Unrequested changes: process/doc files added by dispatcher (`work-orders/WO-identity-body-table-module.md`, `WO-identity-test-modules.md`, `docs/**`, record); no source changes beyond order scope.
- Build config integrity: **PASS** — no Cargo/build config diff.
- Probes: none run (trial adaptation forbids building/running tests; behaviour is pinned by the census, fixture re-pin, and record mutation table). Not scored as a finding under the trial rules.

### Pass 3: Quality and correctness
- Error handling: **PASS** — collision panics name the site/path, key, symbol and differing body/kind (`identity.rs:213-236`, `:270-292`); missing walk path/identity panics name the offset/key (`identity.rs:353-361`, `instantiation.rs:621-634`).
- Assumptions: **CORRECT** — `FunctionDef` ty is `ResolvedType::Function` (`resolved_type/mod.rs:1959-1964`); `Factory` binding type function-checked at registration; module `materialized` is empty so `Delivered` never meets `Staged` on the same key (`stdlib_front_end.rs:358-369`).
- Code style: **PASS** — naming/docs follow surrounding conventions; wildcard paydowns use the exhaustive/assert shape W555-Q1 ordered.
- Architectural simplification: **CONCERNS (LOW)** — `CapabilityHandlerKind::Factory` still carries only `binding_ty`, forcing three assertions rather than a total type; disclosed with carrier `WO-identity-body-table-module`.
- Connascence: **CONCERNS (LOW)** — `BodySlot` states are enumerated twice (`annotator/mod.rs:417-422` and `instantiation.rs:378-385`), compiler-forced but duplicated; disclosed with carrier `WO-identity-body-table-module`.
- Growth: **PASS** — no large-file growth on the touched path beyond the new funnel/anchors; growth snapshot record updated with per-file counts.
- Parallel mechanisms: **NONE** — `Construct` is a distinct classification (binding/call/definition/block) with no existing peer found; walk reuses `for_each_child`.
- Decision placement: **PASS** — starts are parser data; walk/annotator read recorded starts rather than re-deriving from slices.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | The work order's Stage-1 text still says `register_body` "raises `IdentityCollision { id, first, second }` naming both `DefinitionSite`s", contradicting ruling W555-Q5 ("one site plus both bodies") which says the order's `:312-314` is rewritten in the landing. Code correctly implements the ruling (`IdentityCollision { site, first, second }`, `identity.rs:165-177`); the spec text was left stale. | `work-orders/WO-2026-555-identity-funnel-and-canonical-path-repin.md:312-314` |
| 2 | LOW | `materialize_ho_threaded_callee`'s retained suffix loop increments `suffix` and formats only when `suffix > 1`, so the first collision yields `_2` rather than `_1` (`suffix += 1; if suffix > 1 { symbol = format!(... suffix) }`). Pre-existing, unchanged by this landing, and explicitly left to stage 4 by W520-Q15 and the reworded `_c[0-9]` acceptance row; successor owns the deletion. | `codegen/src/typed_ast/annotator/instantiation.rs:2060-2067` |
| 3 | LOW | The three body-less `BodySlot` states are enumerated twice: `BodySlot::staged` and the `BodySlot → BodyElsewhere` match. Adding a state would require editing both; disclosed in round 5 and named for carrier `WO-identity-body-table-module` (which moves both). | `codegen/src/typed_ast/annotator/mod.rs:417-422`, `codegen/src/typed_ast/annotator/instantiation.rs:378-385` |
| 4 | LOW | `CapabilityHandlerKind::Factory` carries no `params`/`ret`, so `takes_policy`, `handler_ty` and `bootstrap_handler_value` each assert the function-type invariant via panic rather than being total. Registration refuses non-function factories (`capability_surface.rs:66-86`), so the panics are unreachable; disclosed, carrier `WO-identity-body-table-module` neighbour work. | `codegen/src/typed_ast/annotator/capability_bootstrap.rs:33-47` (also `:26`, `:314`, `:419`) |

### Verdict rationale
The landing implements stages 1–3 plus the stage-4a anchor completeness rework against the order and the four owner rulings (W555-Q1/Q2/Q5, W520-Q11/Q12/Q14/FS16), with the funnel having one writer and one remover, the definition key derived solely from the canonical path, and the re-pin pinned by the census and fixture rows. Every `rg` acceptance check I re-derived reproduces, and the final code state matches the round-5-reviewed commit (only docs/record differ). All four remaining findings are LOW: one stale sentence in the work order's own Stage-1 text, one pre-existing suffix quirk whose deletion is explicitly owned by stage 4 (W520-Q15), and two recorded LOWs already carried by `WO-identity-body-table-module`.

### Re-review required
no — remaining items are notes/records or already-owned carriers.

### Notes for orchestrator
- The re-pin consolidates the prelude's show instance symbol, so `tests/fixtures/stdlib_import_memo.cases` dump-comptime now legitimately shows two identical `let __inst_prelude_3a93b3ab5298a194_6f313715c2e6faa5` declarations (previously `user_…` and `stdlib_<module>_…`); codegen dedups by symbol and the suite is green. Worth remembering if a later landing changes duplicate-`Declare` handling.
- Growth/refactor register: `BodySlot`/`BodyElsewhere` duplicate state list and `CapabilityHandlerKind::Factory` non-total readers are queued under `WO-identity-body-table-module` (new carrier work order present in the merge, along with `WO-identity-test-modules`).
