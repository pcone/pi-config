---
title: "Reviewer and implementer models: Hy4 Flash implements, DeepSeek V4.1 Flash reviews"
by: rokusho
gates: decisions/model-tiers/006 (implementer and review-seat models); agents/implement.md and agents/review-*.md model routes
date: 2026-12-17
---

# Reviewer and implementer models (2026-12)

## Expect

No deciding result was written before the runs, so this page is exploratory (`docs/design/experiments.md`). The owner ruled on 2026-12-12, before the implementer pair finished, on the split's lab diversity and token spend (decision 006): "Let's rule and do the switch once that implement/review pair is done - we can just use the 2.5hr work as extra evidence later." The reviewer answer key was written before the runs (`docs/data/model-trial/reviewer-answers.md`).

## Data

- Reviewer trial: six tfd landings whose in-loop review missed a defect. Merge commits: WO-2026-560 `b714686`, 567 `c19e24b`, 566 `ff6434f`, 548 R3c `a465554`, 557 `16b92e6`, 517 R2 `358ba57`. Each reviewer read a bare brief (the work order and the landing's diff), with no build, tests or probes.
- Seats: `opencode-go/hy4-flash` (Hy4 Flash), `opencode-go/deepseek-v4.1-flash` (DeepSeek V4.1 Flash, the in-loop review seat), `opencode-go/glm-5.3-flash` (control), `opencode-go/muse-spark-1.3-contributor`. Hy4 completed 6 of 6; GLM 6 of 6 (landing 1 timed out at 1500 s, and its retry completed in 825 s); Muse 0 of 6; DeepSeek 6 of 6 in a second pass on the same briefs.
- Implementer trial: WO-2026-571, 584 and 589, each implemented by Hy4 Flash in a worktree at its dispatch commit, with the brief's rule to run only the affected tests. n = 3.
- Window: 2026-12-12. Machine and load were not recorded, so wall times are not controlled.

## Method

Reviewer cell (landing `n` in 1–6; model short name and id per cell):

```
TRIAL_DIR=<output dir> docs/data/model-trial/reviewer-run.sh <n> <hy4|glm|muse|ds> <opencode-go/hy4-flash|opencode-go/glm-5.3-flash|opencode-go/muse-spark-1.3-contributor|opencode-go/deepseek-v4.1-flash>
```

Needs the worktree `~/Developer/wt/tfd-trial-<n>` at the landing's merge commit and `TRIAL_DIR/review-code-adapted.md` (see Limits). Each run writes `<n>-<short>.md` and a line to `TRIAL_DIR/runlog.txt`. Scoring is by hand against `reviewer-answers.md`.

Implementer (`n` is 571, 584 or 589):

```
TRIAL_DIR=<output dir> IMPL_TIMEOUT=9000 docs/data/model-trial/implementer-run.sh <n>
TRIAL_DIR=<output dir> docs/data/model-trial/implementer-review.sh <n> <code|tests>
```

Needs the worktree `~/Developer/wt/tfd-impl-<n>` at the dispatch commit. `IMPL_TIMEOUT=9000` is the 2.5 h cap decision 006 records; the first attempts used the script's 3600 s default.

## Result

Reviewer trial, known defect caught (`reviewer-answers.md` key):

| landing | Hy4 Flash | GLM 5.3 Flash (control) | DeepSeek V4.1 Flash, bare brief | DeepSeek, original in-loop review |
|---|---|---|---|---|
| 1, WO-2026-560 | no | no | miss | miss |
| 2, WO-2026-567 | no | no | partial (MEDIUM: the arm is unreachable) | miss |
| 3, WO-2026-566 | no | no | miss | miss |
| 4, WO-2026-548 R3c | no | no | miss | miss |
| 5, WO-2026-557 | caught (MEDIUM) | no | miss | miss |
| 6, WO-2026-517 R2 | caught (HIGH) | no | caught (HIGH) | miss |
| **total** | **2 of 6** | **0 of 6** | **1 of 6 + 1 partial** | **0 of 6** |

Median wall time: Hy4 about 6 min (341 s); DeepSeek about 21 min. Muse returned no output: every call was refused with HTTP 400, "Every provider serving this model trains on request data", an account privacy setting. No data was sent.

Implementer trial:

| WO | Hy4 Flash | Blind DeepSeek review |
|---|---|---|
| 2026-589 | 1774 s (30 min), 2 commits, tree clean. Its review's first try hit the 5400 s cap; the retry finished. | APPROVED_WITH_NOTES, 4 issues (all LOW per decision 006) |
| 2026-584 | 3095 s (52 min) on retry. The first attempt was cut at 3600 s with 1 commit and a dirty tree. | code: APPROVED_WITH_NOTES (4 issues); tests: APPROVED_WITH_NOTES (3 issues) |
| 2026-571 | 1868 s (31 min) on retry. The first attempt was cut at 3600 s with 0 commits and a dirty tree. | code: REJECT_AND_REWORK, since the landing cannot pass its own gates (three census tolls unpaid, which the order forbids paying); tests: REJECT_AND_REWORK (MEDIUM: two mutations survive the suite) |

Decision 006 says the 571 and 584 implementations were not yet reviewed. Their review files are in the trial output, dated 2026-12-12; the order of those files and the decision is not recorded.

## Limits

- The trial worktrees `tfd-trial-1..6` and `tfd-impl-571/584/589` are gone. The Method runs only once they are recreated at the commits above.
- The trial system prompt `review-code-adapted.md` (a 2026-12-12 adaptation of `agents/review-code.md`, with no build or test verification) was not kept, so `TRIAL_DIR` must be given a copy. The current `agents/review-code.md` was not compared with it.
- `implementer-review.sh` names its brief by role (`implementer-review-<n>-<role>-brief.md`). The 589 review used `review-589-brief.md`, which has no role, so the script does not reproduce that run as written.
- Six reviewer samples and three implementer samples. Decision 006 says six samples "cannot separate them". The scoring is by one scorer, against a key drawn from another page.
- Reviewers could not build or run probes, which the scoresheet records as a handicap for probe-dependent catches.
- Hy4 ran at its provider-default thinking level. Decision 006 notes that `:high` matches the implementer tier; the trial did not set it.
- No control implementer was run. The three implementer runs are a pair, not a comparison.
- Decision 006 gives the 2.5 h cap for the implementer retries. The retry's `IMPL_TIMEOUT` is not in the notes.
- Next: the planned [DeepSeek V4.1 Flash 1214 trial](deepseek-1214-trial-2026-12.md) tests reasoning level and the implementer model. It is a separate trial and is not merged into this page.

## Verdicts

- adopted: Hy4 Flash as the implementer, with DeepSeek V4.1 Flash as the review seats (`agents/implement.md`, `agents/review-*.md`). The implementer and its reviewers come from different labs, so their misses correlate less, and the implementer spends most of the tokens (decision 006). The trial did not separate the reviewers: Hy4 caught 2 of 6, DeepSeek 1 of 6 plus a partial.
- rejected: GLM 5.3 Flash as a review seat. It caught 0 of 6 known defects on the same bare briefs. Revisit: a trial that lets reviewers build and run probes, which the bare-brief handicap rules out here.
- inconclusive: Muse Spark 1.3 as a review seat. Every call was refused (HTTP 400) by an account setting, so it produced no output. Revisit: when the owner or an admin enables paid endpoints that train on request data, then a rerun decides.
