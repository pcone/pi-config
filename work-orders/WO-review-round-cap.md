# WO-review-round-cap — a fourth review round is refused, not just discouraged

Status: **approved** (owner 2026-12-21). Carrier: rokusho (stage 2 only).

> **Stage 1 folded into [WO-review-exhaustion-handoff](WO-review-exhaustion-handoff.md) (2026-12-21, Mira as its carrier, `$IYEBhWx0FX6yM-f1ApU03n7yIjzx7qtgKOV13Zw88GU`).** Stage 1 as written keyed the count per implementer, against [059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md)'s 2026-12-18 note (one budget per work order across implementers). It also missed reviews re-run through `subagent_resume`, which [006](../decisions/subagents/006-review-loop-control.md) requires. Branch `rokusho/review-round-cap` (unpushed) is input to that order for its fail-closed reservation, not an accepted mechanism.

## Ruling

Owner, chat to rokusho, 2026-12-21: "yeah sounds good" (`$0hPEgzaXCC24IKQ4_vXpxVbKu-cyX8LRE5JIizq-iPQ`). This answered rokusho's recommendation (`$NQTCaV1aStu8RHThQYYebsdZ_676OOEUup5q_PYji2c` thread), which had two parts:
- make the 3-round cap a hard stop in pi;
- add the same counter for Claude Code reviewers, as a hook keyed on the work order.

It followed WO-2026-125 (agent-chat), where a Claude seat ran a fourth review round on one stage. The cap lives in [subagents/006](../decisions/subagents/006-review-loop-control.md) § Round cap, and [059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) makes exhaustion a finished state.

## What the code does today

`extensions/subagent-async/index.ts` `recordReviewerSpawn` increments `reviewRounds` once per reviewer spawn of kind `implementation` or `tests`, and sets `reviewCapReached` at 3.
- Only the missing-reviewer nudge reads the flag (`spawn.ts:651`). Nothing refuses a fourth spawn.
- The count is per spawn, not per round. One round with both reviewers counts 2, so the flag trips during round 2.
- A failed record is caught and only logged (`index.ts` around 1788), which is a fallback on the gate's path.

## Change

**Stage 1 (pi).**
- **Round count.** A round is one review pass. For each kind, count that kind's spawns under the implementer. Its round number is the highest of those counts.
- **Refusal.** A spawn that would make any kind's count 4 is refused before it starts. The tool error names the state, "review exhausted: 3 rounds used; replan (059)", and spawns nothing.
- **Plan reviews** stay uncounted, as today.
- **A failed tracker write** fails the spawn instead of being logged and ignored.
- Rows cover:
  - code and tests reviewers spawned together count one round;
  - the third round passes;
  - the fourth is refused;
  - a plan review does not count;
  - a write failure refuses the spawn.

**Stage 2 (Claude Code).**
- A `PreToolUse` hook on `Agent` counts review dispatches per work order. A review dispatch is a prompt that names `agents/review-code.md` or `agents/review-tests.md`, and its work order is the `WO-…` id the prompt names.
- The hook blocks a fourth dispatch of one kind for one order and stage, with the same message.
- Registering the hook needs an entry in `~/.claude/settings.json`. Only the owner edits that file, so this stage ships the script plus the exact entry for him to add.
- The budget is per work order and resets only at the dispatcher's re-plan, the same boundary WO-review-exhaustion-handoff pins. A prompt token never resets it. Round semantics are reconciled with that order before this stage dispatches.

## Prohibitions

- No configurable cap and no override flag. 006 sets 3.
- No second counter in pi: stage 1 changes `recordReviewerSpawn` and its readers in place.
