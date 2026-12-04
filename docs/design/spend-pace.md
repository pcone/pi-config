# Spend pace

Status: measure only. The extension records spend and shows the pace. Nothing waits or is refused. The hold is S3. Decision: `decisions/external-tools/017-spend-pace-measurement.md`.

Normative statements are marked **Rule**. Other text explains a rule.

## Cost

**Rule.** The spend recorded is pi's `usage.cost.total`, for the `opencode-go` provider only, from four sources:

- each assistant message (`message_end`);
- each cache refresh, a `usage` entry of kind `cache_warm`, read from the session at the next `cache_warming_decision`, `agent_settled` or `session_shutdown`;
- each compaction that ran on the fleet seat. `compaction-model.ts` emits `FLEET_COMPACTION_EVENT` on `pi.events` with the usage after its summary succeeds. A compaction that fell back to the session's own model emits nothing;
- each branch summary (`session_tree`) whose session model is opencode-go and that an extension did not make.

**Rule.** Other providers record nothing.

pi's cost is a list-price estimate from the model table, not the provider's billed figure.

## Ledger

**Rule.** `$SPEND_PACE_DIR/ledger/<UTC day>.jsonl` is the only record of spend. `recordSpend` (`extensions/lib/spend-pace/ledger.ts`) is its only writer.

**Rule.** A row is one `O_APPEND` write of `\n<json>\n`, under 4 KB. A non-finite cost is rejected before any write.

**Rule.** The reader consumes through the last newline. A row still being written waits in the file until its newline lands.

The leading newline ends a crashed writer's fragment on its own line, so the fragment is counted as torn.

## Readings and the anchor

**Rule.** Readings of the endpoint share one fetch per directory in a process. The footer and the extension are loaded as separate modules, so the shared state lives on `globalThis`. A reading up to 60 s old (`ANCHOR_REFRESH_MS`) is served from memory. A fetch in flight is awaited by every caller.

**Rule.** A complete reading (rolling, weekly and monthly all present) is stored as `anchor.json` and appended to `anchor-history.jsonl`. Only complete readings are stored.

**Rule.** No hook waits on a reading. Session start, settle and the 60 s tick start a refresh and do not await it. A failure is reported once for each episode of the same failure.

## Period spend and allowance

**Rule.** A window's spend at `now` is the endpoint's percent times its cap, plus the ledger since the reading. After the window's reset it is the ledger since the reset. Caps: rolling $40, weekly $100, monthly `BUDGET` $200 (`config.ts`).

**Rule.** The day's allowance is written once per UTC day, at its first evaluation (`day-open/<day>.json`):

```
d       = days left in the period, today included
L       = real period length in days (28 to 31)
B       = BUDGET
R       = B - spent before today
even    = B * d / L
allowance = R/d                     if max(0, R - even) = 0
          = B/L + (R - even)/7      otherwise
```

The even-pace term and the day term both divide by the same `L`.

**Rule.** The shared state directory and the clock are arguments. Only `extensions/lib/spend-pace/index.ts` reads the environment or the home directory.

## Classes and admission

**Rule.** A request's class is `subagent` when `PI_SUBAGENT_DEPTH` is 1 or more. Otherwise it is `owner` when the input is typed (`source` interactive) or starts with `[owner, `, and `seat` otherwise. The class is set on input and held for the run. `agent_settled` resets it to `seat`.

**Rule.** The class table is `CLASSES` in `config.ts`. S3 holds a request when the day's ledger passes `allowance × dayFactor`, or the rolling or weekly spend passes its cap × `capFraction`.

| class | dayFactor | capFraction | releaseDelay |
| --- | --- | --- | --- |
| subagent | 1.0 | 0.80 | 60 s |
| seat | 1.25 | 0.90 | 15 s |
| owner | 1.5 | 0.97 | 0 |

**Rule.** An owner lift (`override.json`, field `until`) overrides every condition until that time. S4 writes it.

## Unarmed

**Rule.** The gate's anchor is read in this order, and the first matching line decides:

1. No API key for `opencode-go`: unarmed, `no API key`. A stored anchor is not used.
2. The stored anchor is at most 60 s old: armed with it. No fetch.
3. The reading is complete: armed with it, and stored.
4. The stored anchor is at most 5 min old (`ANCHOR_MAX_AGE_MS`): armed with it.
5. The reading is partial: unarmed, `incomplete reading`.
6. The reading failed and a stored anchor exists: unarmed, `no reading within 5 min`.
7. The reading failed and no stored anchor exists: unarmed, `never fetched`.

**Rule.** Unarmed holds nothing. The status line shows `pace: unarmed (<cause>)`, and a notice is shown once per episode of one cause.

**Rule.** The footer's Go row is separate from the gate's anchor:

- no API key: no row, as before;
- a stored anchor at most 60 s old: its row, with no fetch;
- otherwise the latest reading's row. A partial reading shows the windows it has. A failed reading keeps the last row.

Explanation: the owner chose fail-open over a hold on an outage (owner O3, 2026-12-04). The provider's own caps still apply. The footer keeps showing what the endpoint reported, as it did before the gate existed.

## Calibration

`impliedRates` (`calibrate.ts`) pairs consecutive readings in one window period. It takes the ledger's spend between them over the window's percent change, in dollars per percent. The plan's dollars per percent is the cap over 100 (`planDollarsPerPercent`).

Pairs across a window reset, and pairs with no percent rise, are skipped.

No command prints this yet. A one-off script reads `anchor-history.jsonl` and the ledger, and calls `impliedRates`. The owner checks the monthly figure against $2.00 before S3 arms the hold. S4 adds the CLI.

## Open points

- A compaction that falls back to the session's own model is not recorded. Compaction normally runs on the fleet seat.
- Pi's default summary can split a turn into two calls, and only one of them carries usage. A compaction recorded from that path can cost less than it did. The `session_compact` entry carries no provider, which is why the fleet path emits its own event.
- A branch summary made by an extension is not recorded, since its model is unknown here.
- A cache-warm entry is recorded at the next scan, one turn after its refresh.
- Spend before the first logged day is not in any local ledger. The endpoint's percent carries it, so the armed pace does not depend on it.
