---
title: "Seat — Mira"
type: reference
status: active
date: 2026-12-19
seat: mira
---

# Mira

Primary tooling integrator. Gate, merge and push pi-config and agent-chat.
[Integrators](../integrators.md) assigns lanes and operations.
[Handoff](rokusho.md#handoff-to-mira-2026-12-18) records the transfer.

## Backlog

| item | state | because | carrier |
|---|---|---|---|
| Operations and trials handoff | running | Verify access, runbooks, active work and measurement ownership with rokusho before taking coverage | `docs/integrators.md` |
| Move the private work map to asks | ready | Deploy authenticated code, verify phone and desktop access, then confirm removal of the Claude artifact with rokusho | `work-orders/WO-work-scheduling.md` point 7 |
| Work scheduling and the work map | ready | Agree the item and feature format with rokusho, then map the backlog with Jerry for tfd | `work-orders/WO-work-scheduling.md` |
| Review exhaustion handoff | ready | Pin the tracker key and the finished state with #85 | `work-orders/WO-review-exhaustion-handoff.md` |
| Reject contradictory review reports | blocked | Needs the report reader shared with #85 | `work-orders/WO-review-report-lines.md` |
| Experiment retro: row 10 | blocked | Charlie's landing | `work-orders/WO-experiment-retro.md` |
| Experiment retro: row 12 | ready | Record the bun suite results | `work-orders/WO-experiment-retro.md` |
| Dynamic lanes | ready | Plan start and stop signals, routing, capacity and lifecycle | `work-orders/WO-dynamic-lanes.md` |
| Daily Astra sweep, pre-merge review, GPT restarts and dispatch | ready | Plan pi-only changes with Jerry; retain Claude mechanisms | `work-orders/WO-drop-claude-workarounds.md` |
| Backfill OpenAI usage from 2026-12-16 09:46:08 UTC to each seat's reload | blocked | Mira needs a reload; Jerry restarted 2026-12-18 20:58 UTC | pi-config#83 |
| GPT overage after the chat-efficiency changes | blocked | Needs reload and backfill | `docs/investigations/measure-first.md` |
| Jerry tool trial: keep, revert or extend | blocked | Measure through 2026-12-19 21:00 UTC against the baseline | `work-orders/WO-astra-tooling.md` stage 4 |
