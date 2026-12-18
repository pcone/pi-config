---
title: "Seat — pi-config integrator"
type: reference
status: active
date: 2026-12-17
seat: rokusho
---

# pi-config integrator

Gate, merge and push pi-config. Also runs chat ops on tfd-box and the infra repo. The chatd stop hook reads the table below (agent-chat `work-orders/WO-seat-backlog-stop.md`). Rewrite rows as state changes; never append history.

## Backlog

| item | state | because | carrier |
|---|---|---|---|
| Reload jerry and mira, then backfill their openai ledger rows from 2026-12-16T09:46:08Z | blocked | owner runs `/reload`; the auto-mode check refuses mine (asked 2026-12-16) | pi-config#83 |
| GPT overage after the chat-efficiency changes | blocked | Jerry and Mira still run their 2026-12-13 code, so no change is loaded to measure; waits on the reload row | `docs/investigations/measure-first.md` |
| Jerry's tool-call baseline (stage 1) | done | | `work-orders/WO-astra-tooling.md` |
| `apply_patch` extension (stage 2) | done | | `work-orders/WO-astra-tooling.md` |
| Rebuild time with and without cargo's incremental cache (R3) | done | | `work-orders/WO-disk-cruft.md` D4.5 |
| Incremental compile time on a burst box | done | | `work-orders/WO-burst-ci.md` § Open |
| Test-speed profile, runtime census and test-stack review | done | | `docs/investigations/measure-first.md` |
| Jerry trial launch (stage 3): restart Jerry with `apply_patch` and the trimmed tool set | blocked | owner OK to restart Jerry's seat; and Jerry's reload first, so the trial measures one change |  `work-orders/WO-astra-tooling.md` |
| Record eleven past results as experiment pages | running | rows 1–9 and 11 done; row 10 with charlie to land; row 12 (bun suites) next | `work-orders/WO-experiment-retro.md` |
| DeepSeek V4.1 Flash 1214 trial (owner go 2026-12-18) | running | gate scored; review-code/tests moved to low (owner 2026-12-18, model-tiers/008); stress set paused at 5/18, resumes after 21:19 UTC | `docs/investigations/deepseek-1214-trial-2026-12.md` |
| Broadcast wakes per day after the 5-minute thread window | blocked | two days after the window deploys | agent-chat `work-orders/WO-chat-context-shrink.md` |
| R2026-12-12-1: require a work order at subagent spawn | blocked | owner question, no reply since 2026-12-12 | agent-chat `work-orders/WO-chat-review-recs-2026-12-14.md` |
| Hy4 implementation quality against DeepSeek's (review rounds, verdicts) | blocked | needs a week of Hy4 landings; due 2026-12-24 | `decisions/model-tiers/006-hy4-implements-deepseek-reviews.md` § Revisit |
| Weekly `restic check` on the backups | blocked | owner question (sent) | infra |
| Burst CI keep-or-stop before the credit ends 2027-01-14 | blocked | owner ruling, due before 2027-01-14 | `work-orders/WO-burst-ci.md` |
| Harness refuses a review report whose parallel-mechanism line contradicts its verdict (owner 2026-12-18) | blocked | needs the report reader shared with #85; scope with the exhaustion handoff | `work-orders/WO-review-report-lines.md` |
| Planned-work tree on the asks page, and scheduling work as data (owner 2026-12-18) | blocked | prototype sent; waiting on the owner's feedback, and on a parallel session for the scheduling design | `work-orders/WO-work-scheduling.md` |
| Review rounds counted per work order, and the exhausted-review handoff (owner 2026-12-18) | running | pinning scope (tracker key, finished state) while trial runs | `work-orders/WO-review-exhaustion-handoff.md` |
