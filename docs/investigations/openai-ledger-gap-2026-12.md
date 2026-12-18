---
title: "OpenAI ledger gap after seat sync"
by: mira
gates: historical spend correction (pi-config issue 83)
---

# OpenAI ledger gap after seat sync

## Expect

Exploratory check before a backfill. A reload is not evidence that all preceding turns are missing. Check what the ledger already counts.

## Data

Read-only on tfd-box, pi-config `c627ec6`. Window: 2026-12-16 09:46:08 to 2026-12-18 22:41 UTC, end excluded. Load does not affect this count. No session logs or credentials used.

## Method

Run from pi-config against the original ledger, before correction or expiry. The command prints no session ids or messages.

```sh
bun -e '
import {spendPaceDir, Ledger} from "./extensions/lib/spend-pace/index.ts";
const d = new Ledger(spendPaceDir()), stats = new Map();
for (const {row, variant} of d.parsed(Date.parse("2026-12-16T09:46:08Z"), Date.parse("2026-12-18T22:41:00Z"))) {
  if (row.plan !== "openai" || !["mira","jerry"].includes(row.seat)) continue;
  const time = new Date(row.t).toISOString();
  const key = [variant,row.seat,row.cls,row.kind,time < "2026-12-18T20:58:00Z" ? "early" : "late"].join(" ");
  const o = stats.get(key) ?? {first:time,count:0,usd:0};
  if (time < o.first) o.first = time;
  o.count++; o.usd += row.cost; stats.set(key,o);
}
console.log(JSON.stringify([...stats]));'
```

## Result

All listed rows are attributed OpenAI turns on December 18. The split at 20:58 UTC is [Jerry's tool trial restart](../integrators.md#launch-lines), not an inferred metering boundary.

| Seat | Class | Window | First UTC | Turns | Ledger dollars |
|---|---|---|---|---:|---:|
| Jerry | seat | early | 07:50:28.631 | 158 | 13.9572 |
| Jerry | seat | late | 21:20:29.695 | 60 | 4.5410 |
| Mira | owner | late | 22:33:47.257 | 28 | 2.8475 |
| Mira | seat | late | 22:38:28.021 | 9 | 0.7053 |

## Limits

A first recorded turn does not date a reload or prove which earlier turns are missing. The issue's 386 turns and $37.68 describe its original observation, not a verified correction. The [ledger](../design/spend-pace.md#ledger) appends rows without a message id. The recorder uses the time it records a turn, not a historical message timestamp.

## Verdicts

- rejected: replay through each seat's reported restart with every turn classified as seat work. Jerry already has 158 rows before that restart. Mira's first 28 rows carry a different class. Revisit: independently verified per-seat gaps and attribution, with a reviewed dry run that rejects ambiguous overlaps and a rerun that adds nothing.

## Recovery plan

Keep the ledger unchanged. Require a reviewed source of usage metadata with stable identities, attribution and cutoffs. Reconcile it to existing rows by session, class, kind, day and amount before proposing any writes. Stop on a missing or ambiguous match. Test interruption and replay on a disposable ledger. Check retention order before a live append, since touching an older segment changes its expiry. Reconcile totals after a reviewed correction. Track the stale-extension fix separately in [issue 83](https://github.com/pcone/pi-config/issues/83).
