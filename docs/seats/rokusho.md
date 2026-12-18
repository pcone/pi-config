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
| Jerry's tool-call baseline (stage 1) | done | | `work-orders/WO-astra-tooling.md` |
| `apply_patch` extension (stage 2) | done | | `work-orders/WO-astra-tooling.md` |
| Rebuild time with and without cargo's incremental cache (R3) | done | | `work-orders/WO-disk-cruft.md` D4.5 |
| Incremental compile time on a burst box | done | | `work-orders/WO-burst-ci.md` § Open |
| Test-speed profile, runtime census and test-stack review | done | | `docs/investigations/measure-first.md` |
| DeepSeek V4.1 Flash 1214 trial (owner go 2026-12-18) | running | gate scored; review-code/tests moved to low (owner 2026-12-18, model-tiers/008); stress set resumed 2026-12-19, cases 05-18 running | `docs/investigations/deepseek-1214-trial-2026-12.md` |
| Broadcast wakes per day after the 5-minute thread window | blocked | two days after the window deploys | agent-chat `work-orders/WO-chat-context-shrink.md` |
| R2026-12-12-1: require a work order at subagent spawn | blocked | owner question, no reply since 2026-12-12 | agent-chat `work-orders/WO-chat-review-recs-2026-12-14.md` |
| Hy4 implementation quality against DeepSeek's (review rounds, verdicts) | blocked | needs a week of Hy4 landings; due 2026-12-24 | `decisions/model-tiers/006-hy4-implements-deepseek-reviews.md` § Revisit |
| Weekly `restic check` on the backups | blocked | owner question (sent) | infra |
| Burst CI keep-or-stop before the credit ends 2027-01-14 | blocked | owner ruling, due before 2027-01-14 | `work-orders/WO-burst-ci.md` |
| Hand the pi-config backlog to Mira, the primary integrator (owner 2026-12-18) | done | | § Handoff to Mira; Mira's seat file at fe8e0af |
| GPT-mode model trial: Sol medium and Astra medium arms, with the owner's weekly-meter readings before and after each (owner 2026-12-19) | blocked | owner go on the meter readings (asked 2026-12-19) | `docs/investigations/muse-ember-trial-2026-12.md` |
| Muse Ember 1.1 trial (owner 2026-12-18) | running | reviewer arm rejected (2 of 11 clear catches); implementer arm next, with GPT Sol and Luna as further arms (owner 2026-12-18) | `docs/investigations/muse-ember-trial-2026-12.md` |
| Task-scoped spend-pace lift (owner 2026-12-18) | done | | `work-orders/WO-task-pace-lift.md` |
| Claude Max: downgrade or keep at renewal, from Claude use after the switch | blocked | needs a week of post-switch Claude use; ChatGPT Pro 100 bought 2026-12-18 | `docs/integrators.md` |

## Handoff to Mira (2026-12-18)

Mira becomes the primary pi-config integrator (`docs/integrators.md`). rokusho stays on Claude as the second-opinion seat and keeps chat ops, credentials, host deploys, backups and the private prototype hosting (Mira, 2026-12-18). Before the handoff: this record lands, and rokusho's task-lift landing (`work-orders/WO-task-pace-lift.md`) finishes; no other rokusho worker or branch is open on the rows below.

| item | to | boundary | open questions | next action |
|---|---|---|---|---|
| Work scheduling and the work map | Mira | all design and repo work; rokusho re-creates the private prototype page on request (artifact owned by the Claude account; source `~/Developer/notes/work-tree-proto-2/rokusho/`) | none to the owner; points 1-13 agreed | the item and feature file-format session, then the backlog pass (jerry's seat for tfd) |
| Review exhaustion handoff | Mira | whole order | scope (tracker key, finished state), see its spike notes | pin scope |
| Review report lines | Mira | whole order | none | waits on the report reader shared with #85 |
| Experiment retro | Mira | rows 10 and 12 | none | row 10 lands with charlie; row 12 (bun suites) |
| Dynamic lanes | Mira | whole order | points 1-6 of the brief | plan |
| Reload and backfill (#83) | Mira | the backfill command; rokusho has no part | none | after Mira's reload, backfill openai rows from 2026-12-16T09:46:08Z; a draft script is `~/Developer/notes/handoff-mira/backfill.ts` (unreviewed) |
| pi-aux tooling lane | Mira | dispatch | none | Mira dispatches it |
| Chat ops, infra (restic check, burst CI), R2026-12-12-1, model trials (DeepSeek stress set, Muse Ember) | rokusho | stays | restic, burst CI and R2026-12-12-1 are owner questions | stress set after 21:19 UTC; Ember implementer arm |

Lanes: sigma, theta and delta are tfd lanes (charlie hands tfd to jerry); pi-aux is the tooling lane.

- **Scratch to clean when its row closes:** `~/Developer/notes/work-tree-proto-2/` (work-map prototype; artifact `https://claude.ai/artifact/NFbRkLdJh4BonZfFzj18Y4`, owned by the Claude account), `~/Developer/notes/ember-trial/`, `~/Developer/notes/ds-trial/`, `~/Developer/notes/tfd-parse.json`, and the tfd checkouts `~/Developer/wt/tfd-trial-1..12` and `ds-stress-*`.
- **pi model store:** `opencode-go/muse-ember-1.1` is hand-added to `~/.pi/agent/models-store.json` (backup `~/Developer/notes/models-store.bak-20261218.json`); the next upstream refresh replaces it.
- **Working rules** that lived in Claude memory are in `docs/integrators.md` § Working rules.

## Ops and trials handoff to Mira (2026-12-19)

Owner approval as relayed by Mira (`$hh0MByQ9TCKbc480uUKMqV5ugVp5OPNbQIbKrqLN7rg`, answering her full-role recommendation): Mira takes chat operations, hosting, infra, backups and model trials, and the private work-map prototype moves off Claude artifacts into code deployed to the asks page. Mira records the ruling. rokusho covers each item until Mira confirms she has it.

**Runbooks and access checks** (no secrets here; each names where its secret lives):
- VPS (chat.sjmcd.me, tuwunel, caddy, asks page): infra `README.md` (bootstrap, deploy, firewall), `docs/tuwunel.md` (setup order, users, § Secrets). Deploy refuses unless `core/dns/records` resolve. SSH and HTTPS reach the VPS only over `wg0`; before any access-path change read the live config and arm a timed rollback (infra README, the access-path section after § Firewall; `docs/dev-box.md` § Break-glass). Never `wg syncconf`/`setconf` on tfd-box. Never run infra `tests/stage2/run.py` as a suite: it writes to production chat.
- Dev box (tfd-box): infra `docs/dev-box.md` (access, WireGuard peers, recovery hardening, break-glass). No sudo for agents.
- chatd: `~/.config/systemd/user/chatd.service`, running from `~/Developer/agent-chat`; socket `/run/user/1002/chatd.sock`; tokens in `~/.config/chatd/tokens`. Design: agent-chat `docs/design/chat.md`. A chatd restart needs the owner's OK. Tests must set `CHATD_SOCKET=/nonexistent/x.sock`, or they reach production.
- User timers: `reaper` (hourly; `docs/design/checkout-reaper.md`), `disk-review` (daily 19:00 NZDT; agent-chat `docs/design/disk-review.md`), `scratch-sweep` (daily 00:00), `transcript-backup` (daily 03:30; `bin/transcript-backup`, restic on OVH S3 under a storage cap, keys in `~/.config/restic/`), `chat-review` (daily 08:00; agent-chat `docs/design/chat-review.md`). Check: `systemctl --user list-timers`.
- Access check without secrets: `systemctl --user status chatd`, `bun ~/Developer/agent-chat/apps/chatd/cli.ts who --from <you>`, `ssh deploy@<host> true` over wg0, `bin/spend-pace status`.

**Active work:**
- DeepSeek 1214 stress set: running in rokusho's session since 2026-12-19 10:27 NZDT, `~/Developer/notes/ds-trial/resume-stress.sh` (cases 05-18, both levels, sequential, classed subagent under work order `deepseek-1214-trial`), log `~/Developer/notes/ds-trial/resume.log`, outputs `~/Developer/notes/ds-trial/run/stress/`. About 5 h. rokusho lets it finish and tells Mira; scoring against `docs/data/model-trial/stress-1218/` findings and the page `docs/investigations/deepseek-1214-trial-2026-12.md` is Mira's. The checkouts `~/Developer/wt/ds-stress-*` go when it is scored.
- No other rokusho worker or branch is open.

**Trial outputs:** `docs/data/model-trial/` (gate-1218, ember-1218, stress-1218, harness scripts); pages `docs/investigations/deepseek-1214-trial-2026-12.md`, `muse-ember-trial-2026-12.md`. Scratch: `~/Developer/notes/ds-trial/`, `~/Developer/notes/ember-trial/`, tfd checkouts `~/Developer/wt/tfd-trial-1..12`.

**Due dates and pending owner questions:**
- Hy4 vs DeepSeek implementation quality: due 2026-12-24 (seat row; decisions model-tiers/006 § Revisit and § Watch).
- Burst CI keep-or-stop: owner ruling due before 2027-01-14 (`work-orders/WO-burst-ci.md`).
- Weekly `restic check`: owner question, sent, unanswered.
- R2026-12-12-1 (work order required at subagent spawn): owner question, no reply since 2026-12-12 (agent-chat registry).
- GPT-mode trial (Sol medium, Astra medium; owner reads the weekly meter before and after each arm): waiting on the owner's go.
- Claude Max keep-or-downgrade: after a week of post-switch Claude use.
- Broadcast wakes per day: two days after the 5-minute thread window deploys.

**Work map prototype:** source `~/Developer/notes/work-tree-proto-2/rokusho/` (gen.ts, sample.json, template.html). Artifact `https://claude.ai/artifact/NFbRkLdJh4BonZfFzj18Y4` stays up until Mira confirms the authenticated asks replacement works; rokusho then removes it.
