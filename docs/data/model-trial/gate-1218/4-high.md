**Code Review Report**

**Work Order:** WO-2026-548 (R3c)
**Implementer:** subagent-f7f18c58 / subagent-ece463c6 (branch rework)
**Verdict:** **REJECT_AND_REWORK**

### Order items

| item | status | evidence |
|---|---|---|
| Change R3c — resolving position requires the instance row | departed | Row loop added at `instantiation.rs:609-612`, but state-threaded instances lose their effects before the check (Issue 2) |
| Change R3c — every other mention keeps row in type (q01, r05, u02) | departed | q01/r05 flipped; u02 stays `nyi` (Issue 1, record D6) |
| Prohibition — no fourth `InstantiationContext` component | met | diff adds no constructor/field |
| Acceptance — q01, r05 flip | met | `capability.cases:2512`, `:2525` real rejections |
| Acceptance — u02 flips | departed | D6; `capability.cases:2545` still `| nyi | reject`; W548-Q1 open |
| Out of scope — R3d/R3e/R4/R5 not widened | met | no closure-row refactor or new mechanism |

### Pass 1: Spec compliance

- **Change R3c** — FAIL: the new funnel requires `ResolvedType::Function.effects`, but state-threaded instance types are replaced with an effects-empty type before the funnel reads them (Issue 2).
- **Acceptance** — FAIL: u02 is an explicit R3c acceptance row (`work-orders/WO-2026-548-rows-are-instance-properties.md:91`, `:105`) and remains `| nyi | reject`; the departure is recorded as D6 and the question registered as open W548-Q1 (Issue 1).
- **Prohibitions / out-of-scope / integration contract** — PASS; no new `InstantiationContext` component, no R3d/R3e widening, doc links updated.

### Pass 2: Structural verification

- Entry points: rows exercise the compiler driver; the two new `panics.rs` tests drive the real `take_resolved_instance` funnel from its descendant module.
- Row check: `take_resolved_instance` (`instantiation.rs:586-630`) is called at both returns (`:320`, `:539`), and the op-body exception is grounded in `op_body_served_effect`.
- Build/tests: not run in this trial, per trial adaptation; record output audited only. Baseline diffs match the claimed per-file falls (`instantiation.rs` wildcard `8→6`, warnings `12→11`; actual tree sums `882→880` / `1,230→1,229`, not the snapshot's branch-relative `884→882` — see Issue 3).

### Pass 3: Quality and correctness

- Error handling: unhandled effects propagate through `require_effect`; new panics carry informative messages and both are pinned by `#[should_panic]` rows.
- Architectural simplification / parallel mechanisms: PASS — one funnel, no second rule; the op-body exception reuses `op_body_served_effect`.
- Growth: no new strike; snapshot arithmetic is broadly right but contains stale/wrong claims (Issue 3).

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | **HIGH** | **R3c acceptance row u02 is unmet and the landing is a recorded departure.** The work order says `q01, r05, u02` flip in R3c, but `pure_row_function_calling_a_closure_over_a_callback_is_rejected` is still `| nyi | reject`, and the carrier question is only an open registry row, not a ruling. Training code cannot approve past an unresolved owner question. | `work-orders/WO-2026-548-rows-are-instance-properties.md:105`; `tests/fixtures/capability.cases:2545` (`# --- test: pure_row_function_calling_a_closure_over_a_callback_is_rejected | nyi | reject ---`); `docs/reviews/owner-review-wo-2026-548.md:18` (`question-state ... open ... ruled —`) |
| 2 | **HIGH** | **State-threaded instances bypass the new row requirement.** `resolve_instance` calls `apply_h1_state_threading` at `:1244` and then reads `let fn_ty = monomorphized.ty().clone();` at `:1254`. When threading fires, `ho_threaded_fn_ty` replaces the type with `effects: Arc::from([])` (`:1538`), and the same empty row is stored in `register_body_type` and returned by the cache-hit arm (`:311-320`). Both paths then pass that empty type to `take_resolved_instance` (`:539`, `:320`), whose row loop at `:609-612` therefore charges nothing. A state-threaded instance that also uses an unhandled effect (declared or inferred alongside a stateful handler op) can be passed to an open parameter and escape the R3c check entirely — the exact bug class the work order targets. Reasoned from code (not executed): the transform comment itself says state threading "is a shape transform, not an effect change" (`:1524-1526`), yet it discards the row. | `codegen/src/typed_ast/annotator/instantiation.rs:1244-1254`, `:1488-1511`, `:1538`, `:539`, `:609-612` |
| 3 | **LOW** | **Structure-trend snapshot has false count claims at the landed tip.** It names `20c9f3669` as the "one chunk landing" with 143/33 growth, but that commit's own diff is 71/24; the 143/33 is the whole branch/merge diff. It also states `rg -n 'take_resolved_instance\(' codegen/src` → 3, but at this tip there are 5 hits (the two new `panics.rs` test callers were acknowledged in the record's later count-correction note, not in the snapshot). It says `panics.rs` adds "(three no-answer rows)" while the diff adds two tests. | `docs/investigations/structure-trend.md:544`, `:554`, `:570-571`; cf. `codegen/src/typed_ast/annotator/function_identity_tests/panics.rs:126`, `:155` |
| 4 | **LOW** | **Landed record's last completion entry still reads partial/incomplete and says no owner ask was registered.** Later append-only notes document the rework and W548-Q1, but the record as merged contains no post-rework completion entry; the only `status:` line visible is `status: partial ... rework not started`. | `work-orders/records/WO-2026-548.md:1485` (`**status:** partial — ... rework not started`), `:1487` (`**owner_asks:** none`) vs `docs/reviews/owner-review-wo-2026-548.md:18` |

### Verdict rationale

The shared funnel is correctly placed and the two q01/r05 rows plus the op-body-pinned behavior are sound, and the ratchet toll is now paid. Two HIGH findings block acceptance: the work order's own acceptance row u02 is still unimplemented and rests on an unanswered owner question (W548-Q1), and state-threaded instances erase their effect row before the new check, leaving a value-pass route that skips the check in the exact bug class this order targets.

### Re-review required

**yes** — the state-threading fix is a logic change touching type construction/registration/row checking, and u02 needs an owner ruling (or a work-order amendment) before this can land.

### Rework instructions

1. **State-threading row (Issue 2).** Preserve the instance's effect row across `apply_h1_state_threading` (or capture the pre-transform `monomorphized.ty()` row and pass/register it separately from the threaded call signature), so both the fresh (`instantiation.rs:539`) and cache-hit (`:320`) `take_resolved_instance` calls charge the instance's actual row for state-threaded instances. Add a probe/row for a stateful-handler callee that also uses an unhandled effect and is passed to an open parameter.
2. **u02 / W548-Q1 (Issue 1).** Put the question to the owner: does `capability/pure_row_function_calling_a_closure_over_a_callback_is_rejected` move to R3d's acceptance, or must R3c carry it? Until the row is answered, this landing cannot claim R3c acceptance complete; if the owner moves it, amend the work order/record accordingly.
3. **Snapshot/record (Issues 3–4).** Correct `structure-trend.md`'s cited sha/counts and `rg` count, and append a post-rework completion entry to the record reflecting the landed state and W548-Q1.

### Notes for orchestrator

- Build/test execution was skipped per the trial adaptation; the record's build/test output was audited only, not re-run.
- The new `panics.rs` rows use the private funnel from the descendant module and correctly assert both panic messages.
- The snapshot's absolute census numbers are branch-base-relative (base `5802db725`), while the actual merge base already carries concurrent baseline falls; avoid quoting them as the merge tree's absolute counts.
