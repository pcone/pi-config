---
title: "Subagent compaction carries the brief and fails with its cause"
type: decision
status: active
date: 2026-12-03
---

# Subagent compaction carries the brief and fails with its cause

**Ruling (owner 2026-12-03, `work-orders/WO-subagent-context-cap.md`).** Subagents compact at 220,000 tokens, keep 50,000 recent tokens, and carry their first user message through every compaction. A subagent compaction the fleet cannot run fails. It does not fall back. Owner, on `keepRecentTokens` being global: "Agree on 50k for everyone". Owner, on the fleet failure and the checkpoint brief: "Agree on both", meaning fail the compaction for subagents, and checkpoints carry the brief.

Recorder's reading: the owner's "fail" ruling covers the fleet failures. The no-user-message case takes the same cancel, because a throw is no more a failure than a fallback (below).

**What holds** (normative):

1. A subagent is a session with `PI_IS_SUBAGENT=1`. Its compactions trigger at the same token count on both fleet routes: `window − reserveTokens` is 220,000.
2. `keepRecentTokens` is 50,000 for every session. Seat checkpoints keep about 30k more recent tokens than before.
3. A subagent's first user message is appended verbatim under `## Brief (first user message, verbatim)`. On a threshold compaction it follows the summary. On a checkpoint it follows the machine block. It appears once.
4. A subagent compaction is cancelled, with a notice naming the cause, when there is no fleet model, auth fails, the fleet call errors, or the session has no user message. Pi's default summariser does not run for it.
5. A seat keeps today's behaviour. Its failure paths fall back to pi's default summariser with a warning.

**Why.** The brief is the only statement of the task. A model-written summary can drop it, and a subagent's implement runs reach a median of 211k tokens, so a compaction is routine. A checkpoint's summary is the authored text verbatim (`decisions/checkpoint/005`), so the brief joins it as one more verbatim section, never summarised.

**Why cancel, not throw or fallback.** Pi's runner catches a throw from a `session_before_compact` handler, records it, and goes on. With no result, pi runs its default summariser (`dist/core/extensions/runner.js`, `emit`; `dist/core/agent-session.js`, the `extensionCompaction` else branch). A handler that returns nothing does the same. Only `{ cancel: true }` stops the compaction (`dist/core/agent-session.js`, the `result?.cancel` branches). Pi reports a cancel as `aborted` with no message, so the notice carries the cause.

**Alternatives rejected.**

- *A subagent-only `keepRecentTokens`.* Pi reads the value per model, and seats share the fleet model. A subagent-only window needs a new mechanism (owner option (c)).
- *20,000 for everyone.* The measured implement edits reach back into the last 30k tokens (88%), so 50k keeps them in context.
- *Fall back to pi's summariser with the brief appended.* Adds a second compaction path.
- *Throw on a fleet failure.* Pi swallows the throw and runs the default summariser (above).

**Consequences.**

- A cancelled threshold compaction is retried on each request above 220k (`dist/core/agent-session.js`, `prepareRequest` → `_runAutoCompaction("threshold")`). The request goes out uncompacted. While the fleet is down, the context grows to the model window. The overflow path then cancels with `willRetry: false`, and the run ends on the overflow error. Read from pi's code, not run end to end.
- A subagent checkpoint that is cancelled fails. `checkpoint.ts`'s `onError` clears the pending checkpoint and notifies "Checkpoint failed".
- `bun test` loads `.env.test`, which sets `PI_IS_SUBAGENT=1` in every run. A test file that drives these handlers as a seat scrubs the gate env (`scrubSubagentEnv`, `tests/helpers/subagent-env.ts`).

**Open.** The "marker with no pending checkpoint" panic in `checkpoint.ts` (`decisions/checkpoint/005`, amended 2026-11-06) is a throw. Pi's runner swallows it the same way, so the default summariser runs. Routed to triage, not decided here.

**Files changed.** `extensions/lib/subagent-brief.ts` (new), `extensions/compaction-model.ts`, `extensions/checkpoint.ts`, `settings.json`, `tests/subagent-compaction-brief.test.ts` (new), `tests/summary-ownership.test.ts`, `README.md` (`## Compaction`), `decisions/checkpoint/005-summary-ownership.md` (supersession note), this record and its index row.
