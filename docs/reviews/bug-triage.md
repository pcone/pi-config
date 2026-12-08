---
status: active
---

# Bug triage

Owner questions on what the bug-triage seat takes next. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| BT1 | — | Fix the cargo-artifact bug or the reply-wait bug first? (recommended: the cargo one) (ruled: the cargo one) | answered | in-progress | 2026-12-08 | — | — | — |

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
