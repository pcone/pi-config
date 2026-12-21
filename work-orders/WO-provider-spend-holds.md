# WO: every provider gets the same tiered hold, from its own remaining use

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan**, 2026-12-22. Two owner points are open (below). Carrier: rokusho (charlie handed it over at the owner's request, 2026-12-22, `$hC7sHdAmxztwhXTkdTeVKMaE6y2833evNJoyYCvCwbE`). Design home: `docs/design/spend-pace.md`.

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

## Open owner points

Both were sent to the owner 2026-12-22, each with a recommendation:
1. **Claude's tiers:**
   - (recommended) the same 80/90/97, against whichever of the 5h and 7d windows is fuller;
   - or limits he sets.
2. **GPT's reading:**
   - (recommended) Codex's own reported used-% per window, if a probe confirms it exposes one;
   - or keep the spend estimate, which needs an allowance from him.

## Mechanism (to pin at the spike)

- **Readings:** one table of plans, each with its reading source (`METERED_PLANS`). Claude reads the statusline JSON's `rate_limits`, which `lean.ts` already reads. GPT reads whatever point 2 settles.
- **Gate:** `gateFor` is per plan. A request to provider P consults only P's plan.
- **pi enforcement:** `before_provider_request` holds requests to any plan's provider, not only `opencode-go`. The hold's status text names the provider and states that other providers continue.
- **Claude Code enforcement:**
  - a `PreToolUse` hook on `Agent` refuses a Claude worker spawn over the subagent tier;
  - a `UserPromptSubmit` hook refuses a seat turn over the seat tier;
  - an owner-typed turn gets the owner tier.

  Each reply names Claude, and says pi seats and other providers are unaffected. The `claude workers paused` prompt-line clause goes; the hook is its one source.
- **Lean:** the routing hint (`pace lean: …`) stays advisory, and reads the same per-plan pace.

## Preparatory refactor

To pin at the spike: lift `gateFor` and `admit` off their `opencode-go`-only wiring into a per-plan gate behind the existing hold rows, before any second provider joins.

## Acceptance rows

Write these at the spike, each red under its mutation:
- per-provider isolation: a held Claude does not hold an `openai` request;
- the class tiers for each plan;
- the reply text names the provider, and says others continue;
- the Claude Code hook refuses a worker spawn at the subagent tier and not below it.

No real timers.
