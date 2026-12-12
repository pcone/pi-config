# WO-review-exhaustion-handoff — review exhausted is a finished state the Claude dispatcher re-plans

Status: **draft**, 2026-12-12. Integrator: vps-setup.

## Ruling

[059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) (owner 2026-12-12):
- At the 3-round cap the implementer stops and reports review exhausted: what landed, the findings the rounds iterated on, and the findings still open.
- The lane passes that report to the Claude dispatcher (`charlie` for tfd).
- The dispatcher re-dispatches with revised instructions and a fresh budget, or asks the owner.

## Scope, to be pinned before dispatch

- The harness's cap path (`extensions/subagent-async/index.ts`, `REVIEW_ROUND_CAP`): the implementer's completion status gains `review_exhausted`, with the report fields above.
- The orchestrator rule in 006 and `agents/implement.md`: a lane does not re-dispatch past the cap. It mails the report to the dispatcher by chat.
- The dispatcher's side: the re-plan brief, and how a fresh budget resets the round count.

Preparatory refactor: to be settled with the scope.
