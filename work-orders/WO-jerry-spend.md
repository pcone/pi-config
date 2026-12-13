# WO-jerry-spend: monitor the ChatGPT plan Jerry runs on

Status: **blocked**, 2026-12-14. Integrator: vps-setup. Do not build the Mechanism below.

The owner rejected the list-price estimate (2026-12-14, `$0ZgITh8tP-tzUL3ZvecM0-F-HWlCM5vYfAVbUgyV_7o`): "I would rather not follow your idea unless it's totally accurate". The replacement reads the server's own figures. Those come from `chatgpt.com/backend-api/wham/usage` and the `x-codex-primary-*`/`x-codex-secondary-*` response headers, both under pi's `openai-codex` sign-in. lhl/pi-codex-status does this. This order is rewritten once the owner signs in that way and one reading matches chatgpt.com/codex/settings/usage.

## Ruling

Owner 2026-12-14, `$sTOm4wzJwmK3qqxM1MEBEQ_NZkIzQOEA0-Dc0CaLC0Y`: "we do need spend monitoring though".

## What the provider exposes (probed 2026-12-14)

- Responses from `api.openai.com/v1/responses` under the ChatGPT sign-in carry no rate-limit or usage-percent headers, only `x-codex-*` safety and turn-state headers.
- `chatgpt.com/backend-api/wham/usage` and `/codex/usage` answer 401 to this sign-in.
- Each response's `usage` has the token counts, and pi prices them from the model table (list prices).

## Mechanism

1. **Record.** spend-pace records pi's `usage.cost.total` for the `opencode-go` provider only (`docs/design/spend-pace.md` § Cost). Widen that rule to a provider table: one row per metered plan, `opencode-go` and `openai`, each with its own ledger class and allowance. Do not add a second recorder.
2. **Allowance.** The plan's allowance is unpublished. Start from a configured weekly dollar-equivalent, and calibrate it against the usage page in the owner's ChatGPT settings, which he reads out.
3. **Show.** The pace line gains an `openai <used>% of week` field.
4. **Cap.** A 429 from `openai` records a cap reading with its reset time. What Jerry then does is WO-jerry-seat step 5.

## Preparatory refactor

spend-pace's provider check is a literal `opencode-go` in the recorder and the hold (§ Cost, § The hold). Replace both with the provider table, behind the existing spend-pace tests.

## Acceptance

- An Astra call adds a ledger row in the `openai` class at list price, and an opencode-go call is unchanged.
- The pace line shows the openai field, with a row for each state.
- A 429 records the cap and its reset time.
