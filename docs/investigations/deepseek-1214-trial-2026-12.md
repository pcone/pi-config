---
title: "DeepSeek V4.1 Flash 1214: reasoning level for reviewers, and the implementer model"
type: investigation
status: planned
date: 2026-12-15
by: rokusho
gates: decisions/model-tiers/006 (implementer and reviewer models); docs/thinking-levels.md (the `low` ban)
---
# DeepSeek V4.1 Flash 1214 trial (2026-12)

Owner 2026-12-15 (`$RVinCc2BGmNhqsACgbANmFvcypxSPUSEQ8cZ9Cbs_1c`): "Yeah let's trial it. Also worth investigating what ds on low would look like for implementers?"

Owner 2026-12-18 (`$8dZ7KUyi_p9FVQmnXk842F9poArV6bY6bNPTeXh9mrg`): "Yeah this sounds good, let's run the trial now", to the proposal that added the stress set below.

## Expect

Written before any run.

- **Reviewers, `high` vs `low` on 1214.** If `low` catches at least as many known defects as `high` across the 10 landings, at no more than 70% of `high`'s tokens, review seats move to `low`. Otherwise they stay on `high`.
- **Reviewer stress set (added 2026-12-18, before any run).** Kept apart from the 10-case gate, which decides alone. The set is the 18 Hy4 implementer runs of 12-10..12-17 whose first review was REJECT_AND_REWORK, each reviewed from its pre-fix diff with the original brief, tools and role, plus clean controls (changes that landed with no later defect). Each arm runs once at `low` and once at a fresh `high`, blind to the original review. Score each HIGH the original review found and the rework confirmed, by defect, not by verdict; count a HIGH raised on a clean control as a false positive. The set is drawn from `high`'s own catches, so it is biased towards `high`. Its result is reported beside the gate's. Any confirmed HIGH that the fresh `high` finds and `low` misses is listed by case and goes to the owner with the verdict.
- **Implementers, Hy4 Flash vs DeepSeek 1214 at `high` and at `low`.** A DeepSeek arm replaces Hy4 only if its diffs draw fewer HIGH and MEDIUM review findings than Hy4's in at least 5 of 6 pairs, with no more stop-reports, at no more than 1.5× Hy4's cost. When both DeepSeek arms pass, `low` wins unless `high` passes in 6 of 6 and `low` does not. Otherwise implementers stay on Hy4.

## Preconditions

- Go serves 1214. Our request logs carry only `deepseek-v4.1-flash`; confirm the version from Go's console or model list before the first run, or record that it cannot be confirmed and treat the result as "whatever Go serves on <date>".
- The runs bill the Go allowance; start them on a day with allowance left.
- Go has no `medium` for this model: pi-ai's `clampThinkingLevel` maps it to `high`. Confirm that `low` reaches the provider as a distinct level (its reasoning tokens differ from `high`'s on one brief) before the first scored run.

## Data

- Reviewer arm: 10 landed tfd or pi-config changes with a defect found later (the defect is the answer key), chosen before any run and listed here with their shas.
- Implementer arm: 6 landed work orders not used in decision 006's trial, each run from its own base sha and brief.

## Method

Harnesses: `~/Developer/notes/implementer-trial/run1.sh` and `~/Developer/notes/reviewer-trial/run1.sh`, parametrised on model and level, land under `docs/data/model-trial/` as the first commit of this page's result.

One variable per comparison (`docs/design/experiments.md`). Reviewer arms differ only in level: same model, system prompt, brief, tools and checkout. In the stress set, `low` is compared with the fresh `high` run, never with the original review, which ran under the production prompt. Implementer comparisons are pairwise: Hy4 `high` vs DeepSeek `high` varies the model, DeepSeek `high` vs DeepSeek `low` varies the level. Every implementer arm gets the same brief and the same reviewers.

Bias to control: a DeepSeek reviewer judging a DeepSeek implementer shares its blind spots, so it would favour the DeepSeek arms. Each implementer diff is also reviewed blind by a second lab's model (Hy4 Flash), and the rule above applies to each reviewer's findings separately; the arms must pass under both.

## Result

Not run.

## Limits

n=10 and n=6 separate only large differences. Self-reported stop-reports are read from each run's final message.

## Verdicts

None yet.
