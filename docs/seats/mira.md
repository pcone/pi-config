---
title: "Seat — Mira"
type: reference
status: active
date: 2026-12-19
seat: mira
---

# Mira

Primary tooling integrator. Gate, merge and push pi-config, agent-chat and infra. Own chat operations, hosting, backups and model trials.
[Integrators](../integrators.md) assigns lanes and operations.
[Handoff](rokusho.md#handoff-to-mira-2026-12-18) records the transfer.

## Priority

[Priority, 2026-12-19](../../decisions/sessions/011-tooling-operations.md#priority): put chat repairs and work organization first. Run the [work map and scheduling](../design/work-scheduling.md#work-map-delivery-plan-draft) alongside chat repairs. Use that work to settle lane dependencies. Reviews and automation, models and cost, then operations projects follow. Bring small, high-impact tasks forward alongside lanes. Keep incident response and routine operations running.

Use [regular Go workers](../../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md) for fresh builds. [Fallback](../design/subagent-tools.md#review-completion-and-handoff) needs DeepSeek V4.1 Flash implementing and Astra reviewing. Verify both providers before dispatch. Leave held workers in place.

## Backlog

| item | state | because | carrier |
|---|---|---|---|
| Operations and trials handoff | done | | [Access checks](../integrators.md#areas-without-a-lane) |
| Repair the sibling import list and chat client audit | done | Agent-chat `d8c1705` closed #45 and #55. Both checkouts reproduce the recorded lists | agent-chat `work-orders/records/WO-2026-122-import-source.md` |
| Retire the old Mira–rokusho DM | done | Agent-chat `8a115ec` records the 2026-12-20 NZDT restart. Verified OVH restore, two-way delivery and departure from the old room | [TL3](../reviews/tooling.md#tl3--which-dm-room-a-split-pair-uses) |
| Recover question posts and replies after a lost response | blocked | Evidence plan drafted (`5e4946e`). The probe needs the replay’s local fixtures. Distinguish late writes from failures and check delivery separately before choosing a repair (#58–61) | agent-chat `work-orders/WO-asks-recovery.md` |
| Release mail when a reply-wait ends | blocked | Socket admission landed (`05e13d3`). The queue plan (`28e14ae`) needs a ruling on who can take mail during rename. Await Opus to prepare the ask | agent-chat `work-orders/WO-wait-lifetime.md` § Acknowledgment and rename |
| Host the sample work map on asks | handed off | Rokusho landed the sample at agent-chat `1a65e47` and owns rollout with plain asks. Sign-out was fixed at `f532f6f` | [Delivery plan](../design/work-scheduling.md#work-map-delivery-plan-draft) |
| Work scheduling and the work map | running | [Offline preview and stage waits](../design/work-scheduling.md#work-map-delivery-plan-draft) landed in agent-chat `8e547ec` and `2713f17`. [Local replay](../design/work-backlog-draft.md#linked-question-replay-proposal) drafted in `5e4946e`, not built. Continue [inventory reconciliation](../design/work-backlog-draft.md#reading-the-sample) independently | `work-orders/WO-work-scheduling.md` |
| Keep DM rooms across peer renames | blocked | Direct index failed integration. Needs fallback routing before #47 and #43 | agent-chat `work-orders/WO-dm-room-continuity.md` |
| Report conflicting DM rooms without choosing one | blocked | [TL4](../reviews/tooling.md#tl4--what-answers-a-waiting-question-across-dm-rooms): pin a split independently of rename. Needs the index and wait cleanup | agent-chat #44 |
| DeepSeek V4.1 Flash 1214 trial (owner go 2026-12-18) | ready | Score completed pairs blind. Separate timed-out runs from misses and check their causes before retries | `docs/investigations/deepseek-1214-trial-2026-12.md` |
| R2026-12-12-1: require an order id or an explicit ad-hoc marker at spawn | blocked | The owner approved measurement only. The [spawn proposal](../design/work-backlog-draft.md#spawn-declarations-and-spend) has no recorded approval or question id | agent-chat `work-orders/WO-chat-review-recs-2026-12-14.md` |
| Hy4 implementation quality against DeepSeek's (review rounds, verdicts) | blocked | needs a week of Hy4 landings; due 2026-12-24 | `decisions/model-tiers/006-hy4-implements-deepseek-reviews.md` § Revisit |
| Weekly `restic check` on the backups | blocked | owner question (sent) | infra |
| Burst CI keep-or-stop before the credit ends 2027-01-14 | blocked | owner ruling, due before 2027-01-14 | `work-orders/WO-burst-ci.md` |
| GPT-mode model trial: Sol medium and Astra medium arms, with the owner's weekly-meter readings before and after each (owner 2026-12-19) | blocked | owner go on the meter readings (asked 2026-12-19) | `docs/investigations/muse-ember-trial-2026-12.md` |
| Muse Ember 1.1 trial (owner 2026-12-18) | ready | reviewer arm rejected (2 of 11 clear catches); implementer arm next, with GPT Sol and Luna as further arms (owner 2026-12-18) | `docs/investigations/muse-ember-trial-2026-12.md` |
| Claude Max: downgrade or keep at renewal, from Claude use after the switch | blocked | needs a week of post-switch Claude use; ChatGPT Pro 100 bought 2026-12-18 | `docs/integrators.md` |
| Retire the private work map | blocked | Wait for a usable map with all data, verify phone and desktop access, then confirm removal with rokusho | `work-orders/WO-work-scheduling.md` point 7 |
| Deliver stop reports without prompting for reviewers (#92) | done | Landed at `4aff1d4` (WO-2026-117) | `work-orders/WO-2026-117-review-gate-stop-report.md` |
| Require delivered reviewer verdicts (#85) | planning | Pin normal and recovered delivery. Extend the report reader from #92 | `work-orders/WO-review-report-lines.md` |
| Reject contradictory review reports | blocked | Needs the verdict reader shared with #85 | `work-orders/WO-review-report-lines.md` |
| Review exhaustion handoff | blocked | Needs #85 and the shared verdict reader. Rokusho dispatches Claude workers; Mira's pi dispatch waits for enforcement | `work-orders/WO-review-exhaustion-handoff.md` |
| Experiment retro: row 10 | blocked | Charlie's landing | `work-orders/WO-experiment-retro.md` |
| Experiment retro: row 12 | done | | [Bun profile](../investigations/bun-profile-2026-12.md) |
| Select the worker route at dispatch | replan | The order no longer pins a lane or route. Settle model authority and admission for the launch | [Lane placement replan](../../work-orders/WO-dynamic-lanes.md#replan-lane-placement-and-pickup) |
| Dynamic lanes | planning | Specify claim and context transfer by handoff or session history. Start and stop signals and capacity remain open | `work-orders/WO-dynamic-lanes.md` |
| Dispatch cost evidence | blocked | Integration rejected the time-based match after three rounds. Needs fallback routing | [Audit restart](../../work-orders/WO-dynamic-lanes.md#audit-restart-point-3) |
| Daily Astra sweep, pre-merge review, GPT restarts and dispatch | ready | Plan pi-only changes with Jerry; retain Claude mechanisms | `work-orders/WO-drop-claude-workarounds.md` |
| Reconcile missing OpenAI usage from 2026-12-16 09:46:08 UTC | blocked | Needs verified metadata: Jerry's rows overlap the proposed replay | [Recovery plan](../investigations/openai-ledger-gap-2026-12.md#recovery-plan) |
| GPT overage after the chat-efficiency changes | blocked | Needs reconciled spend for the comparison window | `docs/investigations/measure-first.md` |
| Jerry tool trial: keep, revert or extend | blocked | Measure through 2026-12-19 21:00 UTC against the baseline | `work-orders/WO-astra-tooling.md` stage 4 |

### Rename evidence for the queue plan

Agent-chat [#52](https://github.com/pcone/agent-chat/issues/52) (`4bfa143`): both names can take the same message. Sorting incoming mail can also discard a different message. [#57](https://github.com/pcone/agent-chat/issues/57) (`6c819ef`): pi acknowledges a new message on the old connection. The new queue keeps it and rejects the next acknowledgment in that room.

Keep the outcomes as regression checks. Both probes assume the new connection can act before transfer: #52 waits for its marker write to start; #57 waits for injection and any acknowledgment it sends synchronously. If admission waits for transfer, release the transfer independently of those events.
