---
title: "The strongest affordable reviewer gates; a different family adds coverage"
type: decision
status: active
date: 2026-12-19
---

# The strongest affordable reviewer gates; a different family adds coverage

**Ruling (owner, 2026-12-19, chat to rokusho):** "yeah this seems solid to me" (`$BSOU0lBPEAdFq8Ro30Pzl5Y30S1quwGni-N5lf7Zj0o`), to the proposal below, after asking (`$4uRSwRP75GtgqtmBn78PQObWq1Ex2B50h01oIyjk5ac`) "can you sanity check our decorrelated reviewer rule against *up to date* (~last 6 months) info - see if you can find both anecdotal and actual measured data?"

**What.** The review that gates a landing runs the strongest reviewer model the budget allows. A reviewer from a different model family is optional extra coverage on risky work, never a substitute for strength. A reviewer from the implementer's lab is allowed. Supersedes the lab rule of [006](006-hy4-implements-deepseek-reviews.md) and subagents/016 and 023; the seats 006 assigned are unchanged until a trial moves them.

**Why.** The 2026 evidence does not isolate lab diversity as a cause of better review:
- The one study that separates the factors (arXiv 2610.01471, Oct 2026, 150 planted errors, 900 sessions) found a strong cross-model reviewer no better than a fresh-session same-model review, and a cheaper cross-model reviewer no better than same-model. Different models found partly different errors (41% overlap): one same-model plus one cross-model review caught 56.7% of errors, against 42.7% for two same-model reviews.
- Cross-review between two vendors' coding models (arXiv 2607.21656, Jul 2026, 116 tasks) helped when the stronger model reviewed and lowered the pass rate when the weaker one did.
- Across nine judges from seven families (arXiv 2605.29800, May 2026), same-family pairs were only 0.047 more correlated than cross-family pairs.
- Our own record asserted the lab rule (subagents/016) and never measured it. In the 2026-12-12 trial, reviewers from two labs both missed every fallback-arm bug.

All are small-sample preprints, so the ruling rests on the absence of support for the lab rule as much as on evidence against it.

**Rejected: keep the lab rule.** It would put a weaker reviewer on the gate for independence the evidence does not show, and one study shows a weaker reviewer lowering quality.

**Revisit** with the GPT-mode trial: Astra at medium and DeepSeek reviewing the same seeded cases (`docs/investigations/muse-ember-trial-2026-12.md`).
