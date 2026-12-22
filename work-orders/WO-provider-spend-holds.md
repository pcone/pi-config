# WO: every provider gets the same tiered hold, from its own remaining use

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan**, 2026-12-22. Owner points settled 2026-12-22. Carrier: tfd-agy, at the owner's request (2026-12-22, `$nAOtGj9ynL-FYgfU0pLZ54Rtn4XndID-uZuyYgYkMMY`); Mira gates. Earlier carriers: charlie, then rokusho (`$hC7sHdAmxztwhXTkdTeVKMaE6y2833evNJoyYCvCwbE`). Design home: `docs/design/spend-pace.md`.

## Ruling

**The owner at charlie's terminal, 2026-12-22, relayed by charlie:** "on the spend pace thing - all providers should really work the same, just with different limits. we have claude, gpt and opencode providers in use, and I'm also adding gemini through agy, but just worry about the first 3 for now. I want to use the same system of tiered spend pace limits depending on what type of session it is, but they need to be based on usage remaining from the relevant providers, and enforced *mechanically* with an auto reply that doesn't imply the session should hold off on usage of anything not on that provider".

This supersedes the open question on `spend-pace.md` line 79 (pi-config#90). This order rewrites that section.

*Recorder's reading (rokusho):*
- **Scope:** Claude, GPT (`openai`) and `opencode-go`. Gemini via agy is out of scope for now.
- **One mechanism:** one class table (`CLASSES`: subagent, seat, owner) and one gate, applied per provider, each against that provider's own remaining-use reading. Only the limits differ between providers.
- **The refusal:** a held request is refused or paused with a reply that names the provider and says other providers are unaffected. "Hold off" text that reads as a stop on all work is the defect the ruling names.

## State at 1126215 (charlie's census, to re-check at the spike)

| Provider | Reading | Mechanical hold |
|---|---|---|
| `opencode-go` | real (`/zen/go/v1/usage`) | per class, `capFraction` 0.80/0.90/0.97 |
| `openai` | estimate from list-price spend, with no allowance | none |
| Claude | real 5h/7d (`used_percentage`) | none; only the prompt line's `claude workers paused` at 80% of 5h |

## Owner answers (2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`)

- **Reply wording:** "probably don't say 'other providers are fine' because they might not be, 'this doesn't affect other providers' might be more appropriate?". A held request's reply names the provider and says "this doesn't affect other providers".
- **Tiers:** "agree on the same tiers for everything". Claude uses subagent/seat/owner at 0.80/0.90/0.97, against whichever of the 5h and 7d windows is fuller.
- **GPT reading:** "I believe the *codex specific* api has a call to get usage numbers, we aren't logged in to that in pi at the moment but we could auth just for the usage api - actual model use should remain through pi though". GPT reads used-% from the Codex usage API, under a login used only for that call. Model calls stay on pi's existing `openai` route. The login is interactive, and the owner runs it once. The `openai` spend estimate and its calibration go once the reading works.

## Additions: the sweep splits by spend pace (owner 2026-12-22, relayed by charlie)

tfd's review sweep sends each group of landings to GPT, Claude or Gemini, whichever has room (tfd `docs/fable-sweeps.md` § Providers; tfd `decisions/agent-orchestration/004-periodic-fable-sweep.md`). That needs three more things from spend pace:
- **A real GPT reading.** The estimate is stale (`openai 7d: ~876%, calibrated 196h ago`). The Codex usage call (§ Owner answers) replaces the calibrated estimate; it needs an owner-run Codex login. Until then, a recalibration needs a reading from the owner.
- **A Gemini reading** of the Antigravity quota, 5h and weekly. It follows the agy chat bridge (agent-chat branch `agy/mcp-bridge`). Gemini stays out of the hold's scope until a reading exists. This supersedes "out of scope for now" for the reading only.
- **Sweep due across providers.** `docs/design/spend-pace.md` § Sweep due reads Claude only, so a sweep waits for Claude even when GPT or Gemini has room. It becomes due when any provider in the table has room, using the same per-plan readings as the gate.

**Codex sign-in is for usage only** (owner 2026-12-22, at rokusho's terminal): "just signed in to codex in pi - make sure to only use that for usage fetching, actual model calls should still go through the standard gpt login". pi's `auth.json` holds it as the separate provider `openai-codex`. Every GPT model in `models.json` names `openai`, and nothing in pi-config or pi's settings routes a model call to `openai-codex` (checked 2026-12-22). The usage reader reads that sign-in and never sends a model request with it.

## Mechanism (to pin at the spike)

- **Readings:** one table of plans, each with its reading source (`METERED_PLANS`). Claude reads the statusline JSON's `rate_limits`, which `lean.ts` already reads. GPT reads the Codex usage API (owner answers above).
- **Gate:** `gateFor` is per plan. A request to provider P consults only P's plan.
- **pi enforcement:** `before_provider_request` holds requests to any plan's provider, not only `opencode-go`. The hold's status text names the provider and says "this doesn't affect other providers".
- **Claude Code enforcement:**
  - a `PreToolUse` hook on `Agent` refuses a Claude worker spawn over the subagent tier;
  - a `UserPromptSubmit` hook refuses a seat turn over the seat tier;
  - an owner-typed turn gets the owner tier.

  Each reply names Claude and says "this doesn't affect other providers". The `claude workers paused` prompt-line clause goes; the hook is its one source.
- **Lean:** the routing hint (`pace lean: …`) stays advisory, and reads the same per-plan pace.

## Preparatory refactor

To pin at the spike: lift `gateFor` and `admit` off their `opencode-go`-only wiring into a per-plan gate behind the existing hold rows, before any second provider joins.

## Acceptance rows

Write these at the spike, each red under its mutation:
- per-provider isolation: a held Claude does not hold an `openai` request;
- the class tiers for each plan;
- the reply text names the provider and says "this doesn't affect other providers";
- the Claude Code hook refuses a worker spawn at the subagent tier and not below it.

No real timers.
