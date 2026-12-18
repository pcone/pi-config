**Code Review Report**

**Work Order:** WO-2026-517 § R2, steps 1–3 only (steps 4–5 are later commits, not in this diff)
**Round:** blind (single pass over `git diff 358ba57^1 358ba57`)
**Implementer:** subagent-669ec6d9-79ca-4d8c-a534-a89f37f20eb8 (+ review-fix commits on the branch)
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| R2 step 1 (trace loses nothing: `?`-escape count + `known_values`/fn-body registrations) | met | `PassSnapshot::take/trace_after` + count truncation and name removal in `discard_traces`, `finalize_argument.rs:1493-1615`; escapes are a count (was bool). See Issue 1 for the one documented residual. |
| R2 step 2 (one `decide_deferral_at_slot`, five holding sites) | met | Exactly the five census sites changed at the tip (`Agreed` :354, `CallHead` :404, `MethodArgHead` :430, `DynMethod` :578, `StatefulEffectOp` :592); the recursive synthesized-lambda call now exists once, inside `decide_deferral_at_slot` :880-925. Non-holding sites correctly call the X-only `annotate_raw_argument`. |
| R2 step 3 (exhaustive shape classification, no `_` arm) | met | `deferral_shape_of` :1685-1756 lists every `Expression` variant by name; `Function` = lambda literal / `Use` bound to a function type (via reused `arg_acceptance::is_function`, made `pub` at `arg_acceptance.rs:308`), `Literal` only at a parameter that *is* one zero-parameter function type (union exclusion at :1663-1665 is what the step's own pinning rows `:60/:70/:80` require), everything else `Residual`. Unit test at :1768-1831. |
| Prohibition: `arg_conversion` stays the one spelling | met | `binding_is_function` :936-939 calls `is_function` rather than restating it; the shape test decides only *whether the pass runs*, and the Literal arm's fit is still settled by the recursive `arg_conversion` + site check. |
| Prohibition: no receiver deferral, `instances.rs` Deferring arm unreachable | met | Diff touches neither `MethodReceiver`/`StepReceiver` nor `instances.rs`. |
| Prohibition: `discard_traces` only at step-1 sites | met | Re-derived by grep: definition + two callers (`release_as_deferred`, `discard_held`), all in `finalize_argument.rs`. |
| Acceptance: steps 1–3 change no row | met (trusted output) | No `tests/` change in the diff; record brief reports both fixture files and the filtered suite green at the step-3 tip. |

### Pass 1: Spec compliance
PASS overall. Files touched are exactly `finalize_argument.rs`, `arg_acceptance.rs` (one visibility change), and the WO record — all sanctioned. No build-config, codegen, or syntax changes. Spot-checked digest citations: `compiler_dispatched_kind` (`declarations.rs:56`) and `is_function`'s doc both check out.

### Pass 2: Structural verification (brief)
- Entry points: all five `decide_deferral_at_slot` call sites verified against the base call list — no site that previously held/classified was missed, and none gained hold behaviour.
- Report claims (re-derived by grep): `discard_traces` sites ✓; `fn arg_conversion` one definition ✓; no `retry|spawn|io` literals added ✓; no `_` match arm added ✓.
- Build verification: trusted-output — per trial adaptation no builds/tests were run; the record's step-3-tip output (cargo test codegen 860 passed, filtered suite 303 passed, both ratchets and gates pass) is internally consistent with the tree, and `git status` is clean at the merge commit.
- Probes: none executed (trial adaptation). The two behavioural probes below are stated as file:line reasoning.

### Pass 3: Quality and correctness (brief)
Error handling, style, decision placement: PASS — the trace asserts fail hard at the point of loss (`discard_traces` :1157-1195) rather than silently skipping, matching the file's convention. Growth: `finalize_argument.rs` grows ~390 net lines (1397→1831), but the bulk is the mandated exhaustive variant listing, the snapshot machinery step 1 requires, and a 63-line unit test; no extraction would have taken this instead. Connascence: none new.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Step 1's trace is additions-only, so its heading claim overstates it. A discarded pass that *replaces* or *deletes* a caller-frame entry is not restored: `PassSnapshot` records only key sets (`finalize_argument.rs:1533-1546`), and `reseed_known_value` overwrites/removes in the caller's last frame (`expressions/known_values.rs:323-325`, insert at :355-357). Concrete divergence from the twin: `twice(n := 5)` with `n` known as 3 in the caller defers, the discard leaves `known_values[n] = 5`, and a later fold of `n` sees 5; the twin `twice(() => n := 5)` annotates the reshadow in the lambda's own frame and leaves the caller at 3. The in-tree doc admits this (`finalize_argument.rs:1497-1503`: "A caller-frame entry the pass *replaces* is not restored"). Pre-existing at the base (the old trace removed no names at all) and not enumerated in step 1's text, which names only the escape count and registrations — hence LOW, but the step heading "The trace loses nothing" should not be quoted as established; restoring replaced values (snapshot `name → old value`, not just keys) is the small follow-up if step 4's lifting widens the discard path. | `finalize_argument.rs:1497-1503`, `:1601-1615`; `expressions/known_values.rs:323` |
| 2 | LOW | Step 3 changes one diagnostic: a literal whose codomain cannot take it (e.g. `"s"` at `() -> i32`) now reports `expected () -> i32, found () -> String`, because the Literal arm (`finalize_argument.rs:894-900`) synthesizes the lambda unconditionally and the recursive classify rejects as identity, leaving the site check to name the lambda's type. The base reported `found String`. This is twin-consistent (FS4) and implied by step 3's own "Literal → defer" text, and no green row pins the old text — but it is a behaviour change inside a step labelled behaviour-preserving, and it should be named as such in the landing record rather than only in the implementer's report. | `finalize_argument.rs:894-900` |
| 3 | LOW | The new name-removal mechanism has no pinning row, and the step-3 unit test asserts ~22 source shapes rather than every variant family the census wording ("each row's classification is asserted") suggests — e.g. `Tuple`, `RangeLiteral`, `NamedFieldLiteral` roots have no case at `finalize_argument.rs:1790-1828`, so misfiling one under `Literal` would change only a diagnostic and turn nothing red. Compiler exhaustiveness prevents *omission*, not *misclassification*. (Coverage adequacy is `review-tests`' seat; noted here only as the basic-sanity gap.) | `finalize_argument.rs:1790-1828` |

### Verdict rationale
All three steps implement their enumerated spec: the escape count and caller-frame registrations are traced and removed, one entry now spells hold-classify-release for exactly the five holding sites, and the shape fast path is exhaustive with the union exclusion its pinning rows require. The three findings are LOW: Issue 1 is pre-existing, documented in-tree, and outside step 1's enumerated gains; Issue 2 is twin-consistent and disclosed; Issue 3 is a coverage nit for the parallel seat. No defect introduced by this diff miscompiles a program the base handled correctly, on the evidence readable in the tree.

### Re-review required
no — all findings are LOW notes; none requires a logic fix before merge.

### Notes for orchestrator
- Issue 1 is the one to carry forward: if step 4 (M1 lifting) lands, the discard path widens and the additions-only trace becomes load-bearing rather than incidental. Worth a named follow-up (snapshot values, restore on discard) rather than another doc amendment.
- The branch's own review-fix commits already adjudicated Issues 1–3 once (trace doc, shape rows); this blind pass concurs with those dispositions and found no new defect in the final tree — in particular `binding_is_function` reads the scope-declared type and errs only toward `Residual` (safe), since every `define_fn_body` registrar pairs it with `define`.
