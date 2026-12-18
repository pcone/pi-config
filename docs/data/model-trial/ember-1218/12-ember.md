---

**Code Review Report**

**Work Order:** WO-2026-579
**Round:** 1 (blind, at merge `2b37b13c0`)
**Implementer:** subagent-b3b5c25d-3f7a-41bb-a661-efa34a7e25f0
**Verdict:** APPROVED_WITH_NOTES

### Order items

| item | status | evidence |
|---|---|---|
| Change 1 (unbind-arm row) | met | `an_unbind_between_the_wait_bit_and_the_retract` at `tfd-sched/src/arena.rs:1104`; hook asserts `other.unbind(SPAWNER, …) == Some(OWNER)` (`arena.rs:1046-1050`), row asserts `Exit::Waits(Until::Launched)` (`arena.rs:1107-1111`); comment states it guards the arm, green pre-arm too (`arena.rs:1099-1102`) |
| Change 2 (bind row asserts write landed) | met | `through.live == 2` added at `arena.rs:1091-1094`; `live` read after exit at `arena.rs:1059` |
| Prohibition 1 (no production line) | met | All 12 hunks inside `mod tests` (first `@@ -987,0 +988,19 @@`); diff touches only `arena.rs` tests + the WO record |
| Prohibition 2 (existing assertions unchanged) | met | Control/bind expected values and messages byte-identical; only the authorised added assertion (Change 2) |
| Prohibition 3 (no `allow`/`expect`, no public surface) | met | No added line matches `pub`/`#[allow`/`#[expect` (diff grep, 0 hits); `InTheWindow`/`ThroughTheWindow` are private to `mod tests` |
| Acceptance (mutations red, gates pass, record states outcomes/base-green) | met | Record notes give per-row alone-runs, inverted-arm red (`Bumped` vs `Waits(Launched)`), disabled-bind red (`live 1` vs `2`), pre-arm base body green for unbind+control/red for bind; gate outputs quoted in `note` entries |

### Pass 1: Spec compliance
- Spec items: PASS — bool scene generalised to `InTheWindow { Nothing, Bind, Unbind }` (`arena.rs:991-999`), which is the order's "scene's second mode", not a second scene (stop clause not triggered).
- Files NOT modified: PASS — `git diff --name-status 2b37b13c0^1 2b37b13c0` = `M tfd-sched/src/arena.rs`, `A work-orders/records/WO-2026-579.md` only.
- Invariants: HOLDS — traced `wait_counts` (`arena.rs:514-556`): in Unbind mode the in-window unbind clears `WAITING` and the name (`arena.rs:469-481`), the retract CAS then fails with word `0`, and only the `word & bit == 0` arm (`arena.rs:538-541`) yields `Waits(Launched)`; inverting that arm to `store(NONE); return false` yields `Bumped`, so the row genuinely pins the arm. In Bind mode `live` goes 1→2 in-window and neither the retract CAS (`word & !bit`, `arena.rs:546`) nor `bump` (`arena.rs:452-456`, generation only) touches `live`, so post-exit `live == 2` faithfully reports the in-window write; disabled write → `live == 1` → red, as recorded.
- Out of scope: PASS — LOW 3 and RP9 items untouched, as ordered.

### Pass 2: Structural verification
- Entry point correctness: PASS — rows drive the real `Sched::exit` (`arena.rs:718`) through the pre-existing hooked-word scene; no helper-only surface.
- Report claims: REPRODUCED by my own greps — 12 hunks, all ≥ line 988 (≥ `mod tests` at 732), 0 stale `exit_with_a_racing_bind`, 0 `pub`/`allow`/`expect` additions. Mutation outcomes REPRODUCED by trace (above), not re-run per trial adaptation.
- Input validation / Recovery logic: N/A (test-only diff).
- Build verification: trusted-output — record carries full `cargo test -p tfd-sched` (9 passed), `tfd-task`, clippy and the three python gates at the code commit; tree at merge is clean and matches. No build run, per instructions.
- Unrequested changes: NONE. Build config integrity: PASS (no config in diff).
- Probes: none executed (trial adaptation forbids running tests); each behaviour change was instead traced through the public entry point above, and the record's mutation blocks match the trace at every printed value (`counts=0x0` unbind, `live=2 counts=0x2` bind).

### Pass 3: Quality and correctness
- Error handling / style: PASS — exhaustive 3-arm `match` on `InTheWindow` (no wildcard), hook assertion messages name the failure, scene generalised rather than duplicated.
- Assumptions: (1) base-green claim — CORRECT by trace (single failed exchange answered "wait" pre-577 also reaches `Waits` here); (2) post-exit `live` preserves window state — CORRECT (`arena.rs:546`, `452-456` above).
- Architectural simplification / Parallel mechanisms / Growth / Decision placement: PASS/NONE — the enum replaces the `bool` in the one existing scene; no new mechanism, no production growth.

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | The work order's `parent_plan_id` and Rule cite TH160 for "a row per outcome / assert the write landed", but TH160 is the macOS wait-result question — `\| TH160 \| — \| Does the macOS wait read the kernel's result…` (`docs/reviews/concurrency.md:175`) and `## TH160 — the macOS wait discards its result` (`concurrency.md:5145`). The diff itself is clean (code comment cites nothing; the record flags it at `work-orders/records/WO-2026-579.md:127-134`), so this is inherited order hygiene owed by the orchestrator, not a code defect. | `work-orders/WO-2026-579-the-arms-own-row.md:10`, `:32` |

### Verdict rationale
Both changes are implemented exactly as ordered and test-only: the unbind row pins the `word & bit == 0` arm (unique route to `Waits(Launched)` in that scene, and the unbind's `Some(OWNER)` is asserted in-window), and the bind row can no longer pass as its own control. The only defect found is the order's wrong TH160 citation, already mitigated in the tree by uncited comments and the record's repoint note.

### Conditions
1. Repoint/remove the TH160 links in `work-orders/WO-2026-579-the-arms-own-row.md:10,32` so the stated rule carries no citation (mechanical text fix). Check: `rg -c TH160 work-orders/WO-2026-579-the-arms-own-row.md` → 0, rule text unchanged.

### Re-review required
no — remaining fix is mechanical text only.

### Notes for orchestrator
- Record frontmatter still reads `status: open` with no `landed` entry at the merge commit; that is the landing step's to close, outside this diff.
- Prior in-record reviews (review-code/review-tests round 1, both APPROVED_WITH_NOTES) are consistent with this pass; the TH160 repoint they escalated is Condition 1 above.
