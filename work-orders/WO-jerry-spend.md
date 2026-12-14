# WO-jerry-spend: track Jerry's ChatGPT-plan use in pi's footer

Status: **landed**, 2026-12-14. Integrator: vps-setup. Three sequences: the metered-plan table (`5329ef6`), the `openai` estimate with its calibration and footer row (`b8b9bdd`), and the cap outranking the estimate with its miss record (`ad6c8f9`).

## Ruling

- Owner 2026-12-14, `$sTOm4wzJwmK3qqxM1MEBEQ_NZkIzQOEA0-Dc0CaLC0Y`: "we do need spend monitoring though".
- Owner 2026-12-14, `$bIgXmKfF_SL_EzSITO31UgcZ0uHjnKreJrW8F8238vs`: "yeah lets go with the recommendation, we'll have to go with the calibrated token measuring approach I rejected earlier for usage tracking - can we add a tracker to the footer in pi for that". That answered two things:
  - the route: calls use pi's `openai` sign-in (OpenAI's documented "ChatGPT plan usage" flow for open-source apps), and the `openai-codex` sign-in is removed (done 2026-12-14);
  - the meter: a calibrated token estimate, shown in the footer.
- Earlier the same day the owner rejected that estimate unless "totally accurate" (`$0ZgITh8tP-tzUL3ZvecM0-F-HWlCM5vYfAVbUgyV_7o`). It came back because the documented route exposes no usage figure.

## What the provider exposes (2026-12-14)

- **Per response:** `usage` token counts, which pi prices from the model table at list prices.
- **At the cap:** a `response.failed` with `subscription_sharing_usage_limit_exceeded`, or `subscription_sharing_usage_unavailable` (developers.openai.com/siwc/token-sharing-open-source, models and inference).
- **Not in code:** the percentage used. The owner sees it in ChatGPT Settings > Usage, per connected app. `chatgpt.com/backend-api/wham/usage` is undocumented and refuses this sign-in, so it is out of scope.

## Mechanism

1. **Record.** spend-pace records `usage.cost.total` for `opencode-go` only (`docs/design/spend-pace.md` § Cost). Replace the literal with a table of metered plans, `opencode-go` and `openai`. Each row carries its own ledger class, its windows and its allowance. One recorder serves both rows.
2. **Allowance.** The allowance is configured in list-price dollars per window: the 5-hour and the weekly window, which the plan publishes as limits without sizes. The owner reads Settings > Usage and states the percentage, and a `bin/spend-pace calibrate openai <window> <percent> --owner-event <id>` command rescales that window's allowance so the ledger's sum over it matches his reading. Each calibration is kept with its event id, and `status` shows the last one and its age.
3. **Footer.** The footer gains an `openai` row, styled like the Go row: estimated percent used in each window, marked as an estimate (`~`), plus the calibration's age. A window with no allowance yet shows its spend in dollars instead of a percent (`5h:$6.40`), and `status` says `openai 5h: uncalibrated, $6.40 spent` — never a percent no reading backs (owner 2026-12-14, `$kPtm1iUUPxG0fhl_IUCag46B-yXIa7iX22mFmg1L7Q4`, question SL15 in `docs/reviews/spend-and-lanes.md`).
4. **Cap.** The cap error records a cap reading with the time. The row then shows `cap` until the window's reset, whatever the estimate says. A cap seen while the estimate is under 90% logs a calibration miss and shows the gap. What Jerry does at the cap is WO-jerry-seat step 5.

## Preparatory refactor

The literal `opencode-go` checks in the recorder and in the footer's row builder become the plan table, behind the existing spend-pace and footer tests, before the `openai` row is added.

## Acceptance

- An Astra call adds a ledger row in the `openai` class at list price. Opencode-go rows are unchanged.
- `calibrate` rescales one window, and the next footer shows the stated percent within rounding.
- The footer row shows `~N%`, `cap`, and no row when `openai` is not signed in, one test per state.
- A cap error under an estimate below 90% records a calibration miss.

## Prohibitions

- No call to `chatgpt.com/backend-api`.
- No hold on `openai` requests. The pace gate stays opencode-go's until the owner rules otherwise.
