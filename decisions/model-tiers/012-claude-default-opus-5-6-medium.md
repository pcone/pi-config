---
title: "Claude work defaults to Opus 5.6 at medium effort"
type: decision
status: active
date: 2026-12-22
---

# Claude work defaults to Opus 5.6 at medium effort

**Ruling (owner, 2026-12-22, chat to rokusho):** "cool yeah agreed on 5.6 medium being the new go to" (`$C_lP6rwcyQ0vmFTmJdombcPPaQfqc9BWtf6zOZjfTv0`). It answers rokusho's recommendation of Opus 5.6 at medium over Sonnet 5.6, which the owner had proposed (`$jLRRgQoDvHiFOGqM1ZRQKK2GusQqEI7YD4BTb9_Z_9Q`).

**What.** Claude seats and `worker-opus` run Opus 5.6 at medium effort. The Haiku agents (`worker`, `scout`) are unchanged ([settings/003](../settings/003-claude-code-subagent-tiers.md)).

**Why.** These are published figures only. Nothing was measured on our own sessions.

| Model and effort | Cost per task | Score |
|---|---|---|
| Opus 5.5 medium | about $2.45 (third-party write-up, unconfirmed on AA's own page) | 48 |
| Opus 5.6 medium | about $1.58 | 59 |
| Opus 5.6 low | $1.42 | 59 |
| Sonnet 5.6 high | $1.40 | 54 |
| Sonnet 5.6 xhigh | $2.80 | 57 |

Scores are on the Artificial Analysis Intelligence Index v5.1.
- **Sonnet 5.6 was rejected.** At Opus 5.6 low's cost it scores 5 points lower. On Terminal-Bench 4.1 and AA-Briefcase it trails Opus 5.5.
- **Opus 5.6 against 5.5:** Anthropic reports similar or lower cost per task at default effort. It regressed on AA-Briefcase (1758 against 1789).

Sources: [Anthropic's announcement](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) and [Artificial Analysis](https://artificialanalysis.ai/articles/claude-opus-5-6-and-sonnet-5-6).

**Low against medium.** On the index the two score the same, and low costs about 10% less ($1.42 against $1.58). The index uses short tasks; long review and design work was not measured. The owner chose medium.

**Not done by this decision.** A seat changes model when its `/model` or its settings change. `~/.claude/settings.json` holds `model: opus` and `effortLevel: high`, and only the owner edits that file. `worker-opus` names the `opus` alias, so it follows that alias.
