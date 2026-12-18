# WO-drop-claude-workarounds — GPT seats run without the mechanisms Claude's terms forced

Status: **draft**, 2026-12-19. Integrator: Mira. Drafted by rokusho.

## Ask

Owner 2026-12-19 (`$y0lefKB1VG44NQGBoS3OZiOARkusMaC9iEMM132TlIQ`): "can we switch our fable sweep system over to astra too now, and also make launching it fully automatic (does gpt tos allow this?) / anything else you can see that we were doing in a clunky way just because of claudes TOS before".

Ruling (`$hodQogvYYuEancWk0bTlKhpgza3qmVtZqiZimIFw3Z8`): "yeah agree on the drop the claude workarounds order, just make sure not to drop any of it *for claude sessions* we will still be using those as sounding boards etc going forward / agree on sweep daily / we were skipping items that already had an astra review yeah? but we do still want those to be included in the group analysis part".

## Rules

- **Claude sessions keep every mechanism.** The terms line (decision external-tools/013, agent-chat `docs/design/chat.md` § Terms of Service compliance) still binds Claude Code seats, which stay on as second-opinion and co-planning seats. Each change applies to pi seats only.
- **Terms on the GPT side** (rokusho's reading, unverified against OpenAI's Service Terms): OpenAI's Codex auth docs say ChatGPT access tokens "are intended for trusted scripts, schedulers, and private CI runners"; no clause found bans unattended or concurrent runs on one person's account. Whether pi is an approved third-party client is open; the owner can check for it in his ChatGPT connected-apps settings.

## Items

1. **Fable sweep moves to Astra and launches itself** (tfd `docs/fable-sweeps.md`, pi-config `decisions/settings/012-fable-sweep-by-pace.md`).
   - A scheduler starts a pi sweep session on Astra high once a day, over the code landings since `reviewed_through`; no run on a day with none, and none while the GPT pace holds.
   - Replaces the 40-landing count and the Claude 7-day gate. The 40 batch existed because a Claude seat had to be nudged and each sweep cost 12-14% of a Claude week (sweep log, 11-23 to 12-17: five sweeps, 40-46 code landings each, about 8 a day).
   - A landing that already had a pre-merge review skips the sweep's deep review, and its review's findings still go into the synthesis pass.
   - Log the GPT usage reading at each sweep's start and end for the first few, to size the cost.
2. **Pre-merge deep review on Astra** (tfd `docs/fable-sweeps.md` § Pre-merge review): a triggered landing no longer waits while Opus is off.
3. **GPT seats restart under the supervisor** (decision sessions/008 item 4 stays for Claude seats).
4. **Work reaches GPT integrators by dispatch,** not by the prompt-line nudges and the Stop hook built for Claude seats (agent-chat `docs/design/chat.md` § Backlog stop, § Sweep due). Claude seats keep them.
5. **Check:** live mail injection for pi seats covers everything the Claude-side watch restart and question-routing transcript read do; neither is needed for pi.

Preparatory refactor: to be settled per item before dispatch.
