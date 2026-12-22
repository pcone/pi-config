# WO-review-report-lines — the harness refuses a review report whose parallel-mechanism line contradicts its verdict

Status: **draft, not dispatchable**. Integrator: Mira.

## Ruling

Owner 2026-12-18 (`$RQb4CHkk1PgIe9BJ0-2UTMvCfx4IkBqOMIS4UU36gZc`, relayed by charlie):
- `agents/review-code.md` item 7 names two parallel mechanisms explicitly: a new walk over a tree an existing walk covers, and a second evaluator for values an existing one computes. Landed with this order.
- The harness rejects a review whose `Parallel mechanisms:` line is not `NONE` or `REFACTOR FIRST`.

Mira's addition, as relayed: the harness also rejects `REFACTOR FIRST` paired with an approving verdict. Recorder's reading (rokusho): this follows from item 7, which makes a parallel mechanism HIGH, so `REJECT_AND_REWORK`. It is a check, not new surface.

Why (charlie's diagnosis, tfd `docs/reviews/owner-review-wo-2026-591.md#W591-Q5`): WO-2026-591's second 1,018-line walk survived 13 pi rounds. Round 3 graded it MEDIUM / CONCERNS, a value the format does not allow. Round 7 accepted it because it "keys on one classification".

## Scope, to be pinned before dispatch

- WO-2026-117 landed at `4aff1d4`. `extensions/subagent-async/report-reader.ts` recognizes implementer stops, not reviewer verdicts (`rg 'REJECT_AND_REWORK' extensions`). Extend that report-reading boundary for #85; share line and fence handling where the report schemas agree. Do not change stop recognition.
- A refused report goes back to the same reviewer session with the line it broke, like a re-review. It does not count as a delivered verdict for the review gate.

## Preparatory refactor with #85

**Proposal, not a dispatch contract.** Separate validating a report from delivering it. A valid rejection reaches the implementer but prevents completion. An invalid report goes back to its author. Neither starting a reviewer nor parsing its text proves delivery. [Approval and handoff](../docs/design/subagent-tools.md#review-completion-and-handoff) remain separate from the budget in [the handoff order](WO-review-exhaustion-handoff.md).

1. Characterize the existing refusal before extracting it. In `spawn.ts`, the review gate and `validateOwnerAsks` can steer the reporter before stdin closes. Use the same refusal path for reviewer reports. Read the verdict on code and test reports; the code report alone carries the parallel-mechanisms line. Plan review uses a different schema and is outside the completion gate.
2. Track each run under its reviewer session on `SpawnEntry` (`process-state.ts`), with a delivered-verdict field. A resumed reviewer cannot pass on the previous run's approval. Record the delivery outcome, not progress text or a completion inferred from exit code. Give the completion guard, status and work record the same result. Preserve the existing distinction between an approval with unresolved notes and permission to land.
3. Prove the delivery boundary. At `4aff1d4`, `rg -n 'deliverCloseResult\(|deliverResult\(|reviewParentRequirements:' extensions/subagent-async/{spawn,sleep-guard,recovery}.ts` shows one normal close caller, one direct recovery caller and no recovered reviewer requirements. `deliverCloseResult` can resolve an explicit stop waiter instead of sending a parent message. `deliverResult` can return `no-live-session` (026); returning from either caller is not proof of delivery. Pin normal final text, explicit stop, missing parent, crash, timeout, recovery, refusal and duplicate delivery. Bind fresh and resumed launches to the recipient of that run. Recovery must preserve that binding, not infer it from the reviewer session id.
4. Close tracker read and write failures before relying on them. Keep an explicit empty history distinct from a corrupt or missing required tracker. Hold a premature `complete` even at the cap; let stop-reports through. Do not treat an absent child id or a failed steer as approval.

## Before dispatch

- Reproduce #85's boundary assertion from `ece0b1c:tests/subagent-review-gate-delivery.test.ts`: two spawns, no delivery, completion withheld and reporter steered. Replace the pin's timer polling and fixed global tracker path with a controlled stand-in. Share the boundary with `tests/subagent-owner-asks-gate.test.ts`. Preserve the plan exemption in `tests/work-record-ownership.test.ts` and verify the status and record consumers.
- Settle how stop results and lost deliveries are acknowledged, how status exposes evidence, and how multiple runs fit the record. Do not add a tool field without approval.
- Check report syntax against both reviewer schemas and tfd's `scripts/wo_record.py` (`VERDICT_RE`, `review_errors`). Trace tfd R147 before fixing the token rule. R147 addresses the seal, not live delivery, but its contradictory report must not pass #85. Do not pick a rival grammar while that case is open. Include missing, repeated, quoted and conflicting verdicts, both legal parallel-mechanism values and contradictions with approval.
