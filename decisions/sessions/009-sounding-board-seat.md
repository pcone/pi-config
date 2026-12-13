---
title: "Charlie gets a standing sounding-board seat, Jerry, on GPT-6.3 Astra; the pi oracle retires"
type: decision
status: accepted
date: 2026-12-14
---

# Sounding-board seat: Jerry

**Ruling (owner, 2026-12-14, DMs to vps-setup):**
- "If I were to add a $20/month chatgpt sub to our fleet, where would be the best place to slot it in?" (`$_Jej0_CehvOKAD-xwtLZatchmdmearXwpbPeHhDmRpo`).
- "the openai sub would definitely be intended to cover the same stuff as our Claude stuff does currently" (`$2wsq5oY0fLG5BjIVoHuXJPrQ6vxEzH8QANoQgRcVseE`).
- "Thinking it would be nice to give Charlie an agent to bounce ideas off of similar quality? How might that look?" (`$yCPghQKDBefX1v2dw9jeuhBTWH0nFb_M09yF-70Ptuk`).
- "Yeah standing seat sounds good. That DeepSeek oracle seat is actually getting a little stale - I don't think it's actually been useful for a while has it?" (`$gyRsPJ905kVe2sceDTdIJ3uPGM_zxYgZ8tvt9VE4IBo`).
- "I want to call our new session 'Jerry'" (`$aKTWtwWZC6ZT2EVofBiyh8HC1En6_h6tZK1d4Daf9Co`).

**What holds.**
- A named pi seat, `jerry`, runs GPT-6.3 Astra (`openai/gpt-6.3-astra`) on the owner's ChatGPT Plus plan, through pi's `openai` provider signed in with his ChatGPT account. Charlie talks to it over chat, in threads.
- It is not permanent. It starts on an undelivered DM (sessions/008) and costs nothing idle.
- It reads tfd from its own detached worktree and reads the records. It writes nothing, pushes nothing and dispatches nothing.
- Charlie briefs it bare (subagents/060): the question and pointers to the record, never the answer Charlie prefers.
- A suggestion that touches what the owner wrote or approved goes to the owner as a `deviation:` or an owner question.
- The `pi-oracle` skill (DeepSeek V4 Pro) retires when the seat lands. Proof and invariant checks become a question kind charlie takes to the seat.

**Why a standing seat.** Bouncing ideas is a conversation. A one-shot oracle forgets the thread between questions.

**Rejected: `pi-oracle` pointed at Astra.** It would be cheaper to build and unanchored per question, but it cannot hold a discussion.

**Why retire the oracle.** It has not run on this box since its install on 2026-11-26: its `logs/` directory was never created, and charlie's sessions hold no `pi-oracle/run.sh` call. Its last recorded use was the tfd threading reviews on the Mac (2026-11-09).

**Recorder's reading.** "similar quality" means Claude-tier, so the seat runs the flagship (Astra 6.3), not Luna or Sol. Which cheaper OpenAI models take reviewer work waits on the bake-off the recorder proposed. The owner has not ruled on that.

> **Superseded in part (owner 2026-12-14, `$sTOm4wzJwmK3qqxM1MEBEQ_NZkIzQOEA0-Dc0CaLC0Y`):** "I don't really want us to frame Jerry as 'sounding board for Charlie' - I'd rather they just both exist as first class peers, who can take primary ownership of any of the three pi lanes as they wish, and discuss design between them before surfacing questions to me. we do need spend monitoring though".
>
> **What holds now:**
> - Jerry is a tfd integrator with the same standing, rights and rules as charlie: edit, push, dispatch.
> - Either integrator takes primary ownership of any of the three lanes (delta, sigma, theta). One owner per lane at a time, recorded in one place.
> - Jerry and charlie discuss design between themselves before an owner question goes up.
> - Jerry's ChatGPT-plan use is monitored (WO-jerry-spend).
> - From the original ruling, the name, the model and the oracle's retirement stand. Read-only access, start-on-mail and the bare briefs are gone.
> - Open: what Jerry runs on when the plan allowance runs out (asked 2026-12-14).

> **Superseded in part (owner 2026-12-14, [SL14](../../docs/reviews/spend-and-lanes.md)):** The open item is answered: an Astra integrator stops at the cap until the reset and switches no model. SL14 rules a separate relief seat on GPT-6.2 Sol through OpenRouter, carried by `work-orders/WO-jerry-relief.md`. Recorder's reading (WO-mira-seat step 4): one seat covers Jerry, Mira or both under their shared plan.
