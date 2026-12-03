---
status: active
---

# Model routes

Owner questions on the model routes. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| MR1 | later | Flash route `max_tokens`: cap at 8k (A), no cap (B), or cap with a 402 naming the balance (C)? (C) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |
| MR2 | later | On a `429`: a bounded jittered retry (A), no retry (B), or a retry only when `Retry-After` is at most 60 s (C)? (C) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |

## MR1

**Example.** The 402 the flash route returned on 2026-11-30, in a child session of the `subagent-model-inheritance` row:

```
402: … You requested up to 38831 tokens, but can only afford 29350 …
```

Within one call the affordable ceiling fell from 34591 to 29350. A request reserves prompt plus `max_tokens`, so a large prompt fails even when the completion is short.

**Options.**

- **(A) Cap output on the flash route,** say at 8k, so the reservation fits a thin balance.
- **(B) No cap.** The turn dies and the error surfaces, as today.
- **(C) Cap, and name the balance in the 402** instead of a generic model error (recommended). The cap bounds the loss and the message makes it actionable; a cap alone moves the cliff. The cap must sit above the largest legitimate turn, or long reports and completion reports truncate.

**Unblocks.** Nothing today: no provider error in any session log for six hours, and the model-inheritance rows run on the faux provider. It bites a thin balance mid-report, which is how it first showed.

Source: bug-triage's record, `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR1.

## MR2

**Example.** The error `opencode-go/deepseek-v4.1-flash` returned to bug-triage on 2026-12-01T19:04 (+13:00), surfaced as a model error:

```
Rate limit exceeded
```

Plan-route `429`s are a reset window (`decisions/model-tiers/005-shared-allowance-not-buckets.md`: 429 until reset), and one burst of them ran four minutes on 2026-11-29. No bounded retry outlasts a reset window.

**Options.**

- **(A) Bounded jittered retry:** three attempts, honour `Retry-After`, at most 60 s in total, then today's behaviour.
- **(B) No retry.** Today's behaviour.
- **(C) Retry only when `Retry-After` is present and at most 60 s,** never on a plan-window `429` (recommended, with two refinements from bug-triage (2026-12-01)): the backoff is shared across seats, so parallel sessions do not retry in step; and a provider error does not count toward a turn cap. It separates a burst from quota without guessing at a window; A retries a plan `429` three times and fails anyway.

**Unblocks.** A turn that today dies on a burst, losing its tool work, costs a delay instead.

**Evidence.** In the hour to 2026-12-01 20:22, `pi-config-qa` counted 53 `429`s and 3 `503`s across about 10 sessions. Retries usually succeed within seconds, and each retried turn counts against its subagent's cap (one reviewer was at 66 of 150).

Source: bug-triage's record, `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR2, its 2026-12-01 429 notes, and its refinement at 20:24, all in `~/Developer/notes/registry-p1/mr1-mr2-from-bug-triage.txt`.
