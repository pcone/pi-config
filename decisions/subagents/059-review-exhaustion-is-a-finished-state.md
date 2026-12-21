---
title: "Review exhaustion is a finished state; the Claude dispatcher re-plans it"
type: decision
status: accepted
date: 2026-12-12
---

# Review exhaustion is a finished state; the Claude dispatcher re-plans it

**Ruling (owner, 2026-12-12, DM thread to vps-setup `$uKs85UoFoaVpU3D19tGlDPFiew1Jhje77o5d28KojmM`):**
- To vps-setup's question on what follows the 3-round cap: "Agree on both, let's decide on that different model reviewer" (`$aiCVgjDNUC2OdVDBwKRJ0YzStchPS9F4RvJTD9LvJFw`).
- Then: "That might be the approach to take if we want Claude to handle it? Essentially treat review exhaustion as a second finished state, Claude would look at what was done, the problems that were being iterated on, and redispatch on the pi lane with revised instructions and a fresh review budget" (`$dLE_XpzH9OjjD-0tt38_a-1zbm_Ddc4YOwzOSlCoRKU`).
- To vps-setup's restatement of that, offered in place of a cross-model reviewer: "Yeah this sounds solid, let's do it" (`$2izoNfNUX1d8z7DuC1w_9lTACv7LZPD2fg3xdk8dins`).

**What.**
1. **Review exhausted is a finished state,** beside complete. An implementer whose review loop reaches the cap ([006](006-review-loop-control.md) § Round cap) stops. It reports what landed on its branch, the findings the rounds kept iterating on, and the findings still open.
2. **The lane does not start more rounds.** Its orchestrator passes the report to the Claude dispatcher, which is `charlie` for tfd ([sessions/005](../sessions/005-seat-names-and-roles.md)).
3. **The dispatcher re-plans.** It reads the whole loop, then does one of two things:
   - it re-dispatches on the pi lane with revised instructions and a fresh review budget;
   - it puts the open point to the owner, when the open point is a ruling.

**Why.** In tfd's records since 2026-11-16, 14 of 69 orders went past 3 rounds. Rounds after the second or third found almost no code defects:
- WO-2026-553 reached code-review round 18 with no code fix demanded after round 2.
- WO-2026-424 approved over 25 rounds, and then a Fable sweep found two panics.

Each round answered the previous round's paperwork. The dispatcher stepped in on single points, never on the loop as a whole. Its look is also cross-model, since Claude is a different lab from the pi models. Evidence: vps-setup's review-rules report, 2026-12-12 (`~/Developer/notes/review-rules/report.md`, outside the repo).

**Rejected.**
- **More same-model rounds while a HIGH stays open** (006's orchestrator rule): this is what produced the unbounded loops above.
- **One extra review on a different model, which decides** (vps-setup's first recommendation): the owner preferred a re-plan to a verdict. A verdict ends the loop without changing the instructions that kept it going.

**Recorder's reading.**
- A fresh budget is another 3 rounds under 006.
- A re-plan that reaches its own cap returns to the dispatcher like the first.
- The rule changes nothing before the cap.

**Note (owner 2026-12-18, two rulings to charlie, thread `$9D4upan9gAJ91NbMlYSqR7C9fSSzj44HoZPWipTA8eE`).**
- `$w0QoN-x7kBMDHiqaFCKeTjqJUXbh6mR3I5Za1MdWvf8`: "Yes please", to "fix the harness to count rounds per order instead of per implementer session, and build the handoff order". The cap counts rounds per work order, so a fresh implementer on the same order does not restart it.
- `$C2U3A2jsxdE2DcB5KfpsyVJJAirPEtb4t1Yutd2DQA0`: "Slight tweak - you finishing the implementation yourself or with Claude workers is also an option when we come back from review exhaustion like that, if it seems like the pi implementer is just not strong enough to do it correctly". Item 3 gains a third option.

**What holds now.** At the cap, counted per work order, the GPT integrator replans or asks the owner. Go work restarts with a revised brief, a fresh budget and a DeepSeek implementer. While Astra reviews are held, a Claude seat relays the Opus review. Claude does not take over exhausted Go implementation.

**Carried by** [WO-review-exhaustion-handoff](../../work-orders/WO-review-exhaustion-handoff.md).

> **Superseded in part 2026-12-19** (owner `$TneBcczfUFL2-MAJgk6rKLi2TAaO10qja7cjOHJUHOE`, to `$79MDSHNqXIbJs0aZhkn20px0LSoBmUUW3AbTp7IO1as`): Go-lane work that exhausts review restarts on a GPT lane (Sol implements, Astra reviews); no Claude fallback, even when both plans are held (owner `$aJJIQ4hbCTGOUPCZEeQNG7sMS6s3DBHtVShQCaFV0HM`): Claude seats are second-opinion and co-planning only. Carrier: `work-orders/WO-review-exhaustion-handoff.md`.
>
> **Superseded in part 2026-12-20** ([model-tiers/010](../model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner `$8nKAcie1p531n-X5rOJRGwKSjvRQk-E1YyEa2mKORZE` and `$5LU7kfO-wSE0wdkiwjXPcowTQ_FsyXndmTTvd2fCs8o`): the restart runs DeepSeek V4.1 Flash implementing and Astra reviewing.
>
> **Superseded in part 2026-12-21** ([model-tiers/010, ruling 8](../model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner `$Uy7SyEC8bhLM0qGUyMEhF_NSDFm_Lt4o9wGxkjnExqQ`): while Astra reviews are held, a Claude seat runs an Opus reviewer and relays the findings.
>
> The [2026-12-22 tooling dispatch ruling](../../work-orders/WO-review-exhaustion-handoff.md#ruling) lets Rokusho build the enforcement with Claude workers before Mira resumes pi dispatch. It governs implementation of this mechanism, not the post-cap restart route.
