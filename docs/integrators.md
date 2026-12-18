---
title: "Integrators"
type: reference
status: active
date: 2026-12-14
---

# Integrators

rokusho was named vps-setup until 2026-12-14.

The tooling repos (agent-chat, pi-config, infra) have two integrator seats, `rokusho` (Claude) and `mira` (pi, GPT-6.3 Astra). They are peers with the same standing, rights and rules: edit, push, dispatch (owner 2026-12-14, `work-orders/WO-mira-seat.md`). This page is how either one works. Global rules are in `APPEND_SYSTEM.md` and `APPEND_ORCHESTRATE.md`; this page adds only what is specific to integrating the tooling repos.

## Lanes

A lane is a pi seat that implements tooling work orders. Each lane has one owner integrator at a time, recorded here and nowhere else.

| Lane | Seat | Owner | Since |
|---|---|---|---|
| pi-aux | `pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae` | rokusho | 2026-12-14 |

**To take a lane, claim it before dispatching to it.** Edit this table and push it, then tell the other integrator by DM. A lane changes owner only when its owner hands it over, or agrees to in chat. The owning integrator dispatches to the lane, gates and lands its work, and relays its owner questions.

**At the cap.** An integrator whose `openai` calls hit OpenAI's usage-limit refusal stops until the reset and makes no model switch, whether or not relief is built (owner 2026-12-14, `docs/reviews/spend-and-lanes.md` SL14). Mira and Jerry share one ChatGPT plan, so a cap can hit either or both; the current handoff is manual. The queued `work-orders/WO-jerry-relief.md` proposes one exception: a relief seat takes only the capped seat's lanes in the table that owns them and returns them at the reset. This table holds tooling lanes only; tfd keeps its own.

## Areas without a lane

The production chat service (chatd on tfd-box, the homeserver on the VPS) and the infra repo are operated directly by an integrator, not through a lane. rokusho owns both until it hands one over here.

## Design between peers

**Spend GPT on tfd, not on tooling tandem work** (owner 2026-12-14, `$q5gzyJKbBuYIiEXG_TQ1Yp0ehwCZhkqNWHVvXRIVlpU`: "lighten the working in tandem part for you and Mira too - I want to save the bulk of our gpt spend for tfd focused work"). rokusho carries tooling work by default, dispatching to Claude workers or the pi-aux lane. Mira takes a tooling item only when rokusho hands it one. Consult the other integrator only on a design question that is hard to reverse, never for routine review. An owner question goes up with one integrator's view, unless the other was already asked.

Pull Jerry (tfd) in only when a tooling change affects how tfd builds, tests or lands. Send just that question and its evidence (owner 2026-12-14, #bug-triage-tfd thread `$oFZs-y_TqeWDFiwAVavc3cZKlI_OvEJU_NzLhSokpDQ`).

## Launch lines

Jerry, from 2026-12-18 20:58Z (`work-orders/WO-astra-tooling.md` stage 3, owner OK 2026-12-18 `$wSP5nGTvM9WqsmR6qGheIQRaYoUqiceKL6xttS4gJ2U`), in tmux `main` with cwd `~/Developer/tfd-jerry`:

```sh
/home/agent/bin/pi --name jerry --model openai/gpt-6.3-astra:high --session-id 01a27131-82e9-7577-91e6-f3e6f80ac509 -e ~/Developer/pi-config/extensions-optin/apply-patch.ts --exclude-tools edit,write,session_by_name,kagi_search,chat_who,chat_rooms
```
