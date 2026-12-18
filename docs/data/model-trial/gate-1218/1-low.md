**Code Review Report**

**Work Order:** WO-2026-560
**Implementer:** pi-delta
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (`Sched::bind` CAS loop) | met | `tfd-sched/src/arena.rs:409-430` loads, asserts both field limits on `before`, CAS-adds `before + delta`, retries from `actual`; panic leaves the word unmutated |
| Change 2 (comments) | met | `arena.rs:365-382`, `arena.rs:515-520`: binder classes, `Home::Result`, `SeqCst` ordering, `check_bind` caveat, `launched` racer, and per-word racers in `wait_counts` |
| Change 3 (test row) | met | `arena.rs:786-801` test stores `LIVE`, catches the bind panic, asserts the counts word is still `LIVE` |
| Prohibitions | met | No bit-layout/waiter changes, no public signature change, only `arena.rs` + record touched, no catch-all arm |
| Acceptance | met | Record carries the quoted revert proof and green test/gate output; comments and loop match the landed diff |

### Pass 1: Spec compliance
- Spec items: PASS. `fetch_add` removed; CAS loop matches `unbind`'s shape; comments match the order's required claims (including the explicit warning that `check_bind` reads `closed` before the counts add).
- Files to modify: PASS — `tfd-sched/src/arena.rs` and the record only.
- Files NOT modified: PASS — `completion.rs`, `transit.rs`, `futex.rs` untouched.
- Integration contract: PASS — signatures and `Word` usage unchanged.
- Invariants: HOLDS — counts bit layout/waiter encoding unchanged; every check precedes its mutation in `bind`.
- Out of scope: PASS.

### Pass 2: Structural verification
- Entry point correctness: PASS — `Sched::bind` loop preserves `emit`/binding cell ordering after successful CAS.
- Report claims: verified against the landed diff — `git diff --numstat` is 54/11 in `arena.rs` and 272/0 in the record; no forbidden file touched. No `rg`-countable new records/tables requiring re-derivation.
- Input validation: PASS — limits asserted on the value the CAS applies to; retry re-checks the fresh `actual`.
- Test surface: PASS — test calls the real `Sched::bind` entry point, not an internal helper.
- Recovery logic: N/A — no fallback/retry path other than bounded CAS contention retry.
- Build verification: trusted-output — trial adaptation says not to build/run; audited the record's quoted outputs.
- Build: PASS (audited).
- Tests: PASS (audited; `tfd-sched` 6 passed, row reds under the quoted revert).
- Linter: PASS (audited).
- Unrequested changes: NONE.
- Build config integrity: PASS.
- Probes: N/A — no behavior change needing probe runs beyond the added row (per trial adaptation not to run tests).

### Pass 3: Quality and correctness
- Error handling: PASS — panic message unchanged and still names the arena; failure occurs before mutation.
- Assumptions: assumptions in the final record match the code (check `Home::Result` path is now correctly described).
- Code style: PASS.
- Architectural simplification: PASS — the loop directly mirrors `unbind`; no new abstraction needed.
- Connascence: PASS.
- Growth: NONE — small local change in `bind`/comments.
- Parallel mechanisms: NONE — reuses the existing `compare_exchange` shape.
- Decision placement: PASS — comment-only changes.

### Issues

| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Test doc comment says an immediate post-add assert would carry the live field "into the launched one and the wait bits"; for the test's `LIVE + 1` state the carry enters the launched field only, not the wait bits (bits 62–63 are untouched). Wording-only inaccuracy. | `tfd-sched/src/arena.rs:786-788` |

```rust
// the add lands first, carrying the live field into the launched one
// and the wait bits, so the panic reports a word its own add corrupted.
```

### Verdict rationale
The implementation matches the work order: `bind` now checks before its CAS add and retries on contention like `unbind`, and the comments state the binder classes, `Home::Result` coverage, `launched`'s single racer, and each word's pairing in `wait_counts`. The only issue is a minor wording inaccuracy in the new test's doc comment.

### Re-review required
no — only a comment wording nit remains.

### Notes for orchestrator
No blocking findings. The record's final-round corrections are consistent with the landed file content; no registry ids introduced.
