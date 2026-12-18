---
title: "review-code and review-tests run DeepSeek V4.1 Flash at low"
type: decision
status: active
date: 2026-12-18
---

# review-code and review-tests run DeepSeek V4.1 Flash at `low`

**Ruling (owner, 2026-12-18, chat to rokusho):** "Yeah let's switch now and still stress test tomorrow" (`$Lkf-0Sl8sOYel_zViljN7ueTL0yq4c_E_WmNoT01m10`), after "Tempted to drop to low for that much of a cost savings" (`$zYomIdKC6TXfxNd_NN4bUYk0_bCBNaHVuSk1CgOzuyg`).

**What.** `agents/review-code.md` and `agents/review-tests.md` run `opencode-go/deepseek-v4.1-flash:low`. Supersedes the level in [006](006-hy4-implements-deepseek-reviews.md); the model and the lab split stand.

**Why.** On the trial's 10 gate landings, `low` caught as many known defects as `high` counting clear catches (4 each), at 63% of its output tokens and 59% of its cost ([trial page § Result](../../docs/investigations/deepseek-1214-trial-2026-12.md#result)). Reviews were 43% of pi spend over 12-13..12-17.

**Rejected: wait for the stress set first.** The owner chose to switch at once and keep the stress set as the check. Counting partial catches, `high` led 6 to 4, so the gate alone does not settle it.

**Recorder's reading (rokusho).** `review-plan` stays at `high`: the trial ran no plan reviews, and the owner's go-ahead followed a message about the tested reviewers. Raised with him as a `deviation:`.

**Revisit** when the stress set is scored: if `high` finds confirmed HIGHs that `low` misses, put it to the owner with the cases.
