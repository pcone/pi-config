---
title: "Implementers run Hy4 Flash; review seats stay on DeepSeek V4.1 Flash"
type: decision
status: accepted
date: 2026-12-12
---

# Implementers run Hy4 Flash; review seats stay on DeepSeek V4.1 Flash

**Ruling (owner, 2026-12-12, DM thread to vps-setup `$uKs85UoFoaVpU3D19tGlDPFiew1Jhje77o5d28KojmM`):**
- "Based on a little research it smells like hy4 flash as implementer and DeepSeek as reviewer might be the right split?" (`$WSnIM0hHOeLe6pGAD2pzIv4KokyBebA0MoVknTmRPIU`).
- "Also fairly sure on going with hy4 flash implementers and DeepSeek reviewers, but still want to wait for the test to finish" (`$zs-KiVVIWJs5KMFaCzzviZmP4X5U8XhJQccVgVWKRPo`).
- "Let's rule and do the switch once that implement/review pair is done - we can just use the 2.5hr work as extra evidence later" (`$8EGT09Kt4upO9jMJUcs_rTLqxose8aZq0Y71flmZqD0`).

**What.**
- `agents/implement.md` runs `opencode-go/hy4-flash:high`.
- `review-code`, `review-tests` and `review-plan` keep `opencode-go/deepseek-v4.1-flash:high` ([subagents/055](../subagents/055-review-seats-stay-on-deepseek.md)).
  - **Superseded in part (owner 2026-12-18, [008](008-review-seats-on-low.md)):** `review-code` and `review-tests` run at `:low`.
- Scouts, compaction and seats are unchanged.
- `settings.json` gives Hy4 `reserveTokens` 828,576, so a subagent compacts at 220,000 tokens like the DeepSeek routes ([subagents/056](../subagents/056-subagent-compaction-brief-and-cancel.md) item 1). Hy4's window is 1,048,576 tokens.

**Why.** The implementer and its reviewers come from different labs (Tencent, DeepSeek), so their misses correlate less. The implementer spends most of the tokens, so the cheaper model goes there. Evidence, all in [the trial page](../../docs/investigations/reviewer-implementer-trial-2026-12.md):
- **As reviewers, on bare briefs ([subagents/060](../subagents/060-review-briefs-carry-the-record-only.md)), over 6 tfd landings whose in-loop review missed a defect:** Hy4 caught 2, at a median of about 6 min. DeepSeek caught 1, plus 1 partial, at a median of about 21 min. Six samples cannot separate them.
- **As implementer, the pair the owner named:** Hy4 implemented WO-2026-589 from its dispatch base in 30 min. It touched the same five files as DeepSeek's landing, and the touched crates' tests pass. A blind DeepSeek review of it gave APPROVED_WITH_NOTES, with four LOW findings.
- **More evidence, after the ruling:** Hy4 implemented WO-2026-584 in 52 min and WO-2026-571 in 31 min, each with a 2.5 h cap. Their DeepSeek reviews, dated 2026-12-12, came after this record: WO-2026-584 APPROVED_WITH_NOTES on code and tests; WO-2026-571 REJECT_AND_REWORK on both ([reviewer-implementer-trial-2026-12](../../docs/investigations/reviewer-implementer-trial-2026-12.md)).

**Recorder's reading.** The trial runs used Hy4's provider-default thinking level. `:high` matches the implementer tier's level ([thinking-levels](../../docs/thinking-levels.md)). If Hy4 at `:high` regresses, the first check is the default level.

**Revisit** if Hy4 implementations need more review rounds than DeepSeek's did, measured on the record gate's round counts.

**Watch** (owner 2026-12-17, `$6uWJEFgYwYIjHM8gudnH1sX2V-bAC25T-g0D3tm1Nng`, told of 571's rejection: "let's keep an eye on hy4 quality and consider switching back to DS if we see too many issues"). The Revisit measurement above is carried as a row in [measure-first](../../docs/investigations/measure-first.md).

> **Superseded in part 2026-12-19** by [model-tiers/009](009-reviewer-strength-over-lab.md): the lab rule. Reviewer strength gates; a different family is optional coverage (owner `$BSOU0lBPEAdFq8Ro30Pzl5Y30S1quwGni-N5lf7Zj0o`).
