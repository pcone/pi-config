---
status: active
---

# Model routes

Owner questions on the model routes. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit |
|----|----------|------|----------------|------------|-------|---------|
| MR1 | later | Cap the flash route's `max_tokens` and name the balance in its 402 error, or leave the route uncapped? (cap with the balance message) | open | not-started | — | — |
| MR2 | later | On a `429`, retry only when `Retry-After` is present and at most 60 s, or never retry? (retry only with `Retry-After` at most 60 s) | open | not-started | — | — |

## MR1

**Example.** The 402 the flash route returned on 2026-11-30, in a child session of the `subagent-model-inheritance` row:

```
402: … You requested up to 38831 tokens, but can only afford 29350 …
```

Within one call the affordable ceiling fell from 34591 to 29350. A request reserves prompt plus `max_tokens`, so a large prompt fails even when the completion is short.

**Options.**

- A. Cap output on the flash route, say at 8k, so the reservation fits a thin balance.
- B. No cap. The turn dies and the error surfaces, as today.
- C. Cap, and name the balance in the 402 instead of a generic model error. **Recommended.** The cap bounds the loss and the message makes it actionable; a cap alone moves the cliff. The cap must sit above the largest legitimate turn, or long reports and completion reports truncate.

**Unblocks.** Nothing today: no provider error in any session log for six hours, and the model-inheritance rows run on the faux provider. It bites a thin balance mid-report, which is how it first showed.

Source: bug-triage's record, `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR1.

## MR2

**Example.** The error `opencode-go/deepseek-v4.1-flash` returned to bug-triage on 2026-12-01T19:04 (+13:00), surfaced as a model error:

```
Rate limit exceeded
```

Plan-route `429`s are a reset window (`decisions/model-tiers/005-shared-allowance-not-buckets.md`: 429 until reset), and one burst of them ran four minutes on 2026-11-29. No bounded retry outlasts a reset window.

**Options.**

- A. Bounded jittered retry: three attempts, honour `Retry-After`, at most 60 s in total, then today's behaviour.
- B. No retry. Today's behaviour.
- C. Retry only when `Retry-After` is present and at most 60 s, never on a plan-window `429`. **Recommended.** It separates a burst from quota without guessing at a window; A retries a plan `429` three times and fails anyway.

**Unblocks.** A turn that today dies on a burst, losing its tool work, costs a delay instead.

Source: bug-triage's record, `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR2, and its 2026-12-01 429 note, `~/Developer/notes/registry-p1/mr1-mr2-from-bug-triage.txt`.
