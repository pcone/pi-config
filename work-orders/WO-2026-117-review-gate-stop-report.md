# WO-2026-117: Deliver a stop report without asking for reviewers (#92)

### Metadata

- **work_order_id**: WO-2026-117
- **parent_plan_id**: WO-review-exhaustion-handoff
- **sequence_position**: stop-report fix, before budget enforcement
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: critical
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

Deliver a gated implementer's `partial` or `blocked` completion report without the missing-reviewer prompt. Delivery records a stop, not approval or permission to land.

### Premise

The normal live RPC `message_end` guard tests reviewer presence before reading the report status. Reproduce both pins at the `subagent` tool boundary: `791f8cc` (stop before review) and `9aa522f` (replacement implementer after the original reviewers rejected). Observe the missing-reviewer steer with a valid `owner_asks: none`. Compare that with the same blocked report from an ungated agent; it should deliver. If the actual refusal comes from the owner-asks gate or the fixture exits before handling the report, stop with `PREMISE FALSIFIED` and both traces.

### Preparatory refactor

In `spawnSubagent`'s normal final-message path, assemble ordered assistant text once for its report checks. Extract the existing owner-asks text projection without changing the newline join, eligibility, refusal order or close behavior. Pin it with `tests/subagent-owner-asks-gate.test.ts`'s valid `none`, refused free text, conforming reissue and plan-review control. Characterize split text parts at the real RPC boundary before extracting.

Preserve each existing row's stimulus, evidence and full observation. Replace the shared stand-in and wait helpers as needed to drive those rows and the triage pins by events, not polling. The refactor does not change expected results; show the port mapping and pin failures on the controlled fixture before changing behavior.

At `aaefe32`, `rg -n 'validateOwnerAsks\(|\[review-gate\]' extensions/subagent-async/spawn.ts` finds one owner-asks check and one missing-reviewer prompt (plus its log). `rg -n 'reviewParentRequirements:' extensions/subagent-async/{spawn,recovery}.ts` shows normal setup and recovery's explicit absence. The structure register records the old `index.ts` strike as resolved by WO-095. Its next extraction candidate is `spawnSubagent` when the area reopens. This order keeps the caller thin and adds no parser or refusal body there.

### Rulings and scope

- [006 § Round cap](../decisions/subagents/006-review-loop-control.md#round-cap) permits `complete`, `partial` and `blocked`; [059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) (owner 2026-12-12) makes exhaustion a finished state, not more same-lane reviews. This order recognizes the existing stop statuses, not a new `review_exhausted` field or status.
- [Review completion and handoff](../docs/design/subagent-tools.md#review-completion-and-handoff) distinguishes approval from handoff. The handoff order's owner 2026-12-22 priority sets scheduling, not status syntax, review budget or model route.
- [043 R4](../decisions/subagents/043-owner-state-and-checkpoint-recoverability.md) preserves the owner-asks check after the missing-reviewer guard.

Author's implementation choice: recognize the declared status of the existing top-level implementer completion report. The orchestrator's headingless format is outside the reviewer guard's implementer scope. For the exemption, recognize one `**status:**` field under `**Completion Report**` as in `agents/implement.md`, with the exact token `partial` or `blocked`. Accept an explanatory suffix after a spaced em dash, as in `9aa522f`. Status examples in prose, Markdown blockquotes or fenced code are not declarations. Missing, invalid or multiple top-level status fields cannot qualify. Recognition failure keeps prior guard behavior; it does not supply a guessed status. Do not ask the reporter to use new syntax.

Expected files: `extensions/subagent-async/spawn.ts` (existing RPC guard), `extensions/subagent-async/report-reader.ts` (internal recognizer), `tests/subagent-owner-asks-gate.test.ts` and its scripted fixture (boundary rows), `docs/design/subagent-tools.md` (rule). Do not modify `recovery.ts`, `records.ts`, or tracker and verdict code.

### Prohibitions

- No change to tracker reads/writes, cap, review-parent identity or #85 delivery semantics. Check the diff at `readPersistedSpawns`, `recordReviewerSpawn`, `subagent_review_status` and `closeWorkRecord`. A recognized stop bypasses the existing tracker check; the pre-existing guard for other messages is unchanged, including its entry conditions. #85 and `WO-review-report-lines` carry the tracker and approval defects.
- No recovery, sleep-guard, owner-asks rule or public schema change. Check the diff and the owner-asks rows. Do not add a second refusal or close path.
- No live provider, sleep, polling loop, fixed global tracker key or fixture test date tied to the wall clock. Show the fixture sends exactly when instructed, owns its tracker state and waits on observable messages or close, not elapsed time. Preserve the triage examples and their assertions when moving them off polling.

### Implementation Specification

Use the existing `subagent` tool → normal RPC final message → steer or close/deliver boundary. Do not add a test-only shortcut around that decision. At the existing guard, pass the projected text to `readImplementerStopReport(text)` in `extensions/subagent-async/report-reader.ts` before consulting the tracker. The result is either `{ kind: "stop", status: "partial" | "blocked" }` or `{ kind: "not-a-stop" }`. The latter is an explicit classification for every nonqualifying report, not a guessed completion status. Later report checks in #85 and `WO-review-report-lines` extend that report-reading boundary for their own schema; no verdict grammar lands here. Exempt only a recognized stop from the missing-reviewer steer; keep owner-asks validation and normal close reachable in their existing order. Port the independent triage examples from the cited commits. Use a scripted stand-in with controlled I/O rather than a provider call or timer. Keep agents without required reviewers, explicit-stop, cap-nudge and tool-call-bearing messages on their existing paths. This order does not claim recovery or explicit stop enforces approval.

| Case | Observation |
|---|---|
| `partial` before any review, then `blocked` in the same fixture shape as separate runs (`791f8cc`) | Each report reaches its parent with its status and `REFACTOR FIRST` text; no missing-reviewer steer. |
| Replacement implementer with no reviewer entries of its own, suffix `blocked — review exhausted (round 3 of 3)` (`9aa522f`) | Same report reaches the replacement's parent without a missing-reviewer steer. The original tracker's two entries are inert fixture setup, not evidence of parent lookup, migration, or verdict delivery. |
| Same blocked report as the first row, but without required reviewers configured | Normal delivery with neither steer; this is the premise control, green before the fix. |
| Change the first blocked report to `complete`; no reviewer entries | Missing-reviewer steer, no report delivered, no stdin close. |
| Same `complete` report; add only a plan reviewer | Same missing-reviewer steer and no delivery. |
| Same gated fixture, missing, empty or unknown status, non-token prefix (`blockedness`), duplicate/conflicting fields, quoted or fenced status only | Missing-reviewer steer and no delivery. Build each as its own row, varying only the status evidence. |
| Valid stop plus free-text instead of valid `owner_asks`; then valid reissue | Owner-asks steer alone before reissue; no delivery on refusal; deliver reissue once. |
| Divide the valid report into text parts at one line break, with the join restoring that break | Same delivery as the unsplit stop report. For the refactor, first characterize the newline join on the owner-asks path with the guard disabled. |
| Split instead inside the `blocked` token | Newline join does not restore the token; missing-reviewer steer, no report delivered. |

### Verification

Run the affected owner-asks, stop-report and plan-review control rows. For new rows, record isolated red results: remove the exemption, broaden it to unrecognized status, remove the suffix handling, or skip owner-asks on a stop, as appropriate. For characterization, mutate the preserved behavior and show the named row detects it. Include unchanged behavior and the distinct #85 carrier in `docs/design/subagent-tools.md` under Review completion and handoff. Use the issue and review rules above, not the implementation, as the oracle. Report per `agents/implement.md`; normal code and test reviews apply.
