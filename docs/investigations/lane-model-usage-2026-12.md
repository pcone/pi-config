# Lane orchestrator usage, for a stronger-model trial (2026-12-24)

**Asked** (owner 2026-12-24, `$jq3O0JzzWS8RHMMi9ZqCHASJsWD9gWNe8V9kz6ta1TI`): tokens a month used by the lane orchestrator seats, to cost a trial of a stronger model on those seats only. Candidates named: GPT 6.2 Sol, or Kimi K3.2 on its subscription.

**Deciding result, stated before measuring:** a subscription carries the lanes if its 5-hour quota and concurrency cover the lanes' peak 5-hour tokens and their overlap.

## Method

Each script reads `~/.pi/agent/sessions` assistant entries over the last 30 days. The lanes are the seats sigma, theta and delta, read from their working-directory session folders, so a lane run from another folder is missed: every figure is a lower bound.

```sh
python3 docs/investigations/lane-model-usage-2026-12/seat_tokens.py 30   # tokens per seat and model
python3 docs/investigations/lane-model-usage-2026-12/lane_tokens.py 30   # orchestrator-subagent sessions, by agents/orchestrator.md's opening line
python3 docs/investigations/lane-model-usage-2026-12/lane_conc.py        # windows with 1, 2 or 3 lanes calling
python3 docs/investigations/lane-model-usage-2026-12/lane_5h.py          # peak 5-hour tokens across the lanes
```

## Results (30 days to 2026-12-24)

- **Lane seats:** about 0.30B tokens (sigma 0.146B, theta 0.089B, delta 0.064B), about 3,000 calls. About 15M input, 280M cache reads, 3M output.
- **Orchestrator subagents:** 0.29B more over 17 sessions, all DeepSeek V4.1 Flash.
- **All other pi traffic:** about 12.5B.
- **Overlap:** of 194 five-minute windows with lane calls, 181 had one lane, 13 had two, none had three.
- **Peak:** 51.1M tokens over 394 calls in 5 hours (ending 2026-12-21 04:42 UTC).

## Kimi K3.2 (web, 2026-12-24)

K3.2 is K3.2 Flash. On vendor-run internal suites it scores 74.0 against DeepSeek V4.1 Flash's 70.6 (coding bench), and 48.0 against GPT 6.2 Sol's 71.5 (SWE-Index). kimi.ai lists 2 concurrent agent tasks on Plus and Pro and 4 on Max and Ultra, for Kimi's own apps; API billing is announced but not open. A user report (MoonshotAI/kimi-code#6562) has the Plus 5-hour quota tripping at 2–4M tokens.

## Kimi K3.1 Pro on Kimi Code (web, 2026-12-24)

- **Terms** (Kimi Code Community Guidelines, § Scope of Use): "Kimi Code subscriptions are for interactive use only"; "Don't use Kimi Code for non-interactive automation". Enforcement runs from limiting concurrent access to suspension. Kimi documents third-party harness use (Claude Code, OpenCode, Codex, Hermes) through `https://api.kimi.ai/coding/`.
- **Quota** (third-party, wokey.ai/kimi-code-limits; Kimi publishes no sizes): a Max window holds about 11.8M uncached input or 1.2M output of K3.1 Pro; cache reads barely count (one run, on K3); Pro is about 0.28× Max. The lanes' peak 5 hours (2.48M input, 0.63M output, 48.4M cache reads) is about 70% of a Max window; a month of lanes plus orchestrator subagents is about 45% of Max's monthly pool.
- **Concurrency:** no published number; an in-flight request limit set by risk control.

## OpenRouter list-price estimate (2026-12-24)

Last month's lane mix (15M input, 280M cache reads, 3M output) priced at `https://openrouter.ai/api/v1/models` list prices, per month; the second figure adds the orchestrator subagents. GPT 6.3 Astra $352 ($590); Qwen3.8 Max Prime $236 ($429); Grok 4.7 $188 ($355); Claude Opus 5.6 $176 ($295); Gemini 3.1 Pro preview $122 ($212); GLM 5.4 $107 ($199); GPT 6.2 Sol $88 ($148); Claude Sonnet 5.6 $88 ($148); DeepSeek V4 Pro $73 ($140); Kimi K3.1 Pro $70 ($126); DeepSeek V4.1 Flash, the lanes' model, $6 ($11). The counts are DeepSeek tokens, Claude's cache writes (1.25× input) are left out, and output volume will differ by model: about ±30%.

## Verdict

- Kimi K3.2 subscription for the lanes: **rejected**. The lanes' 51M-token peak 5 hours is more than 10× the reported Plus quota, and the model is a small step over the lanes' current one.
- Kimi K3.1 Pro subscription for the lanes: **rejected**. The quota fits on Max, but the terms forbid non-interactive automation, which the autonomous lanes are.
- Sol for the lanes: **inconclusive**, pending the owner's choice. It shares the GPT weekly limit with jerry and mira.
