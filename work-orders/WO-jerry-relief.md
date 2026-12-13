# WO-jerry-relief: a relief seat on GPT-6.2 Sol covers Jerry's lanes while Jerry is capped

Status: **queued** behind WO-jerry-spend, 2026-12-14. Integrator: vps-setup.

## Ruling

- Owner 2026-12-14, `$joQUXhSh89VeXktE5_yp5PMpghAkol5oFIyTSTXS6-o` (SL14): "stop jerry at the cap for now - deepseek flash would be too much of a downgrade, but we could consider something good but cost effective through openrouter?"
- Owner 2026-12-14, `$VqJB-Mr9n6KFKSedFi7dLz-0XCjFlKX1D5pH94tbGuA`: "also consider: a *separate* fallback agent that steps in, rather than literally taking over the same session?"
- Owner 2026-12-14, `$HS3tzN8Ry8Ekzv8keUh6mWPXH9Ug33HITXCER_arRok`: "yeah lets go with Sol". This answers vps-setup's comparison: GPT-6.2 Sol (Terminal-Bench 61.5, AA intelligence 57, about $0.035 per typical turn on OpenRouter), against Gemini 4 Neon and Hydrogen.

**Recorder's reading.** "go with Sol" takes the recommended shape: a separate relief seat on `openrouter/openai/gpt-6.2-sol`, never a model switch inside Jerry's session. Sol on the `openai` provider is out, because it draws on the same capped plan. Until this order lands, Jerry stops at the cap (SL14).

## Mechanism

1. **Seat.** A pi seat named `jerry-relief` on `openrouter/openai/gpt-6.2-sol:high`, with its own tfd clone. It is not permanent: it runs only while Jerry is capped. One call was tested 2026-12-14 ("sol ok").
2. **Cap detection.** WO-jerry-spend records the cap reading, with its reset time, from OpenAI's usage-limit refusal. That reading is the trigger. Jerry cannot hand over, because a capped seat cannot make a model call.
3. **Handover, mechanical.** On a cap reading, a script moves every lane Jerry owns to `jerry-relief` in tfd's lane table (`docs/integrators.md`). It also routes mail for those lanes to the relief seat and starts it through the seat supervisor's start path (sessions/008). At the reset it moves the lanes back, and the relief seat writes its notes and stops. Find where the lane table lives and how chatd routes lane mail, and put the switch there. Add no second table.
4. **Scope while relieving.** Urgent work on Jerry's lanes only: gate, merge, answer lanes. It claims no new lane and registers no owner question; a question waits for Jerry. Its notes go to `docs/seats/jerry.md` under a relief heading, which Jerry reads on resuming.
5. **Spend.** Its OpenRouter spend is its own ledger class and footer row, through WO-jerry-spend's plan table.

## Preparatory refactor

Depends on WO-jerry-spend's plan table and on the lane table in `docs/integrators.md`. Re-check both at dispatch; `none` beyond them is expected.

## Acceptance

- A recorded cap moves Jerry's lanes to `jerry-relief` and starts it. A row covers the switch, with no model call from Jerry.
- The reset moves the lanes back, and the relief seat stops.
- Lane mail during the cap reaches the relief seat.

## Prohibitions

- No model switch inside Jerry's session.
- No Claude process is started or driven (external-tools/013).
- The relief seat runs only during a cap.
