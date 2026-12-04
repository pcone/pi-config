# Spend pace

Status: S2, measure only. The extension records spend and shows the pace. Nothing waits or is refused. The hold is S3. Decision: `decisions/external-tools/017-spend-pace-measurement.md`.

Normative statements are marked **Rule**. Other text explains a rule.

## Cost

**Rule.** The spend recorded for a request is pi's `usage.cost.total`, from three sources, for the `opencode-go` provider only:

- each assistant message (`message_end`);
- each compaction entry's `usage`, attributed to the fleet seat (`FLEET_PROVIDER`, `extensions/lib/fleet-model.ts`);
- each `usage` entry of kind `cache_warm`, read from the session at the next `cache_warming_decision`, `agent_settled` or `session_shutdown`.

**Rule.** Other providers record nothing.

pi's cost is a list-price estimate from the model table, not the provider's billed figure. The calibration below measures the gap.

## Ledger

**Rule.** `$SPEND_PACE_DIR/ledger/<UTC day>.jsonl` is the only record of spend. `recordSpend` (`extensions/lib/spend-pace/ledger.ts`) is its only writer.

**Rule.** A row is one `O_APPEND` write of `\n<json>\n`, under 4 KB. A non-finite cost is rejected before any write.

The leading newline ends a crashed writer's fragment, so the fragment is counted torn on its own line. The reader consumes through the last newline it has seen. A row still being written waits in the file until its newline lands.

## Anchor

**Rule.** The endpoint's reading is `$SPEND_PACE_DIR/anchor.json`. It is refreshed when older than 60 s (`ANCHOR_REFRESH_MS`). Only a complete reading (rolling, weekly and monthly all present) is stored. Each stored reading is appended to `anchor-history.jsonl`.

**Rule.** After a failed or incomplete fetch, the stored anchor serves until 5 min after its reading (`ANCHOR_MAX_AGE_MS`). After that there is no anchor.

The footer's Go row and the spend-pace extension both call `refreshGoAnchor`. One fetch per refresh cycle serves both.

## Period spend and allowance

**Rule.** A window's spend at `now` is the endpoint's percent times its cap, plus the ledger since the reading. After the window's reset it is the ledger since the reset. Caps: rolling $40, weekly $100, monthly `BUDGET` $200 (`config.ts`).

**Rule.** The day's allowance, written once per UTC day at its first evaluation (`day-open/<day>.json`):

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

**Rule.** The shared state dir and the clock are arguments. Only `extensions/lib/spend-pace/index.ts` reads the environment or the home directory.

## Classes and admission

**Rule.** A request's class is `subagent` when `PI_SUBAGENT_DEPTH` is 1 or more. Otherwise it is `owner` when the input is typed (`source` interactive) or starts with `[owner, `, and `seat` otherwise. The class is set on input and held for the run. `agent_settled` resets it to `seat`.

**Rule.** The class table is `CLASSES` in `config.ts`. S3 holds a request when the day's ledger passes `allowance × dayFactor`, or the rolling or weekly spend passes its cap × `capFraction`.

| class | dayFactor | capFraction | releaseDelay |
| --- | --- | --- | --- |
| subagent | 1.0 | 0.80 | 60 s |
| seat | 1.25 | 0.90 | 15 s |
| owner | 1.5 | 0.97 | 0 |

**Rule.** An owner lift (`override.json`, `until`) overrides every condition until its time. S4 writes it.

## Unarmed

**Rule.** With no anchor the pace is unarmed, and nothing is held. The cause is one of four:

- `no API key`: the model registry has no key for `opencode-go`. No fetch is made.
- `never fetched`: nothing stored, and the fetch failed.
- `no reading within 5 min`: the stored anchor is past its max age, and the fetch failed.
- `incomplete reading`: the fetch returned a payload without all three windows, and no anchor is held.

**Rule.** The status line shows `pace: unarmed (<cause>)`. A notice is shown once per episode. An episode is a run of unarmed reads with one cause.

The footer keeps its last good Go row while unarmed.

Explanation: the owner chose fail-open over a hold on an outage (owner O3, 2026-12-04). The provider's own caps still apply.

## Calibration

`impliedRates` (`calibrate.ts`) pairs consecutive readings in one window period. It takes the ledger's spend between them over the window's percent change, in dollars per percent. The plan's dollars per percent is the cap over 100 (`planDollarsPerPercent`).

The owner checks the monthly figure against $2.00 before S3 arms the hold. Pairs across a reset, and pairs with no percent change, are skipped.

A one-off script reads `anchor-history.jsonl` and the ledger, and calls `impliedRates`. S4 adds a CLI.

## Open points

- Compaction is attributed to the fleet seat. A compaction that falls back to the session model (`compaction-model.ts`) is recorded against the fleet seat too. The compaction entry carries no provider to tell them apart.
- A cache-warm entry is recorded at the next scan, so it can lag its refresh by one turn.
- Spend before 2026-11-26 is not in any local log. The endpoint's percent carries it, so the armed pace is unaffected.
- The rolling window's calibration is read by the same print, once the rolling window's resets are known.
