# WO-review-report-lines — the harness refuses a review report whose parallel-mechanism line contradicts its verdict

Status: **draft**, 2026-12-18. Integrator: rokusho.

## Ruling

Owner 2026-12-18 (`$RQb4CHkk1PgIe9BJ0-2UTMvCfx4IkBqOMIS4UU36gZc`, relayed by charlie):
- `agents/review-code.md` item 7 names two parallel mechanisms explicitly: a new walk over a tree an existing walk covers, and a second evaluator for values an existing one computes. Landed with this order.
- The harness rejects a review whose `Parallel mechanisms:` line is not `NONE` or `REFACTOR FIRST`.

Mira's addition, as relayed: the harness also rejects `REFACTOR FIRST` paired with an approving verdict. Recorder's reading (rokusho): this follows from item 7, which makes a parallel mechanism HIGH, so `REJECT_AND_REWORK`. It is a check, not new surface.

Why (charlie's diagnosis, tfd `docs/reviews/owner-review-wo-2026-591.md#W591-Q5`): WO-2026-591's second 1,018-line walk survived 13 pi rounds. Round 3 graded it MEDIUM / CONCERNS, a value the format does not allow. Round 7 accepted it because it "keys on one classification".

## Scope, to be pinned before dispatch

- No harness code parses a review report today (`rg 'REJECT_AND_REWORK' extensions` finds nothing). The parser this order needs is the delivered-verdict reader pi-config#85 needs. Build it once.
- A refused report goes back to the same reviewer session with the line it broke, like a re-review. It does not count as a delivered verdict for the review gate.

Preparatory refactor: shared with #85 and `WO-review-exhaustion-handoff`. One report reader, and a delivered-verdict field on `SpawnEntry` (`extensions/subagent-async/process-state.ts`). Settle with that order's scope.
