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
   - An in-cycle Astra review covering the landed changes saves a repeat deep review. Keep the landing in synthesis.
   - Log the GPT usage reading at each sweep's start and end for the first few, to size the cost.
2. **Pre-merge deep review on Astra** (tfd `docs/fable-sweeps.md` § Pre-merge review): a triggered landing no longer waits while Opus is off. **Superseded 2026-12-20** ([model-tiers/010](../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner `$sU8-RPxFK0iZXWIN9DD4G72diez9XzKuVusoQQIdESA`: "can we just drop that extra review for risky changes - our periodic sweep will cover that anyway"): the pre-merge review is dropped. **Reversed the same day** (owner 2026-12-20 `$5LU7kfO-wSE0wdkiwjXPcowTQ_FsyXndmTTvd2fCs8o`: "yeah lets stick with your recommendation for now, I'll monitor spending"): the pre-merge review stays, on Astra.
3. **GPT seats restart under the supervisor** (decision sessions/008 item 4 stays for Claude seats).
4. **Work reaches GPT integrators by dispatch,** not by the prompt-line nudges and the Stop hook built for Claude seats (agent-chat `docs/design/chat.md` § Backlog stop, § Sweep due). Claude seats keep them.
5. **Check:** live mail injection for pi seats covers everything the Claude-side watch restart and question-routing transcript read do; neither is needed for pi.

## Sweep boundary (planning, not dispatchable)

**tfd (Jerry)** owns the landing range, evidence, per-landing deep-review skip, synthesis and advancing `reviewed_through`. Retain `--count`, `--start`, the marker path and heartbeat shape (tfd `docs/fable-sweeps.md` §§ Contract, Pre-merge review and Synthesis). Count code landings *before* applying any skip. If all have qualifying reviews, run synthesis on those results and the backlog. No code landings means no run.

**Gate before launch.** Follow tfd `docs/plans/astra-sweep.md` §§ Division of work and Build order (`7e3444d01`). Use the same pinned tip for `--count` and `--start`. For each skip, tfd needs evidence covering that landing and retrievable findings or an explicit clean result, including staged and unnumbered work. A model name alone proves neither. A risky merge separately needs an isolated pre-merge review (tfd `docs/fable-sweeps.md` § Pre-merge review; 007, integrator’s reading, 2026-12-19). Neither check belongs in the launcher.

**Tooling (Mira)** owns pi launch, coordination and hold. Preserve the Claude path, not a second launch of the same range. Before dispatch settle the GPT hold signal and meter, calendar boundary, exclusive claim, interrupted-run recovery and launch authorization. A heartbeat reports activity; a read followed by a write does not exclude concurrent launches. Do not infer GPT headroom from the Claude gate.

**Preparatory refactor.** Keep the count and heartbeat readers in agent-chat `extensions/owner-asks/sweep.ts`. Separate shared progress from Claude admission in pi-config `extensions/lib/spend-pace/sweep-due.ts`. Characterize the prompt and wake together with `tests/spend-pace-sweep-due.test.ts` and agent-chat `tests/chatd/sweep-*.test.ts` and `tests/owner-asks-sweep.test.ts`. Use an injected clock and simulated providers. Items 3–4 share the [lane routing refactor](WO-dynamic-lanes.md#migration-proposal-not-dispatchable); item 5 needs the mail-path comparison first.

## Mail before GPT dispatch (items 4–5)

**Status: partial coverage**, agent-chat `6e5eb5d`. See `docs/design/chat.md` §§ Delivery state, Reply-waits and Backlog stop. A live pi socket replaces a one-shot watch while connected. It does not turn ready work into a message.

- `tests/chatd/extension.test.ts` covers reconnect and a reply during downtime. `tests/chat-behaviour/pi-delivery.test.ts` covers a failed initialisation, not a prolonged outage. After a failed reconnect the extension reports non-delivery until restart (`extensions/chat/index.ts`); Claude’s watch-gap alert excludes pi (`tests/chatd/watch-gap.test.ts`). Prove recovery or a visible failure for unattended starts, repeated drops and a live process with no chat connection.
- Before relying on replay, resolve [#40](https://github.com/pcone/agent-chat/issues/40): a later acknowledgement can hide an undelivered event. Pin the delayed event independently of the original incident. Exercise pending waits and owner answers across reconnect. Distinguish a chatd restart from restarting pi, which loses the live wait ([checkpoint waits](../docs/design/checkpoint-waits.md)).
- `tests/chatd/asks.test.ts` covers routing an answer and deduplicating a retry. Prove delivery to the right GPT seat after a handoff and reconnect, then its reply in the same thread. Keep pi's owner-chat rule (`APPEND_ORCHESTRATE.md` § Peers). The prompt-line permission in [013](../decisions/external-tools/013-tos-line-credentials-not-turns.md) belongs to the planned Claude hook (`WO-chat-questions`), not pi.

Trace (tfd R98 2026-11-23, R131 2026-12-10, R136 2026-12-13): `python3 scripts/ruling_trace.py 'Astra sweep|Fable sweep|pre-merge deep review|sweep due|sweep schedule|already had an Astra|daily sweep|pre-merge review'`.
