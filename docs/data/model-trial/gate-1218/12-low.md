**Code Review Report**

**Work Order:** WO-2026-579
**Round:** landing review (blind)
**Implementer:** subagent-b3b5c25d-3f7a-41bb-a661-efa34a7e25f0
**Verdict:** APPROVED_WITH_NOTES

### Order items
| item | status | evidence |
|---|---|---|
| Change 1 | met | New `an_unbind_between_the_wait_bit_and_the_retract` row in `InTheWindow::Unbind` asserts `Some(OWNER)` from the unbind and `Exit::Waits(Until::Launched)`; comment says it guards the arm and records no regression (`tfd-sched/src/arena.rs:1088-1104`). |
| Change 2 | met | `a_bind_between_the_wait_bit_and_the_retract` now asserts `through.live == 2` after the exit; with the hook write disabled `live` is 1 (`arena.rs:1069-1081`). |
| Prohibition 1 | met | All diff hunks are inside `mod tests`; no production line changed. |
| Prohibition 2 | met | Existing assertions and messages in the control and bind rows are byte-identical; the one added assertion is Change 2. |
| Prohibition 3 | met | New items are private to `mod tests`; no `#[allow]`/`#[expect]` or `pub` added. |
| Acceptance | met | Record states each row's command/outcome and the green-at-base result (`records/WO-2026-579.md:91-245`); gate outputs recorded. |

### Pass 1: Spec compliance
- Spec items: PASS — the two changes are implemented exactly as test-only edits.
- Files to modify / not modified: PASS — only `tfd-sched/src/arena.rs` (test module) and the record.
- Integration contract: PASS — drives the existing `Sched::exit`/`unbind` entry points.
- Invariants: HOLDS — no production behaviour touched.
- Out of scope: PASS — no attempt at the noted LOWs.

### Pass 2: Structural verification
- Entry point correctness: PASS — rows call `Sched::exit` and `Sched::unbind`.
- Report claims: REPRODUCED — landing numstat is `69 16 tfd-sched/src/arena.rs`; unchanged existing messages; `InTheWindow`/`ThroughTheWindow` private; no `exit_with_a_racing_bind` remains.
- Input validation / recovery logic: N/A (test-only).
- Test surface: PASS — real production entry points.
- Build verification: trusted-output — trial instructions forbid building/running tests; recorded outputs are internally consistent with the code read.
- Build / Tests / Linter: PASS (per recorded outputs; not re-run).
- Unrequested changes: NONE.
- Build config integrity: PASS.
- Probes: reason-only — in `Unbind` mode the hook's `unbind(SPAWNER, …)` sees `WAITING` set with `live == 1`, `launched == 0`, clears the wait bit and returns `Some(OWNER)`, so `wait_counts` sees `word & bit == 0` and returns `true` (`arena.rs:540-545`), yielding `Waits(Launched)`. In `Bind` mode the hook raises live to 2 and the failed exchange retracts, preserving `live == 2`. Matches recorded probe outputs.

### Pass 3: Quality and correctness
- Error handling: PASS — assertion messages are informative in the new row.
- Assumptions: CORRECT — the `live` value is preserved by retract/bump, so reading it after `exit` proves the window's write landed.
- Code style: PASS — matches the existing hooked-scene style.
- Architectural simplification: PASS.
- Connascence: PASS.
- Growth: NONE — small test-module change.
- Parallel mechanisms: NONE.
- Decision placement: PASS.

### Issues
| # | Severity | Description | Location |
|---|---|---|---|
| 1 | LOW | Work-order provenance mis-citation: the rule the order states ("a loop with three outcomes has a row for each; a row that needs another write to land asserts that it landed") is attributed to TH160, whose registry row and section are about the macOS wait's kernel result, not test-row completeness. The landing record already documents this and states the repoint is owed by the orchestrator; the new row's comment cites nothing, so the landed code carries no misleading citation. Mitigated by the record note (`work-orders/records/WO-2026-579.md:126-134, 336`). | `work-orders/WO-2026-579-the-arms-own-row.md:10` (`**parent_plan_id**: [TH160]...`) and `:32` (`([TH160]...)`) |

### Verdict rationale
The code diff does exactly what WO-2026-579 asks: test-only, adds the unbind-arm row with both assertions, and pins the racing-bind row's write landing, with existing assertions untouched. No production, build-config, or scope-creep changes were found. The only issue is the work order's mis-resolved TH160 citation, which the record already documents and escalates to the orchestrator rather than the implementer.

### Re-review required
no

### Notes for orchestrator
The work order's `parent_plan_id` and two TH160 references still need repointing (the rule is unregistered; TH160 is the unrelated macOS wait row). The landing itself is clean.
