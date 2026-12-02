# WO: one shared request gate for pi sessions

Slug-only draft. Status: **planned after the owner-asks work** (owner 2026-12-02: "Shared gate can be planned after owner asks yeah").

## What it is for

opencode-go answers 429 in bursts when many sessions run at once: 110 in five days, all in two bursts (2026-11-29 05:00 UTC; 2026-12-01 06:00–09:00 UTC), and again on 2026-12-02 from 08:03 UTC. Each failing session retries on its own, so a burst feeds itself.

## Shape to plan

- Every pi session's model requests pass one local gate. The gate learns the rate: it backs off on a 429 and raises slowly after successes. Over the rate, a request waits in a queue instead of failing.
- It adds no capacity. With many sessions each runs slower; the errors and retry storms go.
- Settle at planning: the seam (a provider `baseUrl` at a local proxy, or a shared limiter the pi extension consults), where its state lives, and what a session sees while queued.

## Spend pace (owner 2026-12-03)

Asked after a usage review (`~/Developer/notes/token-usage/report.md`): (a) a daily spend pace plus the subagent context cap (recommended), (b) the pace only, (c) the cap only. Answer: "Agree on recommended for both, but the token cap should be higher" (`$RI0rivgH45d2pG0FX0vaXc43Phc-Ouf9eM4g1_WB0yA`). The cap is `WO-subagent-context-cap.md`. The plan: "it's the $40 a month opencode go plus plan, I believe it's $200 for DeepSeek V4.1 flash" (`$zO_UxXvBU8ewFg2QNqBRRl76-fyWRM8M3nH8ahVxZGA`). Verified 2026-12-03 on opencode.ai/go: $200 a month for DeepSeek V4.1 Flash on Go Plus (raised from $160 on 2026-10-30), with rolling caps of 20% per 5 hours and 50% per week.

- The gate holds new opencode-go requests once the day's spend passes the day's allowance, or once the rolling 5-hour spend nears $40 or the week's nears $100 (the plan's own caps).
- **The day's allowance is what remains, spread over what is left** (owner 2026-12-03, `$LXQnAUrr508sx0ZgPbQnIH-tvNJPkDzVOI6kyN5TliE`: "can we make the caps proportional to what's *remaining* in the current billing period - I.e. if we don't use much for the first half of the month, the limits should be relaxed because we have more to burn"): (allowance − spent this billing period) ÷ days left in it, recomputed each day. **Burst after a quiet stretch** (owner 2026-12-03, `$YEp4Va6wwWOTRRNrHBi1yxx0apZG-EyddRwBcmH8j_0`: "when there's more remaining than there would be if we'd consistently hit the exact whole month division, the caps should actually be a bit *higher* than the math says"). Proposed: daily cap = allowance ÷ 30 + surplus ÷ 7, where surplus = remaining − the remaining an even pace would leave; with no surplus, remaining ÷ days left. Offered a 7-day payout (recommended), 3 days, or another number. Answer: "Yeah this sounds solid to me" (`$P76YKPPdfRIx0X9DbeI35eUtfGoBOVseZfmaCXalu4U`); recorder's reading: the formula with 7 days. This replaces the plain remaining ÷ days-left rule above when there is a surplus. Settle at planning: the billing period's start date and whether spent-so-far comes from opencode's usage endpoint or pi's own sums. Held requests wait; they do not fail. The owner lifts the hold from chat.
- Spend is pi's own per-request `cost` on the opencode-go route, summed across sessions.
- Settle at planning: where the running sums live, which sessions are held first (subagents before seats, seats before owner-facing turns), and the override's surface (an owner ask).
