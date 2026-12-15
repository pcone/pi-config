---
title: "Checkpoint compactions own their summary text"
type: decision
status: active
date: 2026-10-31
---

# Checkpoint compactions own their summary text

**Ruling reconfirmed (owner, 2026-11-05, via the planning seat).** Asked
whether the 2026-10-31 ruling recorded below is his and should land, he chose
*"Yes, land it"*. No transcript of his 10-31 words survives, so this
confirmation is the citable record; the 10-31 line stands as written.

**Ruling (owner, 2026-10-31).** A checkpoint's stored summary is the text
`checkpoint.ts` composes, verbatim: the authored fields
(`goal / filesTouched / decisions / triedAndFailed / constraints / nextSteps`)
followed by a machine block of facts only tooling knows. No model rewrites it.
`compaction-model.ts` returns `undefined` on the `[CHECKPOINT]` marker before
making any fleet call, so ownership is decided by a predicate, not by whether
the fleet call happens to fail.

`/compact` and auto-compaction (`threshold` / `overflow`) keep the fleet seat.
They have no authored text to preserve, so the ruling does not reach them.

The machine block appended to the authored text:

| Fact | Source |
|---|---|
| in-flight subagents — sid, agent, branch, state, resume call | `listInFlightSubagents` |
| git HEAD / branch / dirty / ahead-behind at the boundary | `captureGitBinding` (needs ahead-behind) |
| files read and modified, merged across preceding checkpoints | `preparation.fileOps` + last compaction's `details` |
| archive path and the `rg` hint | `archiveSession` return |
| `relevantPaths` injection text | `buildFileInjection` |
| token delta before/after | `preparation.tokensBefore`, result |

**Why not the fleet summary.** The fleet path writes a well-structured
summary and retains the authored facts, because the authored text arrives as
`customInstructions`. Measured on the three checkpoints of session
`01a190c3` (2026-10-31), that does not make it better:

- Every distinctive authored fact survived (`b90479617`,
  "unmeasured, not rejected", `C355`, `A19/A46`, `merge-base --is-ancestor`,
  `DEFERRAL_WITHOUT_CARRIER` …) — but no authored line survived verbatim
  (0/20 and 0/14), so the text the author wrote is rewritten, not carried.
- About half the extra volume was not information: 26% of checkpoint #3 was a
  `Turn Context (split turn)` re-narration of the same turn (46% in #2), and
  26% was rulings restated for the fourth time in the same document.
- The genuine additions were semantic — measurements, register rows, tool
  gotchas — and the archive already stores those in full and greppable, with
  the path printed in the summary. Paraphrase is not the only way to recover
  elided detail; it is the lossy one.

Determinism is the deciding argument. The same tool call produced two
different summary shapes in one session (#1 verbatim, #2/#3 fleet), with no
notice to the reader. The shape depended on a fleet call succeeding.

**N/A is explicit.** Every field is required and non-blank. The literal
`"none"` / `["none"]` is the N/A token, as the schema descriptions already
say; `[]` and omitted fields are rejected with a tool error naming every
offending field. A checkpoint whose fields are all N/A is a checkpoint that
had nothing to say.

**No `usage` on checkpoint entries (owner, 2026-10-31).** With no summariser
call there is no usage to record, and session totals correctly exclude
checkpoint summarisation.

**Rejected.**

- *Fleet rewrite for checkpoints* — current behaviour, non-deterministic, and
  it demotes the authored text to a summariser hint.
- *Hybrid: authored text as `customInstructions`, fleet text as the summary* —
  the shape #2/#3 took when the fleet call succeeded. Same defects as above
  plus a silent dependency on a network call.
- *Re-using the fleet summary's structure and generating the machine block
  separately* — a generated document and a machine block in one entry means
  two summarisation schemas to keep in sync, for no fact the block lacks.

**Landed.** Merged into one tree 2026-11-04 by WO-2026-073, which carried WO-2026-061 (the
predicate) and WO-2026-062 (composition, machine block, field validation). Measurements from the
landing, and the state that armed the override, are in
`docs/investigations/pi-1.4-compaction-override-2026-11.md`.

**Supersedes.** `docs/investigations/checkpoint-sanity-check-2026-10.md` §5.2's
"the override never fires in this environment" (true on pi 0.83.0; the 1.4.0
fleet path succeeds, which is what armed the override) and §7 Q1. Mechanism
landed in WO-2026-061 (dispatch predicate) and WO-2026-062 (composition,
machine block, field validation).

**Amended (2026-11-06, owner): a marker with no pending checkpoint panics.** Owner, 2026-11-06:
"Panic naming the state (Recommended)". `session_before_compact` used to store
`customInstructions.replace(CHECKPOINT_MARKER, "").trim()` when `pendingCheckpoint` was null, calling
it "the post-reload case" — authored text with no machine block, i.e. half of the summary this
decision defines. Only the pending checkpoint carries the block's facts (git, fileOps, injection,
tokens), so the arm had nothing to compose from. The state is also unreachable by reload:
`session_start` clears both `pendingCheckpoint` and `compactRequested` (`checkpoint.ts:689-690`), so
the arm was a fallback for a state no doc gives a meaning to. It now throws, naming the state and
the rule it would break. Row I4 of `tests/summary-ownership.test.ts` constructed the state directly
and pinned the half-summary; it now pins the panic, and row I2 arms a checkpoint before dispatching
a marker shape (WO-2026-085).

**Amended (2026-12-03, owner): a subagent's checkpoint ends with the brief section.** Owner, 2026-12-03, on the subagent checkpoint losing its brief: "Agree on both", meaning checkpoints carry the brief. For a subagent session the stored summary is the authored text, the machine block, then the first user message verbatim under `## Brief (first user message, verbatim)`. Nothing is summarised or rewritten, and a seat's summary is unchanged. See `decisions/subagents/056`.

**Superseded (2026-12-15, owner, pi-config#33): the panic is a cancel.** Owner ruling, 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`): cancel the compaction with an error notice naming the state, reusing the `failSubagentCompaction` pattern; no process exit. A throw is an extension error that pi's runner records and steps past, so the default summary stored the text with no machine block. The marker with no pending checkpoint now notifies at error level and returns `{ cancel: true }` (`extensions/checkpoint.ts`, row I4 of `tests/summary-ownership.test.ts`).
