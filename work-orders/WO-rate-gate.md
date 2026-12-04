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

### Rulings 2026-12-04

- **Build now, ahead of the shared gate.** Owner (2026-12-04, event `$-RiXRJDeiM6B1PLjJFCkSFdf2eMiC_goXSPgqW8Dzfs`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`): "yeah we should build the spend pace". The shared request gate keeps its 2026-12-02 schedule. Record: `~/Developer/notes/spend-pace/rulings.md`.
- **Model-error notices and cache warming.** Owner (2026-12-04, event `$EvcwW7nxlXzRBG0a2ZJr5-BFWmnYtvXJ4Wgv0Wo5v_8`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`): "yeah agree on a and b, def look into session start size too". Options agreed: (a) notices reach the recipient at its next turn or batched one per 30 min, not as a wake; carrier pi-config WO-2026-065. (b) declare prompt caching on the opencode-go model entry, measured first. Session start size is investigated separately.
- Recorder's reading: the mechanism of (a) is settled at planning between "next natural turn" and "one batched notice per 30 min".

- **The hold gates on the provider's percentages.** Owner (2026-12-04, event `$oAGIyFJdC2tOOs0YS--mpcHnlVEmzE15wzSxrN831wA`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`): "Yeah a sounds good", after "I would rather get that in sooner and adjust once you have more data than delay it another day" (`$m4JgQkXmyNKJih-t7iJx9k_BFcfX8F4eVQvYDSSTn48`). Option (a) of vps-setup's question: turn the hold on now, gating on the usage page's own percentages (subagents pause once today's share of the month is used, about 3.6% a day on 2026-12-04; seats at 1.25 times; owner turns at 1.5 times; the 5-hour and weekly windows near full stop everyone), with no dollar conversion. Not taken: (b) dollars as planned after a day of data. Record: `~/Developer/notes/spend-pace/rulings.md`.
  - Recorder's reading (vps-setup): the allowance formula keeps its shape in percent units (budget 100% of the month; R the remaining percent; d days left; the surplus paid over 7 days). Today's use is the monthly percent now less the monthly percent at the UTC day's open. The ledger stays for measurement and later calibration, not for the gate. The classes' cap fractions on the rolling and weekly windows are as planned (O2).
  - This replaces the dollar thresholds ($40 rolling, $100 weekly, the allowance in dollars) in the bullets above. Carried by `docs/design/spend-pace.md` and `decisions/external-tools/017-spend-pace-measurement.md`.

### Plan answers 2026-12-04

The summary sent to the owner (DM `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`, 2026-12-03T23:09:13Z UTC), verbatim from `~/Developer/notes/spend-pace/owner-summary-2026-12-04.md`:

> The spend pace plan is ready (5 small steps). Before the hold is switched on, it first just measures and prints, so you can check its numbers. It needs a few inputs from you; my recommendation for each is first:
> 1. **Plan in dollars:** the usage page only shows percent. I'd use $200 for 100% of the month, $40 per 5 hours and $100 per week, and check them against the printed $-per-% once it's measuring. Correct me if the plan's prices differ.
> 2. **Who waits first (recommended):** subagents are held once the day's spend reaches the allowance, seats at 1.25×, and turns facing you at 1.5×. So seats keep going in the evening after subagents stop.
> 3. **If the usage page can't be read:** don't hold anyone, and say so loudly (recommended), rather than hold everything during an outage.
> 4. **Lifting a hold:** a command that needs your message as authority, plus a "lift 6h"-style reply you can send from your phone in answer to the hold notice (recommended).
> 5. **Day boundary:** UTC days, and the real month length (recommended).
> 6. **Hold notice:** one line to #peers each time a hold starts (recommended), or a DM to you.
> 7. **Settings:** kept in one tracked code file, changed by commit, not a config option (recommended).
> One more thing: the usage page reads about $70 more than the logs on this box hold. The logs only go back to Nov 26, so that's probably earlier or other-machine use. The plan anchors on the page's number, not the logs.

The owner's reply (2026-12-03T23:32:55Z UTC, event `$ucX2zUNAxYHG3U61hIR2G3IhKBG34osRhGyKfRVlUHQ`, room `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`): "Yeah all sounds good, you can get accurate remaining usage numbers with the same API call our pi footer uses".

Recorder's reading, not the owner's words: the reply accepts the summary's recommendations, items 1 to 7. In the plan (`~/Developer/notes/spend-pace/plan.md` § 6), that means:

- O1: $200 per 100% monthly, $40 per 5 h, $100 per week. The $/% is checked by the printed implied rate.
- O2: day-allowance factors subagent 1.0, seat 1.25, owner-facing 1.5; cap fractions 0.80, 0.90, 0.97.
- O3: no anchor fails open and loud (`pace: unarmed`, one notice).
- O4: `lift` is a CLI that needs `--owner-event`. The hold notice offers a "lift 6h" reply.
- O5: UTC day, real period length L (28 to 31 days).
- O6: one #peers line per hold episode.
- O7: one tracked config file, `extensions/lib/spend-pace/config.ts`. The only env flag is `SPEND_PACE_DIR`, for tests.
- The anchor is the footer's usage call (`extensions/lib/quota.ts`).

The plan is carried into the repo as `docs/design/spend-pace.md` at S2.
