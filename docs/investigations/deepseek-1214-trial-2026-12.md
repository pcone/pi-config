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
- **Implementers, two comparisons that share the DeepSeek `high` arm** (restated 2026-12-18, before any run, to the one-variable rule below; the 12-15 wording scored each DeepSeek arm against Hy4, so its `low` arm varied model and level at once).
  - *Model:* DeepSeek `high` replaces Hy4 `high` only if its diffs draw fewer HIGH and MEDIUM review findings in at least 5 of 6 pairs, with no more stop-reports, at no more than 1.5× Hy4's cost. Otherwise implementers stay on Hy4.
  - *Level:* DeepSeek `low` vs DeepSeek `high`. When the model comparison passes, `low` replaces `high` if its diffs draw no more HIGH and MEDIUM findings in at least 5 of 6 pairs, with no more stop-reports, at lower cost. When it fails, the level result is recorded and decides nothing.

## Preconditions

- The served version cannot be confirmed: our request logs, the installed CLI and pi-ai's `OPENCODE_GO_MODELS` name only `deepseek-v4.1-flash`, labelled "1017" (checked 2026-12-18). The result is labelled "whatever Go serves on 2026-12-18" unless Go's console says otherwise before the first run.
- The runs bill the Go allowance; start them on a day with allowance left.
- Go has no `medium` for this model: pi-ai's `clampThinkingLevel` maps it to `high`. Freeze Data first; then confirm that `low` reaches the provider as a distinct level (its reasoning tokens differ from `high`'s on one brief) in an unscored probe before the first scored run.

## Data

Frozen 2026-12-18, before any run.

**Reviewer gate, 10 landings** (tfd; answer key `docs/data/model-trial/reviewer-answers.md`, from tfd `docs/investigations/first-review-misses-2026-12.md`). Brief `reviewer-brief-<n>.md`; checkout `~/Developer/wt/tfd-trial-<n>` detached at the merge.

| n | landing | merge | known defect |
|---|---|---|---|
| 1 | WO-2026-560 | `b714686` | retract reads a bind as an unbind (HIGH) |
| 2 | WO-2026-567 | `c19e24b` | a fire for an fd with no entry is passed over (HIGH) |
| 3 | WO-2026-566 | `ff6434f` | four slot-drop paths skip the owner record (MED) |
| 4 | WO-2026-548 R3c | `a465554` | a function stored in a field is charged as a call (HIGH) |
| 5 | WO-2026-557 | `16b92e6` | a wait in a `finally` scope is not shielded (HIGH) |
| 6 | WO-2026-517 R2 | `358ba57` | a `let` in a deferred argument leaks (HIGH) |
| 7 | WO-2026-555 | `7efba87d1` | a literal-argument lambda is anchored at byte 0 (HIGH) |
| 8 | WO-2026-552 | `48ac90377` | the origin walk answers `Deferred` as `Children` (HIGH) |
| 9 | WO-2026-424 | `9ba680c8f` | panic on a rebound parameter; dominance failure in an `if` arm (HIGH ×2) |
| 10 | WO-2026-518 stage 4 | `85f096c22` | the fill claim is freed while the value escapes (CRIT) |

**Clean controls, 2 landings**, from the 2026-12-12 Fable sweep triage (low risk, no finding): 11 WO-2026-589 `d1b79663e`, 12 WO-2026-579 `2b37b13c0` (tests only). Clean code landings are scarce: the sweeps found something in nearly every code landing they read, so the false-positive reading rests on two cases.

**Stress set, 18 cases, 34 first-round reviewer runs**, in `docs/data/model-trial/stress-1218/`: `stress.tsv` (repo, order, base..tip, reviewer kind), each original brief verbatim (`NN-<kind>-brief.md`), and the original reviews' 66 HIGH/CRITICAL findings (`stress-findings.tsv`). Each run uses its original brief and its role's production prompt (`agents/review-code.md` or `review-tests.md`), with the brief's worktree path rewritten to a checkout of the same tip. The rework confirmed only 2 of the 66 findings (most loops ended without a later round that closed them), so the rework is not the key: each HIGH raised by the original review, the fresh `high` or `low` is judged real or not by reading the code at its tip, blind to which run raised it.

**Implementer arm:** its 6 orders are frozen here before its first run. The reviewer arm runs first.

## Method

Harnesses: `~/Developer/notes/implementer-trial/run1.sh` and `~/Developer/notes/reviewer-trial/run1.sh`, parametrised on model and level, run with `-ne -e extensions/spend-pace.ts` so the spend-pace gate applies (a bare `--no-extensions` drops it), and land under `docs/data/model-trial/` as the first commit of this page's result.

One variable per comparison (`docs/design/experiments.md`). Reviewer arms differ only in level: same model, system prompt, brief, tools and checkout. In the stress set, `low` is compared with the fresh `high` run, never with the original review, which ran under the production prompt. Implementer comparisons are pairwise: Hy4 `high` vs DeepSeek `high` varies the model, DeepSeek `high` vs DeepSeek `low` varies the level. Every implementer arm gets the same brief and the same reviewers.

Bias to control: a DeepSeek reviewer judging a DeepSeek implementer shares its blind spots, so it would favour the DeepSeek arms. Each implementer diff is also reviewed blind by a second lab's model (Hy4 Flash), and the rule above applies to each reviewer's findings separately; the arms must pass under both.

## Result

**Gate** (2026-12-18; [`gate-1218/score.md`](../data/model-trial/gate-1218/score.md)): of 11 known defects, `high` and `low` each caught 4 clearly; counting partial catches, `high` 6, `low` 4. `low` used 63% of `high`'s output tokens and 59% of its cost. `high` hit the 1,800 s harness cap on cases 7 and 10 and left no report. Neither level raised a HIGH on the two controls. The page does not define partial or timeout scoring, so the gate rule is met under one reading and not the other.

**Stress set** (scored 2026-12-21 by an Opus worker, blind to level until its table was written; owner `$lN7hJgY96rfxH5XYt6AYYPacO9dsq_wOcHWWiBbZ64U`; [`stress-1218/score.md`](../data/model-trial/stress-1218/score.md), key `blind-key.tsv`): 45 reports, 13 of 18 cases. Cases 14–18 timed out with no report during a pace hold; 08 code, 10 code and 13 tests ran at `low` only. Over the 21 paired case-kinds, `low` caught 30 of 35 known findings and `high` 27; counting only catches rated HIGH or above, `low` 24 and `high` 25. Per pair: `high` better 5, `low` better 5, no difference 11. `high` caught a confirmed HIGH that `low` missed in 01 code-2, 02 tests, 04 tests, 07 code and 13 code, and in the mixed 03 code and 10 tests; the reverse held in 01 code, 03 tests, 06 code, 07 tests and 09, and the same two mixed cases. Each level raised one false alarm.

## Limits

n=10 and n=6 separate only large differences. Self-reported stop-reports are read from each run's final message.

## Verdicts

- Reviewer level `low` for review-code and review-tests: **adopted** (owner 2026-12-18, [model-tiers/008](../../decisions/model-tiers/008-review-seats-on-low.md)) on the gate result, ahead of the stress set, which stays the check.
- Stress set, 2026-12-21: **inconclusive** between levels. Each level missed HIGHs the other caught, in as many cases (5 each, 11 ties), so it shows different misses, not an advantage. Per [008](../../decisions/model-tiers/008-review-seats-on-low.md) § Revisit the cases go to the owner. Revisit: cases 14–18 rerun.
