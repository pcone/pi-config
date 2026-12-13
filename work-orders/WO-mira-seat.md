# WO-mira-seat: Mira, a second tooling integrator on GPT-6.3 Astra

Status: **ready**, 2026-12-14. Integrator: vps-setup.

## Ruling

- Owner 2026-12-14, #bug-triage-tfd `$MIuPrJzpw04QlqtKEteufdwQW_t0bfTvycs7g3a-iP0`: "do you want to be involved in tooling questions like this, or should we make a separate gpt session so you can be tfd focused - suspect the split would be more token efficient?"
- Owner 2026-12-14, `$OwAwGAmpHKEQQil6ohtzxlaDha8gCocG6f_BBGjyeRU`: "Yeah, let's do it - @vps-setup can we make a tooling focused gpt session, essentially a sibling to you in the same way that Jerry is a sibling to Charlie".
- Owner 2026-12-14, `$FEDQn8Qo8XuM0357ktpqtDUiHyPCUbvcT3-RV-JMKqM`: "Mira is good". He also agreed the two seats share one ChatGPT allowance (`$qZyN1wcA3DNb9wnoz6vNSnyGtptxEcO3MHzazqjll0U`).

**Recorder's reading.** "a sibling in the same way" takes WO-jerry-seat's shape (sessions/009, as superseded 2026-12-14): a first-class peer, either of the two can own any tooling lane, and design talk between the two comes before an owner question. Jerry stays tfd-focused and is pulled into tooling only for a question about how tfd builds, tests or lands, carrying that question and its evidence.

## Mechanism

1. **Model and sign-in.** As WO-jerry-seat steps 1–2: `openai/gpt-6.3-astra:high` through the `openai` sign-in, under the 272k window. Mira and Jerry share one ChatGPT plan allowance.
2. **Seat.** A pi seat named `mira`, with its own clones `~/Developer/agent-chat-mira` and `~/Developer/pi-config-mira` (`bash bin/setup` in agent-chat; never pi-config's `bin/setup`). tmux window `mira` in session `main`. Registered on chat as `mira`, in #peers, #bug-triage-tools and #bug-triage-tfd.
3. **Tooling lane table.** Done with this order: `docs/integrators.md` lists the tooling lanes (agent-chat, pi-config, infra), each lane's owning integrator, and the handoff rule, the same shape as tfd's `docs/integrators.md`. vps-setup owns all of them at the start. The record is the integrator instructions both seats read. No copy per seat.
4. **At the cap.** Mira stops on OpenAI's usage-limit refusal, as Jerry does (SL14). WO-jerry-relief generalizes to any Astra seat: a capped seat's lanes go to the relief seat.
5. **Spend.** WO-jerry-spend's footer row covers the shared `openai` plan, whichever seat spends it.

## Preparatory refactor

WO-jerry-relief names Jerry alone. Make it seat-neutral (any Astra seat at the cap) before Mira starts using it. The tooling integrator rules sat unwritten in vps-setup's context; step 3 writes them down in this same landing.

## Acceptance

- Mira runs on `openai/gpt-6.3-astra:high`, registered on chat as `mira`.
- `docs/integrators.md` lists each tooling lane with exactly one owner.

## Prohibitions

- No Claude process is started or driven (external-tools/013).
- No second copy of the integrator instructions.
