---
title: "The global default thinking level is medium"
type: decision
status: active
date: 2026-12-21
---

# The global default thinking level is `medium`

**Ruling (owner, 2026-12-21, chat to rokusho):** "Yeah go ahead" (`$V3XIxLQPXtf58jjpTVUplRRncX-3Aq6kKIG5nH6dQqY`), to rokusho's proposal to set `settings.json` `defaultThinkingLevel` to `medium`. Before it: "I do want to get those DeepSeek agents on high, but I believe medium as a default wouldn't work with them would it?" (`$lN7hJgY96rfxH5XYt6AYYPacO9dsq_wOcHWWiBbZ64U`).

**What.** `defaultThinkingLevel` is `medium`. It reaches every pi session and run that sets no level: a seat restarted without one, and a one-off `pi -p`.
- DeepSeek V4.1 Flash on opencode-go has no `medium` (its `thinkingLevelMap` maps it to `null`). pi-ai's `clampThinkingLevel` rounds a missing level up, so those sessions run `high`, as [subagents/047](../subagents/047-every-seat-on-high.md) asks of every seat.
- GPT models (Sol, Astra) run `medium`.
- Agents and seats that pin a level keep it: reviewers `low` ([008](008-review-seats-on-low.md)), the oracle `max`.

**Why.** On 2026-12-21 ten DeepSeek seats ran `max`: each had restarted without a level and taken the `max` default of [subagents/021](../subagents/021-effort-rebalance.md). One-off Astra review runs took it too. Reasoning is a small part of a run's tokens (one Astra run: 7k reasoning against 1.86M re-read context), but `max` is slower, and an unpinned run should not pick the costliest level.

**Not done by this change.** A running seat keeps its level until it restarts or its pane runs `/thinking high`.

> **Amended 2026-12-21** (owner `$6NncIXjsLgI9PlXsiuJLvYlwCMQVsdYEMdF8c1WZh7k`: "can we make the default for ds implementers low too", after `$BlgKTa3XYrnWW2UQdWItc98KWraF2-ujz7nMSCh9AiY` "Yeah let's make the default for DS sessions low, should orchestrators stay high though?" on the [stress-set result](../../docs/investigations/deepseek-1214-trial-2026-12.md)): DeepSeek V4.1 Flash implements at `low` on the fallback route, untested at that level (the trial's implementer arm never ran). Reviewers stay `low`. Orchestrator seats (the lanes, triage, release-ci, pi-config-qa) stay `high`: rokusho's recommendation, open with the owner with how the DeepSeek-only default is set.

> **Amended 2026-12-21** (owner `$nXoD-QCcmwt3F4Kh8wuKu9Vtpis5CnWT296pbiCPNj8`: "Yeah do it", to rokusho's proposal `$y3iwzAe-kMZ_9NEl-ZLpSIeHaK35QiSTYgj0uu21DEk` thread): `defaultThinkingLevel` is `low`. **What holds now:** new sessions and one-off runs start at `low`; a seat keeps the level stored in its session, which survives restarts because the supervisor resumes the session; orchestrator seats are set to `high` once with `/thinking high`; agent files pin their own level.
