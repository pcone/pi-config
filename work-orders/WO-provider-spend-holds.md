# WO: every provider gets the same tiered hold, from its own remaining use

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **implemented (pending Mira gate)**, 2026-12-23. Owner points settled 2026-12-22 and 2026-12-23. Carrier: tfd-agy, at the owner's request (2026-12-22, `$nAOtGj9ynL-FYgfU0pLZ54Rtn4XndID-uZuyYgYkMMY`); Mira gates. Earlier carriers: charlie, then rokusho (`$hC7sHdAmxztwhXTkdTeVKMaE6y2833evNJoyYCvCwbE`). Design home: `docs/design/spend-pace.md`.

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

## Owner answers (2026-12-22 and 2026-12-23, at tfd-agy's terminal, conversation `40ab558b-cd23-45ff-a768-9e887ce6427d`)

- **`agy` 3P Claude quota (owner 2026-12-22, verbatim):** "looks like agy has a separate quota for opus and sonnet usage too - it's worth including that in the mix, and preferring using it for your own decorrelated reviews before you call off to external claude or astra - I wouldn't let other providers launch reviews on that quota though".
- **7-day plan gating (owner 2026-12-23, verbatim selection to "How should 7-day plans (GPT, Claude, Gemini) gate?"):** "(Recommended) Daily pace allowance over 7d + 80/90/97% window caps (same formula as opencode-go's monthly pace day, so a 7d budget spreads across remaining days instead of burning to 80% on day 2)".
- **Cache freshness (owner 2026-12-23, verbatim selection to "How should `gemini` (and idle `openai`) usage caches stay fresh when no pi session is actively polling them?"):** "(Recommended) Keep `status` read-only (`peek`), add `spend-pace refresh` for on-demand/script use, and have `pi` seats + `chatd`'s periodic sweep tick keep caches fresh".

*Recorder's reading (tfd-agy):*
- `agy`'s `3p-5h` / `3p-weekly` buckets are stored separately under `plans/agy-3p` (`AGY_3P_STATE_NAME`, displayed as `agy-only`) and never placed in `METERED_PLANS`, `lean` or `SWEEP_PLAN_NAMES`.
- Weekly plans (`openai`, `claude`, `gemini`) reuse `dayAllowance` with `periodDays = 7` plus the 80/90/97% caps.
- `bin/spend-pace status` stays `peek = true` (writes nothing); `bin/spend-pace refresh [plan]` refreshes stale anchors on demand; `chatd`'s 10-minute sweep tick refreshes non-Claude sweep providers (`openai`, `gemini`) best-effort.

## Mechanism (to pin at the spike)

- **Readings:** one table of plans, each with its reading source (`METERED_PLANS`). Claude reads the statusline JSON's `rate_limits`, which `lean.ts` already reads. GPT reads the Codex usage API (owner answers above). Gemini reads `agy usage --json` (and stores `agy-3p` apart under `plans/agy-3p`).
- **Gate:** `gateFor` is per plan. A request to provider P consults only P's plan.
- **pi enforcement:** `before_provider_request` holds requests to any plan's provider, not only `opencode-go`. The hold's status text names the provider and says "this doesn't affect other providers".
- **Claude Code enforcement:**
  - a `PreToolUse` hook on `Agent` refuses a Claude worker spawn over the subagent tier;
  - a `UserPromptSubmit` hook refuses a seat turn over the seat tier;
  - an owner-typed turn gets the owner tier.

  Each reply names Claude and says "this doesn't affect other providers". The `claude workers paused` prompt-line clause goes; the hook is its one source.
- **Lean:** the routing hint (`pace lean: …`) stays advisory, and reads the same per-plan pace.

## Implementation notes (2026-12-23)

- **Single table & state layout:** `METERED_PLANS` holds `opencode-go`, `openai`, `claude`, `gemini` (plus `capErrors` preserved for `openai`, SL14/SL17). `SWEEP_PLAN_NAMES` and `readSweepReadings` derive from `METERED_PLANS[*].sweepLabel`. `agy-3p` lives separately under `plans/agy-3p` (`AGY_3P_STATE_NAME`) and is never admitted to shared pools.
- **Per-plan history & episodes:** `planStateDir(dir, plan)` isolates anchors, history, day-open files and episodes (`opencode-go` at root `dir`; others under `plans/<plan>`). Non-peek Claude reads persist history so Claude daily pace opens from pre-day history; `latestEpisodeAcrossPlans` lets `idle-lanes` see holds on any metered plan.
- **Claude Code hooks (`agent-chat`):** `UserPromptSubmit` peeks `pending` read-only before checking holds (preserving queued mail, `notified`, and typing) and shares `pi-config`'s `classOf`; `PreToolUse` on `Agent` fails closed on corrupt `rate-limits.json` (SL11). Live `~/.claude/settings.json` (`PreToolUse` matcher `"Bash|Agent"`), `~/.claude/CLAUDE.md`, and `chatd.service` restart apply on landing.

## Preparatory refactor

To pin at the spike: lift `gateFor` and `admit` off their `opencode-go`-only wiring into a per-plan gate behind the existing hold rows, before any second provider joins.

## Acceptance rows

Write these at the spike, each red under its mutation:
- per-provider isolation: a held Claude does not hold an `openai` request;
- the class tiers for each plan;
- the reply text names the provider and says "this doesn't affect other providers";
- the Claude Code hook refuses a worker spawn at the subagent tier and not below it.

No real timers.
