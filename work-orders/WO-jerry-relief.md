# WO-jerry-relief: a relief seat on GPT-6.2 Sol covers a capped Astra integrator's lanes

Status: **queued** behind WO-jerry-spend, 2026-12-14. Integrator: vps-setup.

## Ruling

- Owner 2026-12-14, `$joQUXhSh89VeXktE5_yp5PMpghAkol5oFIyTSTXS6-o` (SL14): "stop jerry at the cap for now - deepseek flash would be too much of a downgrade, but we could consider something good but cost effective through openrouter?"
- Owner 2026-12-14, `$VqJB-Mr9n6KFKSedFi7dLz-0XCjFlKX1D5pH94tbGuA`: "also consider: a *separate* fallback agent that steps in, rather than literally taking over the same session?"
- Owner 2026-12-14, `$HS3tzN8Ry8Ekzv8keUh6mWPXH9Ug33HITXCER_arRok`: "yeah lets go with Sol". This answers vps-setup's comparison: GPT-6.2 Sol (Terminal-Bench 61.5, AA intelligence 57, about $0.035 per typical turn on OpenRouter), against Gemini 4 Neon and Hydrogen.

- Owner 2026-12-14, `$RSDSCUCcnGOyFd7gou_p20aCs7FldsbVzOlIACyIPgA`: "I'm thinking we probably want to just burn one 5hr cycle a day with Jerry and have an automated way for Charlie to pick back up any work Jerry was working on after that daily cycle - restarting every 5hrs is just going to burn the whole weekly limit in a day or so".
- Owner 2026-12-14, `$OUbMRzgmforyGX4alWxIooTBZFOf1XAZWZvuRSrbWQ0`: "Yeah agree with your deviation", to rokusho's tweak: Jerry runs while his weekly use is at or under the share of the week gone, and holds once ahead, instead of a fixed one window a day.
- Owner readings 2026-12-14: 5-hour window capped at 04:48 UTC (reset in 1h28m); weekly 31% used with its reset in 6d 14h, so about 15% per 5-hour window.

**Open (asked 2026-12-14):** whether Charlie replaces the Sol relief seat for Jerry's tfd lanes (recommended: yes), and whether Charlie covers all lane work or urgent lane work only while Claude runs over pace. Status stays queued until answered; the mechanism below is rewritten then.

**Recorder's reading.** "go with Sol" takes the recommended shape: a separate relief seat on `openrouter/openai/gpt-6.2-sol`, never a model switch inside the capped integrator's session. Sol on the `openai` provider is out, because it draws on the same capped plan. `jerry-relief` is the one named seat, covering Jerry, Mira or both under the shared plan (WO-mira-seat step 4). A capped integrator stops at the cap until the reset; relief moves its lanes, not its model (SL14).

## Mechanism

1. **Seat.** A pi seat named `jerry-relief` on `openrouter/openai/gpt-6.2-sol:high`, with its own clone of each repo whose lanes it covers: tfd for Jerry, agent-chat and pi-config for Mira. It is not permanent: it runs only while an Astra integrator is capped. One call was tested 2026-12-14 ("sol ok").
2. **Cap detection.** WO-jerry-spend records the cap reading, with its reset time, from OpenAI's usage-limit refusal. That reading is the trigger, whichever seat on the shared `openai` plan hit it (WO-mira-seat step 5). A capped seat cannot hand over, because it cannot make a model call.
3. **Handover, mechanical.** On a cap reading, a script moves every lane the capped seat owns to `jerry-relief` in the table that owns them: tfd's `docs/integrators.md` for tfd lanes, pi-config's `docs/integrators.md` for tooling lanes. The tooling repos share that one pi-config table. It routes mail for those lanes to the relief seat and starts it through the seat supervisor's start path (sessions/008). At the reset it moves each lane back to its original owner in the table it came from, and the relief seat writes its notes and stops. Put the switch in the existing lane table and chatd routing; add no second table or routing mechanism.
4. **Scope while relieving.** Urgent work on the capped seat's lanes only: gate, merge, answer lanes. It claims no new lane and registers no owner question; a question waits for the capped seat. Its notes go under a relief heading in `docs/seats/<seat>.md` in that seat's table repo: tfd for Jerry, pi-config for Mira; the seat reads them on resuming.
5. **Spend.** Its OpenRouter spend is its own ledger class and footer row, through WO-jerry-spend's plan table.

## Preparatory refactor

Depends on WO-jerry-spend's plan table and on the two lane tables in `docs/integrators.md`: tfd's and pi-config's. Re-check both at dispatch; `none` beyond them is expected.

## Acceptance

- A cap for Jerry moves his tfd lanes in tfd's table and starts the single seat `jerry-relief`; a cap for Mira moves Mira's tooling lanes in pi-config's table and starts that same seat; a shared cap moves both sets to that one seat and starts it. A row covers each switch, with no model call from a capped seat.
- The reset moves each lane back to its original owner in the table it came from, and the relief seat stops.
- Lane mail during a cap reaches the relief seat for the moved lanes only.

## Prohibitions

- No model switch inside a capped integrator's session.
- No Claude process is started or driven (external-tools/013).
- The relief seat runs only during a cap.
