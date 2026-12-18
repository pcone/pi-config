---
title: "Only the session that wrote a plan has it reviewed"
type: decision
status: active
date: 2026-12-18
---

# Only the session that wrote a plan has it reviewed

**Ruling (owner, 2026-12-18, chat to rokusho):**
- "I feel like plan reviews should probably be done on Claude or gpt sessions with our current setup, not DeepSeek?" (`$YfDiiPYmFmcwq2ed8NQTBt9FhLpG_t1D_is-hdn9MUc`).
- "Okay with a DS plan review being an option for decorrelation though, launched from a Claude session, maybe high is appropriate given the rarity?" (`$XXzZjAi_CAv121VPxIsB6mqk5qQ8AYNbRmxHlWBXjFc`).
- "I think agents should never launch plan reviews of plans they received from elsewhere - the assumption should be that the caller got a review - we don't want to double up. But if the pi lanes do planning sometimes currently, plan reviews are still appropriate there" (`$BINKMtpIccqHMwJ0xTW8yRTB2jCmlJySiKo2UYEa_Rs`).

**What holds now.**
- A session never dispatches `review-plan` on a plan or work order it received. Its caller had it reviewed.
- An implementer cannot dispatch `review-plan`: it only receives plans (owner 2026-12-18, `$mcxgTXvE7PliQ02lGVAOokT122_6VqfYYbTG1B7pxLc` 👍 to the recommended option; `agents/implement.md` `allowedSubagents`).
- The session that wrote a plan has it reviewed. A pi lane reviewing a plan of its own uses `review-plan` (DeepSeek V4.1 Flash `:high`).
- A plan written by a Claude seat is reviewed in Claude or GPT sessions; the seat may add a DeepSeek `review-plan` at `:high` for decorrelation.

**Why.** The caller reviews a plan before handing it over. A second review of the same plan doubles the cost, and DeepSeek reviews made up most of the plan-review spend ($2.59 over 2026-12-13..17, 1,214 calls, 438 of them sigma's on WO-layout-follows-the-value).

**Recorder's reading (rokusho).** Whether a Claude-written plan's main review runs as a GPT `review-plan` subagent or by chat with a Claude seat is still open with the owner. Either way, this decision's rule does not change.
