---
status: active
---

# Bug triage

Owner questions on what the bug-triage seat takes next. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| BT1 | — | Fix the cargo-artifact bug or the reply-wait bug first? (recommended: the cargo one) (ruled: the cargo one) | answered | in-progress | 2026-12-08 | — | — | — |

| BT2 | — | How should mail reach a print-mode session, so it neither preempts the prompt nor is lost? (recommended: hold until the run exists) (ruled: hold until the run exists) | answered | in-progress | 2026-12-08 | — | — | — |
## BT2

**Question** agent-chat#19: chat-review's analysis phase (`pi -ne -e extensions/chat --print …`) dies with `Agent is already processing` whenever chatd has mail waiting, because the chat extension injects with `pi.sendUserMessage` at `session_start`, which starts a turn, and the print prompt then hits a streaming session. Which mechanism should make print-mode delivery non-preempting?

**Terms**
  - **print mode** — a `pi --print` run: one prompt, one turn, exit.
  - **steer / followUp / nextTurn** — the extension's delivery kinds; the first two queue only while a run is already streaming.

**Gap** None of the design docs states how mail reaches a print-mode session. `docs/design/chat.md` § Delivery timing defines `nextTurn` as "queued for the session's next run and wakes nothing" but never applies it to a print-mode child.

**Settled by** nothing found — `rg -ln 'print|scripted' docs/design/chat.md` leaves the peer naming and liveness rules, neither about delivery.

**Options**
- **Hold until the run exists** (recommended): in `deliver()`, wait while the session is print-mode and no run has started, then inject as today (`steer`). Mail arrives early in the turn, later mail still reaches it, and nothing is acked before a run exists — which also closes agent-chat#20's lost-mail path for this failure.
- **`nextTurn`**: a push waits for the next run and rides in with it. Measured to work for mail waiting at start, but mail arriving after the turn started waits for a run that never comes in a print process.
- **`sendMessage` without a turn**: appended as a custom message, not a user message; untested.

**Reversibility** two-way — the delivery kind is one value at one site (`extensions/chat/index.ts` `deliver()`), and the rows pin it.

**Weight** real — the run reports daily, and today its analysis phase loses the owner's reply to yesterday's report.

**Answer** 2026-12-08: hold the mail until the run has started (`$GVQeo9X58gx_3WrztXeyOwy1RECcbjZR_UYtNOF8XB4`, "Agree" to the recommendation). `deliver()` returns while the session is print-mode and no run is under way; the `agent_start` handler delivers then, as today (`steer`). A record of a print session never receiving mail was not chosen, and `nextTurn` was not chosen either.

## BT1

**Question** Two known bugs are unfixed and either could be the next fix: one can run another checkout's build output, the other can end a chat wait on the wrong message. Which comes first?
Not asking: whether both are fixed, or their order against anything not listed here.

**Terms**
  - **cargo artifact** — a compiled build output kept in one shared directory and reused by whichever worktree asks.
  - **reply-wait** — the chat wait a session holds while another is preparing its answer.

**Gap** Neither repo orders the two: `pi-config` gh #18 and `agent-chat` gh #6 both stand open, and `docs/bug-triage-queue.md` lists them without a priority.

**Settled by** none found — `rg -ln 'cargo|reply-wait' docs/ decisions/` leaves the two issues, and the queue doc names no order.

**Options**
- **The cargo one** (recommended): a wrong binary can make any worktree's run pass or fail for the wrong reason.
- **The reply-wait one**: a wait ending on the wrong message can answer the wrong prompt.

**Reversibility** two-way — the other bug stays queued either way.

**Weight** fyi

**Fresh read** 2026-12-08 claude-opus-5-5: which of two known, unfixed bugs this seat repairs next, the shared-build one recommended, and both repaired either way. The reader named one unused term and the weight label; the unused term is gone.

**Unblocks** The triage seat's next fix.
