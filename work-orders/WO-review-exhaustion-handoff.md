# WO-review-exhaustion-handoff — review exhausted is a finished state the Claude dispatcher re-plans

Status: **draft**, 2026-12-12. Integrator: rokusho (was vps-setup).

## Ruling

[059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) (owner 2026-12-12):
- At the 3-round cap the implementer stops and reports review exhausted: what landed, the findings the rounds iterated on, and the findings still open.
- The lane passes that report to the Claude dispatcher (`charlie` for tfd).
- The dispatcher re-dispatches with revised instructions and a fresh budget, asks the owner, or finishes the work itself or with Claude workers when the pi implementer looks unable to do it correctly (owner 2026-12-18, `$C2U3A2jsxdE2DcB5KfpsyVJJAirPEtb4t1Yutd2DQA0`; 059 note).

Owner 2026-12-18 (`$w0QoN-x7kBMDHiqaFCKeTjqJUXbh6mR3I5Za1MdWvf8`, thread `$9D4upan9gAJ91NbMlYSqR7C9fSSzj44HoZPWipTA8eE`): "Yes please", to charlie's question "fix the harness to count rounds per order instead of per implementer session, and build the handoff order".

Why (recorder's reading, charlie's evidence): tfd WO-2026-591 reached review round 12 with the cap never firing. `REVIEW_ROUND_CAP` (`extensions/subagent-async/index.ts:349`) counts per tracker key (`getParentTrackerKey` / `rs.piSessionId`), and a lane dispatches a fresh implementer for each rework, so the count restarts. The cap only suppresses the missing-reviewer nudge (`spawn.ts:651`); nothing ends the loop or hands it back. Until this lands, charlie hands tfd's exhausted loops back by hand.

Owner 2026-12-19, restart target (supersedes the Claude-dispatcher default above for Go-lane work): Owner 2026-12-19 (`$TneBcczfUFL2-MAJgk6rKLi2TAaO10qja7cjOHJUHOE`): "yeah, agree", to rokusho's proposal answering his ask (`$79MDSHNqXIbJs0aZhkn20px0LSoBmUUW3AbTp7IO1as`) "make sure that for each work order we can easily say 'this goes to an opencode based lane running Hy4/DS' or 'this goes to a gpt based lane running Sol/Astra' … the sol/astra tier would also become the target for DS/Hy4 work that hit the review cap and needed restarting, right?"
- Go-lane work that exhausts review restarts on a GPT lane (Sol implements, Astra reviews) with the revised brief and a fresh budget.
- No Claude fallback. Owner 2026-12-19 (`$aJJIQ4hbCTGOUPCZEeQNG7sMS6s3DBHtVShQCaFV0HM`): "no falling back to claude at all though, even if opencode *and* gpt are exhausted - claude stays as just for second opinion/coplanning seats". When the GPT restart also exhausts, the GPT integrator re-plans or asks the owner; when the GPT side is held, the restart waits.

## Scope, to be pinned before dispatch

- The round count is keyed by the work order, not the implementer session: every implementer dispatched on one order adds to one count. Only the dispatcher's re-plan starts a fresh budget.
- The harness's cap path (`extensions/subagent-async/index.ts`, `REVIEW_ROUND_CAP`): the implementer's completion status gains `review_exhausted`, with the report fields above.
- The orchestrator rule in 006 and `agents/implement.md`: a lane does not re-dispatch past the cap. It mails the report to the dispatcher by chat.
- The dispatcher's side: the re-plan brief, and how it starts the fresh budget on the per-order count.

Preparatory refactor: to be settled with the scope.

Related: pi-config#85 (the review gate counts reviewer spawns, not delivered verdicts) touches the same tracker; settle the shared shape in the preparatory refactor.

## Spike notes (rokusho, 2026-12-18)

- **Counter is per spawn, per session.** `recordReviewerSpawn` (`extensions/subagent-async/index.ts:410-421`) adds one to `reviewRounds` for every reviewer spawn of a requirement kind, so a round of review-code plus review-tests counts as 2 and the cap of 3 trips inside the second round. It is keyed by the implementer's pi session (`/tmp/pi-subagent-<session>.reviewers.json`), so a fresh implementer starts at 0.
- **A per-order count already exists.** `completeWorkRecord` (`extensions/subagent-async/records.ts`) appends each review to the work-order record via `scripts/wo_record.py` with `--round` derived from the record's recorded reviews (`recordedReviews(record).count`). The record lives in the tree that gets committed, keyed by the order. Candidate single source of truth for rounds: the record, not the `/tmp` tracker. Open: a fresh implementer sees the earlier rounds only when it branches from a tip that carries the record's earlier entries; check how lanes cut rework bases.
- **Fallbacks on the path.** `readPersistedSpawns` answers any read or parse failure with an empty tracker (`index.ts:449-461`); a missing `reviewRounds` reads as 1 when spawns exist. Both close in the preparatory refactor (APPEND_SYSTEM § Every fallback on your path is yours), together with pi-config#85's delivered-verdict field on `SpawnEntry` (`process-state.ts:37-42`).
- **The cap enforces nothing.** It only suppresses the missing-reviewer nudge (`spawn.ts:651`).
