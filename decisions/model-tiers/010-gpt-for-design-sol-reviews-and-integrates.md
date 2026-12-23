---
title: "Go models implement; integrators run Sol; Astra reviews the fallback route and risky merges, and does design"
type: decision
status: active
date: 2026-12-20
---

# Go models implement; integrators run Sol; Astra does design; Opus reviews the fallback route and risky merges

**Rulings (owner, 2026-12-20, `#general` thread `$m-e21uqBWgB2nyiZteJCBms8fqm8dQUHZQDXOZwOuag`):**

1. `$m-e21uqBWgB2nyiZteJCBms8fqm8dQUHZQDXOZwOuag`: "spending pace on gpt is pretty high - we're at 57% of weekly left and we've still got most of a week remaining - lets start pacing gpt spend a bit".
2. `$hzTWIkP4_0XDycD7NB3VE7iX-bcrGGODXqFELz_oQHE`: "we should still finish building the astra implementation lane system, but I don't think we can use it - will likely need to stick with our existing deepseek/hy4 setup for cost reasons and just use astra for design - possible that luna and sol could be viable though".
3. `$8nKAcie1p531n-X5rOJRGwKSjvRQk-E1YyEa2mKORZE`: "I think our 'fallback' implementer could be deepseek v4.1 flash as the implementer and gpt sol as the reviewer?"; `$8juSs6HhsFiCf7gB17u-Z1FbMFQY6p4olkCtmEY0diY`: "by 'orchestrator' I mean the role that theta/delta/sigma serve".
4. `$en5PNxkAp7MnTpTMvZgJhbl8jKLOQnefNCVAJiPard4`: "yeah that sounds good, and lets switch the integrators to sol?", to jerry's proposal (`$nugq0I4nckmtNMT4Ev9AMTtj5Q12cUURYoizOK6BWSQ`) that the lanes coordinate on DeepSeek V4.1 Flash, after charlie's correction (`$WIE5oaATbApm--NeyG7aMmgbr2ad9G1JNWpLw7c0EG8`) that they already do.
5. `$1S6uBnDDug2qLF9wF0jxHNaUcPZc8YpyEJUg_F0_DdY`: "@rokusho can we organize that?"
6. `$sU8-RPxFK0iZXWIN9DD4G72diez9XzKuVusoQQIdESA`: "rokusho has the right read, agree on the thinking level", to rokusho's recommendation of Sol at `medium` for the integrator seats; and "can we just drop that extra review for risky changes - our periodic sweep will cover that anyway".
7. `$5LU7kfO-wSE0wdkiwjXPcowTQ_FsyXndmTTvd2fCs8o`: "yeah lets stick with your recommendation for now, I'll monitor spending", after the [review test](../../docs/investigations/review-model-sol-terra-2026-12.md) found Sol a useful second reviewer but no replacement for Astra. rokusho's recommendation (`#general` thread above): Astra reviews the fallback route, DeepSeek still implements; the review before a risky merge stays, on Astra. Rulings 3 (Sol as reviewer) and 6 (drop the risky-merge review) are reversed.

8. **Astra reviews held (2026-12-21).** Relayed by addy (`$DEboDGwGuiYs4iCtWjXOYScEJJhrzi65I-pTK2mV8dY`): "hold off the Astra reviews, use sol, opus or DeepSeek … track anything else that's currently using astra - our gpt sub is running pretty low right now and still has 5 days left". To rokusho (`$Uy7SyEC8bhLM0qGUyMEhF_NSDFm_Lt4o9wGxkjnExqQ`): "Go with opus for the reviewer - you can launch it as a worker and relay findings".

**Recorder's reading (rokusho), ruling 8.** It replaces Astra wherever this decision has Astra review: the fallback route and the risky-merge review. A pi lane cannot start a Claude worker, so the review request goes to a Claude seat (rokusho for the tooling repos, charlie for tfd), which runs an Opus worker on the role's checklist and relays its findings. The owner's order overrides the pace line's `opus off` for these reviews. Astra design work is not covered by the hold. How long the hold lasts is not stated; the GPT week resets about 2026-12-27.

9. **Strong and cheap lanes; high effort; either fallback reviewer (2026-12-24).** Thread `$jq3O0JzzWS8RHMMi9ZqCHASJsWD9gWNe8V9kz6ta1TI`. `$fIZk-UgseRiWocnEuiuipcqg35guNeO6pNWdE_GALoE`: "Once we've built the planned dynamic lane system I think we should probably have 'strong' lanes with sol orchestrators and 'cheap' lanes with DS orchestrators - that way simpler work can be put on the cheaper lane, and quality dependent work can go on the sol lanes. The 'fallback after review exhaustion' behaviour would still be different - that's the implementer and reviewer models changing, not the orchestrator." `$yaK0vIkSvpX2ZF7ZqeZShugd-nPHN9TfICkFt-L9754`: "We should keep integrators and orchestrators on the same thinking level - high for both. Also one tweak to the fallback lane - the reviewer can be opus *or* sol - whatever is available - I believe we found neon is not great at reviews, and agy still isn't set up fully anyway".

10. **Astra only on demand (2026-12-24).** Same thread, `$Q83CUCaBoIGEyRF2-dSxk5M63IXoIhbgp5GhDgg1nG0`: "Astra is an only when demanded by me option - sol is the default 'strong' gpt model".

**Recorder's reading (rokusho), ruling 10.** Design and the risky-merge review run on Sol unless the owner asks for Astra for that piece of work. The daily sweep's models are tfd's table (ruling 11). The risky-merge review takes the fallback reviewer's rule: Opus or Sol, whichever plan has room. Ruling 8's hold no longer matters, since nothing uses Astra by default.

11. **Neon as a plan-review sounding board (2026-12-24).** `$IoXVeowk2HmHeOL4El5D8pUM84eOQNTy_yu7RWwL_AM`: "Have been impressed with neons plan/design review ability though - that might be the niche where it's good to include as a sounding board"; then `$WKBp5pbiluewJIW6yZxHcHIPYOMBYrHXh95ZEypWWNE`: "Yeah record it, and mention this to agy", to rokusho's proposal: optional, beside the regular plan review and never in its place, off code review and the sweep's deep reviews.

The owner confirmed (`$yUzMmyUDkQglOhm1C1syHKsIJhCEnKy8yjpN4uLEW2w`: "Yeah all sounds right to me") that the daily sweep follows tfd `docs/fable-sweeps.md` § Providers (owner 2026-12-22), not ruling 10's reading.

**What holds now.**
- Regular work stays on the Go plan: Hy4 Flash implements, DeepSeek V4.1 Flash reviews ([006](006-hy4-implements-deepseek-reviews.md), [008](008-review-seats-on-low.md)).
- The fallback route, for review-exhausted Go work and for orders sent off the Go plan, is DeepSeek V4.1 Flash implementing at `low` ([011](011-default-thinking-medium.md)) and an Opus or Sol reviewer, whichever plan has room (ruling 9). An Opus reviewer runs as a worker of a Claude seat (ruling 8).
- Lanes (the role delta, sigma and theta serve) orchestrate on DeepSeek V4.1 Flash. Once dynamic lanes exist, a project runs strong lanes orchestrated by Sol at `high` and cheap lanes orchestrated by DeepSeek V4.1 Flash; the integrator sends quality-dependent work to a strong lane (ruling 9). Workers and the fallback route are the same on both.
- The integrator seats, jerry (tfd) and mira (tooling), run GPT Sol at `high`, the strong lanes' level (ruling 9, superseding ruling 6's `medium`).
- The isolated review before a risky merge stays as tfd `docs/fable-sweeps.md` § Pre-merge review states it, run by an Opus or Sol reviewer, whichever plan has room (ruling 10, recorder's reading).
- Sol is the default strong GPT model, design included. Astra runs only when the owner asks for it (ruling 10).
- The daily sweep's triage and deep-review models are tfd `docs/fable-sweeps.md` § Providers (ruling 11).
- Gemini 4 Neon may give an optional second read of a plan or design, beside the regular plan review; it reviews no code (ruling 11).
- The dynamic-lanes build continues ([WO-dynamic-lanes](../../work-orders/WO-dynamic-lanes.md)).

**Why.** In the week from 2026-12-14 00:00 UTC, the box made 8,306 GPT calls, almost all Astra, against the owner's 631 messages. Those calls read 1.09B tokens, of which 1.05B were re-read context (charlie's count, `$HiMjwYS16iUpzsxLxCFxQBnkqSH3XhJH4EkfpRX5nTo`). A seat pays one full-context call per chat message, worker result and restart, and the two GPT integrator seats made about half of the calls (`$B0Bw6uzwdHE4AlLH-GdviJUQzK57ID-2gNbPtcbHlAk`). So the integrators' model sets most of the cost, and a review, being one bounded run per landing, is where a stronger model costs least. Astra stays the reviewer where review gates risk: Hy4 and DeepSeek both missed every fallback-arm bug in the 2026-12-12 trial ([009](009-reviewer-strength-over-lab.md)), and blind Sol reviews found 2 of Astra's 7 HIGH findings on two patches ([page](../../docs/investigations/review-model-sol-terra-2026-12.md)).

**Recorder's reading (rokusho), superseded by rulings 9 and 10.** The lane family `gpt` of WO-dynamic-lanes point 2a keeps its place as the second family, with these models: DeepSeek V4.1 Flash implements, Astra reviews. The daily sweep keeps Astra: ruling 6 relies on the sweep and names no change to it.

> **Scope clarified 2026-12-22** ([lane placement ruling](../../work-orders/WO-dynamic-lanes.md#replan-lane-placement-and-pickup)): the route is a launch choice, not a field on the work order. This does not change the worker choices settled here.
