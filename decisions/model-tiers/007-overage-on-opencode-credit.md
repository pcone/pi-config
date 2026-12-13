---
title: "Past the Go allowance, both tiers bill OpenCode credit"
type: decision
status: accepted
date: 2026-12-14
---

# Past the Go allowance, both tiers bill OpenCode credit

**Ruling (owner, 2026-12-14, DM to vps-setup `$_iefAXwIvix2d_SSfzPF09Ncn5dQP8w7jj-q6_oVJ8A`):** "Cool sounds good - I just lifted spend pacing till the end of the month and added some open code credit so we can see how it goes". This answers the recommendation in `$lMCCKEW-JCxBsI3iHZINrLi9KufpFy0CReXPWYr6Iw0`'s reply.

**What holds.** Once the Go allowance runs out, implementers (Hy4 Flash) and reviewers (DeepSeek V4.1 Flash, decision 006) keep running on OpenCode, billed to Zen credit ("Use balance", decision 005). No model routes through OpenRouter. The spend-pace hold is lifted through the end of the billing month, 2026-12-16 (owner, `$bKARtcNHPs8L1dnQ1nLwBK-_wooVqQY0UnJ4CrpMGDI`: "I believe end of the billing month is the 16th"), to measure overage.

**Why OpenCode.** Agent turns are mostly cache reads: about 95k cached, 5k fresh input and 1.5k output per turn. At list prices on 2026-12-12 (pi's model list), the cost per turn was:

| Model | OpenCode Zen | OpenRouter |
|---|---|---|
| DeepSeek V4.1 Flash | $0.0019 | $0.0027 |
| Hy4 Flash | $0.0011 | $0.0005 |

OpenRouter's cache-read price for DeepSeek is 6× OpenCode's. Hy4 is cheaper on OpenRouter, but the gap is single-digit dollars a month at our pace. OpenRouter's cached price also holds only while requests stick to one upstream provider, so its real cost is higher than listed.

**Revisit.** After 2026-12-16, measure the lifted stretch's Hy4 overage from the ledger and OpenCode's usage page, and check the live prices. If Hy4 overage passes about $20 a month, route Hy4 alone through OpenRouter (recorder's threshold, not the owner's).
