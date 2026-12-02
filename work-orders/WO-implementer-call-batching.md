# Work Order

### Metadata

- **work_order_id**: WO-implementer-call-batching (slug; number at dispatch)
- **parent_plan_id**: token-usage review 2026-11-27 (`decisions/checkpoint/007-seat-threshold-200k.md`)
- **sequence_position**: 2 of 2
- **routed_to**: implement
- **invariant_exhaustiveness**: implicit
- **priority**: normal
- **estimated_complexity**: trivial
- **review_policy**: skip — an agent-spec wording change; no invariant can fail.

### Task Summary

**One-sentence description**: Tell implementers to issue independent commands in one turn.

**Goal**: `agents/implement.md` carries one short rule on batching tool calls, and a week of runs shows whether calls per turn moved.

### Premise

Implementers issue one tool call per turn where they could issue several. From 2026-11-16 to 2026-11-27 they averaged 1.10 calls per turn (11% of turns carried more than one), against 1.29 and 1.33 for the two reviewer roles. 30% of their calls returned under 300 characters, and the turns carrying those calls re-read 722M tokens of context, 36% of implement usage.

Probe: recompute calls per turn for the implement role over the same window. If it is above 1.3, report `PREMISE FALSIFIED`.

### Preparatory refactor

`none`. One paragraph in one spec file; `rg -n -i 'batch|one call|single call' agents/implement.md` has no rule to extend.

### Rulings

- Owner 2026-11-27, token-usage review, on the levers (context caps, call batching, prompt trim): "agree on your levers".

### Scope

**In scope**: `agents/implement.md`.

**Out of scope**: the reviewer specs, which already batch; `APPEND_SYSTEM.md`.

### Prohibitions

- No rule that trades a check for a turn. The text does not tell the implementer to skip, shorten or merge a verification step.
- No turn budget or cap. `rg -n -i 'turn (cap|budget|limit)' agents/implement.md` is unchanged.

### Implementation Specification

Add one rule to `agents/implement.md`, where it states how to use tools:

- When the next commands do not depend on each other's output, send them as tool calls in one turn, or chain them in one `bash` call.
- A command whose only useful output is its exit status joins the command that follows it (`git add … && git commit …`, `cargo build -q && …`).
- Commands whose output decides the next step stay separate.

State the reason in one sentence: each turn re-reads the whole context.

### Invariants

Implicit: the spec still parses, and the subagent harness loads it (`bun test` rows for agent specs pass).

### Verification Criteria

- `bun test` green.
- One week after landing, calls per turn for the implement role, by the same computation as the premise. Report the number; there is no pass mark.

### Structural Risks

- A weaker model may chain commands that do depend on each other. Watch the first runs for a failed step hidden inside a chain.

### Context

The measurement scripts used for the premise are not in the repo. `docs/data/seat_burn.py` reads the same logs and is the place to add a calls-per-turn column.

### Completion Report Format

Standard (`skills/work-order-template/SKILL.md` § Completion Report Format).
