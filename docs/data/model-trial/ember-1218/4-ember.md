**Code Review Report**

**Work Order:** WO-2026-548, stage R3c
**Round:** blind (landing `a465554`)
**Verdict:** REJECT_AND_REWORK

### Order items

| item | status | evidence |
|---|---|---|
| Change R3c — resolving position requires the instance's row (call and pass-to-open-parameter) | departed | registered returns charge (`instantiation.rs:320,539`); the eviction return does not — Issue 1 |
| Change R3c — every other mention keeps its row in its type (q01, r05) | met | `capability.cases:2512,2525` flipped to real rejections |
| Change R3c / Acceptance — u02 flips | departed | D6; row still `\| nyi` — Issue 2 |
| Acceptance — h4/h5/h11, x1, r3 (earlier stages) | met (prior landings, untouched) | not in this diff |
| Stop clause (REFACTOR FIRST if R5 needs a split) | met | not triggered; no template-substitution change |
| Out of scope (R3d–R8 mechanisms, new syntax/surface) | met | no stdlib/parser changes in diff |

### Pass 1: Spec compliance
- Spec items: FAIL — Issues 1–2. Files modified match the stage (annotator funnel + tests, docs, baselines, fixture, record, new review file); no build-config or stdlib files touched.
- Invariants: handler-op-body exception grounded in A143 via `op_body_served_effect` (`instantiation.rs:603-607,634-640`) — HOLDS for registered returns. Recursion-group early branch (`:588-591`) unchanged from R3b — HOLDS. "Every position that resolves an instance" (docs) — VIOLATED, Issue 1.
- Registry ids cited (A141, A143, TH3) resolve in `docs/reviews/`; W548-Q1 exists but is `open`, unruled (`docs/reviews/owner-review-wo-2026-548.md:18`).

### Pass 2: Structural verification
- Entry points: `take_resolved_instance` has exactly 2 production callers (`instantiation.rs:320,539`); `rg 'take_instance_record' codegen/src` → 0. But `resolve_instance` has two further returns that never reach it (forward-ref `:285`, eviction `:503`) — see Issue 1.
- Report claims: snapshot growth arithmetic re-derived from `git diff --numstat a465554^1 a465554` → 143/33 over the named files, `instantiation.rs` 62/21, baselines 8→6 and 12→11 — REPRODUCED. Snapshot's `rg → 3` claim — DIFFERS (Issue 3).
- Build verification: trusted-output not applicable (blind review, no report; per trial adaptation nothing was built or run). Baselines in the diff are consistent with the claimed falls; seal outcome itself unverified here.
- Probes: not run (trial adaptation). Issue 1 is stated as reasoning over `instantiation.rs:467,503,539` with the distinguishing program in the rework instructions; no landed row covers it.

### Pass 3: Quality and correctness
- Error handling: PASS — panic-not-fallback for non-function registrations (`:595-601`) and missing deferred entries (`:636-639`), both pinned by new `#[should_panic]` rows (`panics.rs:118-160`).
- Assumptions: "registration `effects` is the instance row" — CORRECT per `resolved_type/mod.rs:365-371` (declared or inferred). `is_handler_op_body` expect — safe at current callers, all of which gate on a deferred entry.
- Growth: `instantiation.rs` +41 net in a ~2,056-line file; below RP5 bound, snapshot books no strike. Noted for the register only.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | HIGH | **Eviction return bypasses the row charge and the record join.** A fresh resolution that is capturing or scope-lost returns the inline body before the funnel runs, so a template defined inside a function (force-evicted: `method_scope_lost = entry.in_function_def \|\| …`, `instantiation.rs:928`; branch at `:467`) passed as a value to a concrete callee's open parameter is never charged at the pass site — the exact route R3c exists to close. The pass route is `maybe_monomorphize_arg` (`functions.rs:7283-7298`) called from `finish_call_arguments` (`finalize_argument.rs:799`); the evicted concrete `FunctionDef` then passes the 011 check (`arg_resolves_to_concrete_fn`, `functions.rs:7509-7511`) whose type carries the row nobody required, and the enclosing instance's frame/record never collects the effect (join also skipped). The new docs state the opposite of the code: "required at every position that resolves an instance" (`docs/design/algebraic-effects.md:1094`, `docs/glossary.md:1002-1004`). | `instantiation.rs:467,503` vs `:539` |
| 2 | HIGH | **Acceptance row u02 unmet; departure D6 rests on an unanswered owner question.** The order's § Change R3c and § Acceptance name u02 among the rows R3c flips; the landing leaves it `\| nyi` (`capability.cases:2545`) and registers W548-Q1, still `open`/`ruled: —` at the tip. A brief's licence to stop half 2 cannot narrow an acceptance row. | `capability.cases:2545`; `owner-review-wo-2026-548.md:18` |
| 3 | LOW | **Snapshot's funnel claim is false at the tip.** "`rg -n 'take_resolved_instance\(' codegen/src` → 3" — the landed tree gives 5 (the two panic rows at `panics.rs:126,155`); "both `resolve_instance` returns" also omits the forward-ref and eviction returns (Issue 1). The record's count-correction note acknowledges 5, but the landed snapshot was not corrected. | `docs/investigations/structure-trend.md:569-571` |
| 4 | LOW | **Concrete-body assert may be stronger than the caller guarantees (unverified).** `apply_h1_state_threading`'s closure previously declined (`return None`) for a non-`Concrete` body; it now panics. Reachability rests on `annotate_function_def` never returning a `Deferred` body on the materialization path (`instantiation.rs:1244` sole caller) — plausible, but no row pins panic-vs-decline, and the snapshot's "already asserts it" covers `FunctionDef`, not `Concrete`. | `instantiation.rs:1396-1401` |

Issue 1 snippet (`instantiation.rs:496-503`, funnel at `:539`):

```rust
let assign = self.body_table.evict_body(&key)
    .expect("a staged body is what the scope-lost arm evicts");
let fn_def = if let TypedExpressionKind::Assign { value, .. } = &assign.kind {
    (**value).clone()
} else {
    unreachable!("materialized body must be an Assign")
};
return Ok(fn_def);   // ← exits before take_resolved_instance at :539
```

### Verdict rationale
The funnel itself is well-placed — one rule, A143 exception over an existing fact, no fallback — and the two flipped rows are the right shape. But the eviction return is a third fresh-resolution exit that skips both halves of the funnel, leaving the pass-as-value route open for in-function templates, which is the bug class this stage targets; and u02 remains an unruled departure against the order's acceptance list. Either alone blocks acceptance under the approval bar (a retained path giving a known wrong value in the targeted bug class; a finding needing an owner ruling).

### Re-review required
yes — the eviction fix changes when the row is charged (logic, interacts with call-site charging) and needs a row that separates it.

### Rework instructions
1. **Eviction arm (Issue 1).** Charge in the eviction arm before `return Ok(fn_def)` (`instantiation.rs:503`): run `take_resolved_instance(&key, &symbol, &fn_ty, &record, &span)?` there too (the call-site finalization re-requiring the same row is idempotent), or restructure so eviction falls through the funnel. Add a row beside `capability.cases:2512`: an effectful template defined *inside* a function, passed to a concrete callee's open parameter beside an explicit `main` (or inside a `~[]` consumer), expecting the unhandled-effect rejection at the pass site — e.g. `let ap = (g: (i32) -> i32, v: i32) => g(v); let outer = () => { let f = (n: i32) => { print 6; n }; ap(f, 3) }; let x = outer();` with `let main = () ~[Console] => { print 1 };`. Show it red with the charge removed from the eviction arm alone. Correct the "every position" sentences (`algebraic-effects.md:1094`, `glossary.md:1002`) or make them true.
2. **u02 (Issue 2).** Owner question for the orchestrator, to record before re-merge: does W548-Q1's recommendation stand (u02 moves to R3d's acceptance, amending the order), or does R3c keep the row and stay partial? Until ruled, this stage cannot be approved as complete against § Acceptance.
3. **Snapshot (Issue 3).** Correct `structure-trend.md:569-571` to the production-scoped count (definition + 2 production callers; 5 including test callers) and drop the "both returns" phrasing.
4. **Issue 4.** Either cite why `Deferred` is unreachable at `:1401` (the annotation path that guarantees `Concrete`) in the constant's doc, or restore the decline for that arm.
