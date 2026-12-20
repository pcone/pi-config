---
title: "Go models implement; Sol reviews the fallback route and runs the integrators; Astra is for design"
type: decision
status: active
date: 2026-12-20
---

# Go models implement; Sol reviews the fallback route and runs the integrators; Astra is for design

**Rulings (owner, 2026-12-20, `#general` thread `$m-e21uqBWgB2nyiZteJCBms8fqm8dQUHZQDXOZwOuag`):**

1. `$m-e21uqBWgB2nyiZteJCBms8fqm8dQUHZQDXOZwOuag`: "spending pace on gpt is pretty high - we're at 57% of weekly left and we've still got most of a week remaining - lets start pacing gpt spend a bit".
2. `$hzTWIkP4_0XDycD7NB3VE7iX-bcrGGODXqFELz_oQHE`: "we should still finish building the astra implementation lane system, but I don't think we can use it - will likely need to stick with our existing deepseek/hy4 setup for cost reasons and just use astra for design - possible that luna and sol could be viable though".
3. `$8nKAcie1p531n-X5rOJRGwKSjvRQk-E1YyEa2mKORZE`: "I think our 'fallback' implementer could be deepseek v4.1 flash as the implementer and gpt sol as the reviewer?"; `$8juSs6HhsFiCf7gB17u-Z1FbMFQY6p4olkCtmEY0diY`: "by 'orchestrator' I mean the role that theta/delta/sigma serve".
4. `$en5PNxkAp7MnTpTMvZgJhbl8jKLOQnefNCVAJiPard4`: "yeah that sounds good, and lets switch the integrators to sol?", to jerry's proposal (`$nugq0I4nckmtNMT4Ev9AMTtj5Q12cUURYoizOK6BWSQ`) that the lanes coordinate on DeepSeek V4.1 Flash, after charlie's correction (`$WIE5oaATbApm--NeyG7aMmgbr2ad9G1JNWpLw7c0EG8`) that they already do.
5. `$1S6uBnDDug2qLF9wF0jxHNaUcPZc8YpyEJUg_F0_DdY`: "@rokusho can we organize that?"
6. `$sU8-RPxFK0iZXWIN9DD4G72diez9XzKuVusoQQIdESA`: "rokusho has the right read, agree on the thinking level", to rokusho's recommendation of Sol at `medium` for the integrator seats; and "can we just drop that extra review for risky changes - our periodic sweep will cover that anyway".

**What holds now.**
- Regular work stays on the Go plan: Hy4 Flash implements, DeepSeek V4.1 Flash reviews ([006](006-hy4-implements-deepseek-reviews.md), [008](008-review-seats-on-low.md)).
- The fallback route, for review-exhausted Go work and for orders sent off the Go plan, is DeepSeek V4.1 Flash implementing and GPT Sol reviewing. Astra implements and reviews nothing on it.
- Lanes (the role delta, sigma and theta serve) orchestrate on DeepSeek V4.1 Flash.
- The integrator seats, jerry (tfd) and mira (tooling), run GPT Sol at `medium`.
- No extra review runs before a risky merge: the periodic sweep reviews risky landings after they merge. This supersedes tfd `docs/fable-sweeps.md` § Pre-merge review and its R131 trigger list, for pi and Claude seats alike.
- Astra is for design work.
- The dynamic-lanes build continues ([WO-dynamic-lanes](../../work-orders/WO-dynamic-lanes.md)).

**Why.** In the week from 2026-12-14 00:00 UTC, the box made 8,306 GPT calls, almost all Astra, against the owner's 631 messages. Those calls read 1.09B tokens, of which 1.05B were re-read context (charlie's count, `$HiMjwYS16iUpzsxLxCFxQBnkqSH3XhJH4EkfpRX5nTo`). A seat pays one full-context call per chat message, worker result and restart, and the two GPT integrator seats made about half of the calls (`$B0Bw6uzwdHE4AlLH-GdviJUQzK57ID-2gNbPtcbHlAk`). So the integrators' model sets most of the cost, and a review, being one bounded run per landing, is where a stronger model costs least. Sol stays the reviewer because Hy4 and DeepSeek both missed every fallback-arm bug in the 2026-12-12 trial ([009](009-reviewer-strength-over-lab.md)).

**Recorder's reading (rokusho).** The lane family `gpt` of WO-dynamic-lanes point 2a keeps its place as the second family, with these models: DeepSeek V4.1 Flash implements, Sol reviews. The daily sweep keeps Astra: ruling 6 relies on the sweep and names no change to it.
