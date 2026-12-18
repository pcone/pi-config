---

**Code Review Report**

**Work Order:** WO-2026-555
**Round:** —
**Implementer:** (record in `work-orders/records/WO-2026-555.md`)
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Stage 1 funnel (`register_body`/`evict_body`, one table) | departed | Sibling-key idempotence cannot hold for genuine bodies — Issue 1 |
| Stage 2 `Declaration.start` fold | met | One field remains; walk reads `name.start` (`identity.rs` `binding()`) |
| Stage 2 anchors record own start / `start_of_expr` checked | departed | Slice reconstruction remains at synthesized-identity anchors — Issue 3 |
| Stage 3.1 one `DefinitionIdentity::of` | met | `function_identity.rs:106`, `{unit}_{local_id:016x}` |
| Stage 3.2 `definition_path` deleted/absorbed | met | No such reader; `parsed_definition_identity` delegates to `definition_identity` |
| Stage 3.3 walk `{impl #k}` arm | met | `identity.rs` `Expression::ImplBlock` arm, members in enclosing scope |
| Stage 3.4 CIFE/method copies from walk paths | met | `parameterized_impl.rs:399` `definition_identity(cife.start())`; method-table `0..0` fallback replaced by panic |
| Stage 3.5 `jit_probe` origin from datum, `Origin::Unknown` gone | departed | Unknown gone, but unregistered-define panic reachable — Issue 2 |
| Stage 3.6 nominal key keeps span text, WO-2026-226 named | met | `declarations.rs:246-255` |
| Stage 3.7 new rows | met | Present in `function_identity_tests.rs`/`identity_tests.rs` (shape caveat: Issue 1) |
| Stage 3.8 fixture/census re-pin, ordinal | met | Token/block counts preserved per census; distinct collapse 48→25 documented in `tests/test_instance_key_census.py` |
| Stage 4 deferred | met | No context `encode`; `NominalHandlerKey` hash still name-only (`function_identity.rs:159-163`) |
| Prohibition: no span/counter/`_cN` in ids | met | `_c[0-9]` in `codegen/src` = 4 hits, all test text/comments, matching the order's enumeration |
| Prohibition: one path builder / one constructor | met | `CanonicalPaths::collect`; `DefinitionIdentity::of` (struct literals only in tests) |
| Prohibition: no missing-entry fallback | met | `path_at`/identity/unit lookups panic naming the key/offset |
| Prohibition: don't create `tests/instance_ids.py` | met | File absent |
| Prohibition: no fixture moves at preparatory commits | process | Single merge diff cannot show per-commit state; not re-derived here |
| Prohibition: wildcard touch rule | met | Every baselined touched file's count falls (checked base vs tip JSON) |

### Pass 1: Spec compliance
- Spec items: FAIL — Stage 1 sibling idempotence and Stage 3.5 closure state (Issues 1–2).
- Files to modify: PASS with noted extensions — paydown files and anchor-shape refactor across `parser/`/`codegen/` are required by W555-Q1 ruling and Stage 2/Incorrect-shape changes.
- Files NOT modified: PASS — no out-of-lane feature work found; stage 4 untouched.
- Integration contract: FAIL — `register_body` sibling contract (Issue 1); probe seam contract (Issue 2).
- Invariants: one writer/remover HOLDS (`bodies` written only via `place_body`, removed only via `evict_body`; one direct `materialized_bodies.push` fallback in `register_staged_body` for unregistered tail expressions, `instantiation.rs:568`); one identity constructor HOLDS; FS16 every-anchor-records-start VIOLATED at remaining span-reconstruction anchors (Issue 3).
- Out of scope: PASS.

### Pass 2: Structural verification
- Entry point correctness: PASS — identity call sites re-derived by grep; the eleven production producers now take `fd.start()`/recorded starts or synthesized anchors, except `declarations.rs` (sanctioned).
- Report claims: UNVERIFIED by re-run (trial adaptation); record's suite claim (5738·2) is plausible against the replan's 5717 baseline plus new rows, but no output artifact was audited.
- Input validation: FAIL — Issue 1 (equality stricter than the rule it implements).
- Test surface: CONCERNS — funnel rows call `register_body` directly with hand-built `Identifier` bodies (`function_identity_tests.rs:287-300`) that lack the occurrence stamps real materializations carry; they cannot catch Issue 1.
- Recovery logic: PASS — eviction pairs body+entry, rebases indexes; walk-swap restores on `Err` (`instantiation.rs:1332-1338`).
- Build verification: trusted-output — not re-run per trial adaptation; record numbers audited for plausibility only.
- Build/Tests/Linter: UNVERIFIED (no re-run); baselines in the diff only fall.
- Unrequested changes: NONE beyond paydown/anchor-shape necessities and the two drafted carrier orders.
- Build config integrity: PASS — no build-config changes in diff.
- Probes: none run (trial adaptation). The missing probe is itself Issue 1's row: two genuine occurrence copies of one canonical instance through `resolve_instance`.

### Pass 3: Quality and correctness
- Error handling: CONCERNS — Issues 1–2 (panics on states the design must answer).
- Assumptions: Stage-4 deferral CORRECT; W555-Q5 one-site shape CORRECT (registered `docs/reviews/owner-review-wo-2026-555.md:198-221`).
- Code style: PASS.
- Architectural simplification: CONCERNS — Issue 4.
- Connascence: none new beyond Issue 1's equality coupling.
- Growth: CONCERNS — Issue 4.
- Parallel mechanisms: NONE found.
- Decision placement: PASS.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | Sibling staged-body comparison can never pass for genuine materializations. `place_body` compares whole `TypedExpression`s (`instantiation.rs:357` `if self.materialized_bodies[idx] != *incoming`), but `TypedExpression::eq` compares `kind`+`span` (`types/expression.rs:3739-3744`) and `FunctionDef`'s derived `PartialEq` includes `deferred_id`, `id`, `instance_key` (`types/expression.rs:916,922,931`). Materialization stamps all three from the occurrence id: `*id = Some(fn_id)` / `*instance_key = (fn_id, context.clone())` (`instantiation.rs:1586-1588`). Two occurrence keys of one canonical instance — the exact case `alloc_instance_symbol` answers with the first symbol expecting an idempotent revisit — therefore always "differ" and panic with `IdentityCollision`, where the base minted a `_cN` symbol and compiled. The pinning rows use synthetic `Identifier` bodies with no such stamps, so they pass while the real path cannot. | `codegen/src/typed_ast/annotator/instantiation.rs:357` |
| 2 | MEDIUM | `jit_probe` now panics on any define besides `main` with no registration, asserting "`main` is the one define no `InstanceKey` names" (`jit_probe.rs:1291,1328-1329`). But a capturing inline closure is lowered to a `fn_impl_N` define and deliberately not registered in `fns_by_id`: registration is conditioned on `caps.is_empty() \|\| env_external` (`codegen/expression/functions.rs:1076`), and the inline-callee path only caches it in `inline_fn_dedup`. The order's Stage 3.5 named exactly this closure state: keep it answerable from the datum or stop `PREMISE FALSIFIED`; neither happened. Test-only blast radius, hence MEDIUM, but a suite program with a capturing inline callee reddens the probe spuriously. | `codegen/src/jit_probe.rs:1322-1331` |
| 3 | MEDIUM | FS16/Q12 reconstruction ban survives at synthesized-identity anchors. `deferred_lambda` still anchors at a slice minimum: `let own_span = self.span_of_expr(arg.raw); … let anchor = anchor_span.start;` (`finalize_argument.rs:975,994`), and trampoline/forwarded-field identities anchor on caller `span.start` (`functions.rs:8806-8809`, `handler_install.rs:538-545`). Likewise `root_unit` classifies walk roots by `self.span_of_expr(expr).start` (`instantiation.rs:2275-2276`). Paths come out right in traced cases because scope-stack/memo logic dominates, but the byte is reconstructed, not the node's recorded start — the rg acceptance check passes on spelling only. | `codegen/src/typed_ast/annotator/functions/finalize_argument.rs:975` |
| 4 | MEDIUM | Growth: `instantiation.rs` 1853→2343 lines (+466 counted funnel) and `function_identity_tests.rs` →1624 lines. Already booked as two strikes on the closed "Registered identity bodies" register row with carrier orders drafted in this landing (`WO-identity-body-table-module.md`, `WO-identity-test-modules.md`); carriers have not landed, so per the refusal rule this is recorded debt, not paid debt. | `codegen/src/typed_ast/annotator/instantiation.rs:244-700` |
| 5 | LOW | Doc drift: landed order text still specifies `IdentityCollision { id, first, second }` naming both sites (`WO-2026-555…md:312`) against the W555-Q5 one-site ruling the code implements; `NominalHandlerKey`'s comment names "WO-2026-520 A3" as carrier where the order names WO-2026-226 (`function_identity.rs:149-151`). | `work-orders/WO-2026-555-identity-funnel-and-canonical-path-repin.md:312` |

### Verdict rationale
The constructor, walk, census re-pin, and paydown are sound and thoroughly pinned, but the funnel's sibling-idempotence arm is wrong by construction for real bodies (Issue 1, unmitigated — no row stages two genuine occurrence copies), and the `jit_probe` deletion trades a wrong answer for a panic on a state the order explicitly reserved (Issue 2). Issue 3 is a letter-vs-spirit spec gap with no wrong path demonstrated; Issue 4 is registered debt with drafted carriers, which the orchestrator may accept explicitly but which does not by itself offset Issues 1–2.

### Re-review required
yes — Issue 1's fix touches the funnel's comparison semantics and needs a genuine-path row.

### Rework instructions (REJECT_AND_REWORK only)
1. **Issue 1** (`instantiation.rs:357`): make the sibling comparison occurrence-blind — normalize or ignore `id`/`deferred_id`/`instance_key` (and span) on both bodies before comparing, or, where both are staged, compare definition+context and treat equal-definition staged siblings as the same registration. Add a row that materializes one canonical instance under two occurrence ids through the real `resolve_instance`/materialize path (not hand-built bodies) and asserts one symbol, no panic, one emitted body. Keep the differing-body rows red under the old `!=`.
2. **Issue 2** (`jit_probe.rs:1316-1335`): either register inline-closure `fn_impl` defines in the probe producer datum (`fns_by_id` or the inline dedup table) so they classify by unit, or restore a named, documented closure origin citing the design state. Correct or delete the "`main` is the one define" claim; add a row with a capturing inline callee.
3. **Issue 3**: route `deferred_lambda`, trampoline, and forwarded-field anchors through `start_of_expr`/`recorded_start()` with the receiver-source fallback only where no start is recorded; make `root_unit` read the root's recorded start. If a site provably has no recorded start, say so in the report/orchestrator note rather than reconstructing silently.
4. **Issue 4**: land the body-table extraction carrier before merge, or record an explicit owner acceptance of the two strikes in the landing record.

### Notes for orchestrator
- Growth strike already on the register (Issue 4) — route to the two carrier orders regardless of verdict.
- The census/wildcard/prohibition rg rows in the order verify exactly as written at the tip; the funnel rows' synthetic bodies are the recurring pattern to watch in this area (test surface vs real entry-point shapes).
- build_verification: trusted-output (record claims only; not re-run per trial adaptation).
