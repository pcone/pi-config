# Work Order

### Metadata

- **work_order_id**: WO-subagent-context-cap (slug; number at dispatch)
- **parent_plan_id**: token-usage review 2026-11-27 (`decisions/checkpoint/007-seat-threshold-200k.md`)
- **sequence_position**: 1 of 2
- **routed_to**: implement
- **invariant_exhaustiveness**: explicit
- **priority**: normal
- **estimated_complexity**: moderate
- **review_policy**: required

### Task Summary

**One-sentence description**: Cap subagent context near 220k by turning on pi's threshold compaction for the fleet model, after making a subagent's brief survive compaction verbatim.

**Goal**: A subagent run that crosses the cap compacts once, keeps its last 50k tokens, and still holds its first user message word for word. Seats keep checkpointing at 200k under their own summary.

### Premise

Pi's threshold compaction summarises every message before the last `keepRecentTokens`, the first user message included, and fires at `contextWindow - reserveTokens` (pi `docs/compaction.md` § "When it triggers", § "Per-model overrides"). Subagents never reach that point today: the fleet model's window is 1M and no run since 2026-11-16 holds a `compaction` entry.

Probe: `rg -c '"type":"compaction"' ~/.pi/agent/sessions/*/*subagent-*.jsonl` returns no hits, and a compaction of a fixture session whose first user message is a known string yields a summary that does not contain that string. If the summary already holds the first user message verbatim, report `PREMISE FALSIFIED` and land only the settings commit.

### Preparatory refactor

`none`. The change extends the one `session_before_compact` handler in `extensions/compaction-model.ts`. `rg -l session_before_compact extensions` lists two files; `checkpoint.ts` handles only marker compactions, which this order leaves alone.

### Rulings

- Owner 2026-11-27, token-usage review, on capping context: "agree on your levers, but I think just give a little more headroom than that - analyze what the sessions actually did to make sure this isn't going to hurt quality".
- Owner 2026-11-27, on the revised proposal (200k for implementers and seats, reviewers left alone, brief kept through compaction): "this all sounds good to me".
- Owner 2026-11-27, on routing (seat threshold changed directly, the rest as a work order for this seat): "good with your recommendation".

- Owner 2026-12-03, over Matrix to vps-setup (`$RI0rivgH45d2pG0FX0vaXc43Phc-Ouf9eM4g1_WB0yA`), offered a 100k cap after a new usage review (`~/Developer/notes/token-usage/report.md`): "the token cap should be higher - believe that exact approach has actually been discussed before?". This order, written 2026-11-27 and left uncommitted until 2026-12-03, is that earlier approach; it is built as written.

- Owner 2026-12-03 (`$8BDOqCvpVLwxQ_ddGvzr6PCU4dM9pk3-fP4Oe4PiGks`), on the implementer's PLAN MISMATCH that `keepRecentTokens` is global, so seat checkpoint compactions would also keep 50k instead of pi's default 20k. Offered (a) 50k for everyone (recommended), (b) 20k for everyone, (c) a subagent-only window as new mechanism: "Agree on 50k for everyone". Invariant 3 and the `keepRecentTokens` risk below are amended to this.

- Owner 2026-12-03 (`$p2FlFPFLGyy4UkcuYiTSlHvEJtOxybRqhunYqk1Nkeg`), on the implementer's second PLAN MISMATCH. Q1, the fleet compaction fails (no model, auth, a throw): (a) fail the compaction for subagents (recommended), (b) accept the gap. Q2, a subagent checkpoint after a compaction drops the brief: (a) checkpoints carry the brief through the same shared code, touching `checkpoint.ts` (recommended), (b) accept the gap. "Agree on both. Worth making sure you fully understand the checkpoint code though, there has been previous design around how much of it is mechanical vs how much is summary etc, and there were bugs in the past where sometimes it got llm-mangled, and sometimes it was verbatim what sessions wrote".
  - Recorder's reading: under `decisions/checkpoint/005-summary-ownership.md`, a checkpoint's stored summary is the authored fields verbatim, then a machine block of facts only tooling knows; no model writes any of it. The brief joins as one more verbatim section after the machine block, for subagent sessions only, built by the same helper the threshold path uses. Nothing is summarised or rewritten, and seat checkpoints are unchanged.

Author's choices, not rulings:

- **220k, not 200k, for the built-in trigger.** Seats share the fleet model and checkpoint at 200k. A built-in trigger at 200k would compact a seat before its checkpoint summary is composed (`decisions/checkpoint/005`). 20k is about 14 turns of growth at the measured 1.4k tokens per turn.
- **Reviewers take the same cap.** The override is per model, not per role. At 220k it touches about 12 of 175 reviewer runs. A per-role exemption is new mechanism and is not ordered here.

### Scope

**In scope**

- `extensions/compaction-model.ts`: brief preservation and the subagent failure rule.
- `extensions/checkpoint.ts`: the brief section on a subagent checkpoint (owner 2026-12-03).
- `settings.json`: the `compaction` block.
- `tests/`: rows for both.
- `decisions/subagents/` record and `README.md` section on compaction.

**Out of scope**

- `extensions/auto-checkpoint.ts`, `.pi/auto-checkpoint.json`.
- Agent specs (`agents/*.md`); the batching change is `WO-implementer-call-batching.md`.

### Prohibitions

- No second compaction path. `rg -n 'compact\(' extensions --glob '!*test*'` shows the one call it shows today.
- Checkpoint compactions are untouched: the handler still returns before any work when `customInstructions` holds `CHECKPOINT_MARKER`. A row asserts the brief is not appended there.
- No summary text is dropped or rewritten. The brief is appended; the model's summary is passed through unchanged.
- No new subagent predicate. Use `process.env.PI_IS_SUBAGENT === "1"`, set on every spawn at `extensions/subagent-async/rpc.ts:233` and read by `extensions/modes.ts:236` (moved citation: the `PI_SUBAGENT_` variables are worktree and depth guards).

### Implementation Specification

Two commits, in this order. The settings commit must not land without the first.

**1. Brief survives compaction.** In the `session_before_compact` handler, when the session is a subagent session and the compaction is not a checkpoint compaction:

- Take the first user message from `event.branchEntries`.
- After `compact()` returns, append it to `result.summary` under a fixed heading, verbatim.
- If a previous compaction's summary is in the summarised span, the appended section appears once in the new summary, not twice. Strip the earlier appended section from the summariser's input, or from its output; say which in the report.
- A subagent session with no user message is a broken state: the compaction fails with `{ cancel: true }` and a notice naming the session (owner 2026-12-03, Q1 ruling "fail the compaction for subagents", applied to this case; moved mechanism). A throw does not fail it: pi's runner records the throw and goes on, so the default summariser runs (`dist/core/extensions/runner.js:827`, `emit`). This applies on the threshold path and on the subagent checkpoint path. The original "throw" wording is superseded.

**2. Settings.** In `settings.json`:

```json
"compaction": {
  "keepRecentTokens": 50000,
  "modelOverrides": {
    "opencode-go/deepseek-v4.1-flash": { "reserveTokens": 780000 },
    "openrouter/deepseek/deepseek-v4.1-flash": { "reserveTokens": 828576 }
  }
}
```

The windows are 1,000,000 and 1,048,576 (`~/.pi/agent/models-store.json`), so both routes trigger at 220,000. Derive the reserve from the window in the test, not from these literals.

### Invariants

1. A subagent's first user message is present, byte for byte, in the context of every request after a compaction.
2. It is present once.
3. A seat session's compaction output is what it was before this order, except that its kept recent span is `keepRecentTokens` 50000 instead of pi's default 20000 (owner 2026-12-03).
4. A checkpoint compaction's summary is the text `checkpoint.ts` composed. For a subagent session that text ends with the brief section, appended verbatim by the shared helper (owner 2026-12-03, Q2 (a)); a seat's is unchanged.
6. In a subagent session, a threshold compaction whose fleet call cannot run or throws fails the compaction with an error naming the cause; pi's default summariser never runs for a subagent (owner 2026-12-03, Q1 (a)). A seat keeps today's behaviour.
5. Both fleet routes trigger at the same token count.

### Verification Criteria

- Row per invariant 1–4, with `compact()` stubbed. Vary: one compaction and two; a brief shorter and longer than `keepRecentTokens`; subagent and seat session.
- Row for invariant 5 that reads each route's `contextWindow` from the model registry and asserts `window - reserveTokens` is equal across the overrides.
- Each row's red-turning mutation, run alone.
- `bun test` green on the tip.

### Structural Risks

- **`keepRecentTokens` is global.** It also applies to seat compactions. It changes what every checkpoint compaction keeps, from about 20k to 50k: accepted (owner 2026-12-03, above).
- **Running subagents.** A run above 220k when the setting lands compacts on its next turn. Land the settings commit when no subagent is running, or say in the report which runs were live.
- **Summary size.** A long brief is carried in every later request. Report the largest brief in `~/.pi/agent/sessions` since 2026-11-16.

### Context

Found while implementing (2026-12-03): `bun test` loads `.env.test`, which sets `PI_IS_SUBAGENT=1` in every run, so the predicate reads true in any test that does not scrub. `tests/summary-ownership.test.ts` scrubs the gate env (`scrubSubagentEnv`, `tests/helpers/subagent-env.ts`) for its seat rows. A throw from a `session_before_compact` handler does not stop a compaction: pi's runner records it (`dist/core/extensions/runner.js`, `emit`) and pi's default summariser runs. `{ cancel: true }` aborts it (`dist/core/agent-session.js`, `result?.cancel`).

Measured over pi sessions 2026-11-16 to 2026-11-27 (4.2B tokens, 71% in subagents):

- An implement run starts at 23k tokens and reaches a median of 211k, maximum 428k. 105 runs used 2,012M tokens.
- Tool-error rate is flat (2.3–3.2%) up to 300k. Above 300k, edit misses rise from 3–6% to 15%.
- At 200k an implement run is a median 66% done; 53% have committed; 39% make no further edit. At 150k those are 51%, 43% and 20%, which is why the cap is not lower.
- 88% of implement edits touch a file read or edited within the last 30k tokens of context; 5% reach back more than 60k. Hence `keepRecentTokens` 50000.
- A 200k cap replayed over the implement runs saves 565M tokens (28%), with at most two compactions in a run.

After landing, measure with `docs/data/seat_burn.py` over a week and compare implement tokens per run with the 17.4M median above.

### Completion Report Format

Standard (`skills/work-order-template/SKILL.md` § Completion Report Format).
