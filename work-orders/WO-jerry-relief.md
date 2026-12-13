# WO-jerry-relief: a relief seat on GPT-6.2 Sol covers a capped Astra integrator's lanes

Status: **queued** behind WO-jerry-spend, 2026-12-14. Integrator: vps-setup.

## Ruling

- Owner 2026-12-14, `$joQUXhSh89VeXktE5_yp5PMpghAkol5oFIyTSTXS6-o` (SL14): "stop jerry at the cap for now - deepseek flash would be too much of a downgrade, but we could consider something good but cost effective through openrouter?"
- Owner 2026-12-14, `$VqJB-Mr9n6KFKSedFi7dLz-0XCjFlKX1D5pH94tbGuA`: "also consider: a *separate* fallback agent that steps in, rather than literally taking over the same session?"
- Owner 2026-12-14, `$HS3tzN8Ry8Ekzv8keUh6mWPXH9Ug33HITXCER_arRok`: "yeah lets go with Sol". This answers vps-setup's comparison: GPT-6.2 Sol (Terminal-Bench 61.5, AA intelligence 57, about $0.035 per typical turn on OpenRouter), against Gemini 4 Neon and Hydrogen.

**Recorder's reading.** "go with Sol" takes the recommended shape: a separate relief seat on `openrouter/openai/gpt-6.2-sol`, never a model switch inside the capped integrator's session. Sol on the `openai` provider is out, because it draws on the same capped plan. One named seat, `jerry-relief`, covers either Jerry (tfd) or Mira (tooling), or both when the shared plan cap hits both; extending this order to any Astra seat is the recorder's reading of `work-orders/WO-mira-seat.md` step 4, not new owner words. Until this order lands, a capped integrator stops at the cap (SL14).

## Mechanism

1. **Seat.** A pi seat named `jerry-relief` on `openrouter/openai/gpt-6.2-sol:high`, with its own clone(s) of the repo(s) whose lanes it covers: tfd for Jerry, the tooling repos for Mira. It is not permanent: it runs only while an Astra integrator is capped. One seat, not one per capped integrator. One call was tested 2026-12-14 ("sol ok").
2. **Cap detection.** WO-jerry-spend records the cap reading, with its reset time, from OpenAI's usage-limit refusal. That reading is the trigger, whichever seat on the shared `openai` plan hit it (WO-mira-seat step 5). A capped seat cannot hand over, because it cannot make a model call.
3. **Handover, mechanical.** On a cap reading, a script moves every lane the capped seat owns to `jerry-relief` in each affected repo's authoritative lane table (`docs/integrators.md`): tfd's table for Jerry's lanes, the tooling table for Mira's. It routes mail for those lanes to the relief seat and starts it through the seat supervisor's start path (sessions/008). At the reset it moves the lanes back to their original owners in the same table(s), and the relief seat writes its notes and stops. Find where each lane table lives and how chatd routes lane mail, and put the switch there. Add no second table or routing mechanism.
4. **Scope while relieving.** Urgent work on the capped seat's lanes only: gate, merge, answer lanes. It claims no new lane and registers no owner question; a question waits for the capped seat. Its notes go under a relief heading in `docs/seats/<seat>.md` for each seat it covered, which that seat reads on resuming.
5. **Spend.** Its OpenRouter spend is its own ledger class and footer row, through WO-jerry-spend's plan table.

## Preparatory refactor

Depends on WO-jerry-spend's plan table and on each repo's authoritative lane table in `docs/integrators.md`. Re-check both at dispatch; `none` beyond them is expected.

## Acceptance

- A recorded cap moves Jerry's lanes to `jerry-relief` and starts it; a recorded cap moves Mira's lanes to the same seat and starts it. A shared cap moves both sets to that one seat. A row covers each switch, with no model call from a capped seat.
- The reset moves each set of lanes back to its original owner in its repo's table, and the relief seat stops.
- Lane mail during a cap reaches the relief seat for the moved lanes only.

## Prohibitions

- No model switch inside a capped integrator's session.
- No Claude process is started or driven (external-tools/013).
- The relief seat runs only during a cap.
