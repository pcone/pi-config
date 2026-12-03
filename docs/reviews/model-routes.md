---
status: active
---

# Model routes

Owner questions on the model routes. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| MR1 | later | Flash route `max_tokens`: cap at 8k (A), no cap (B), or cap with a 402 naming the balance (C)? (C) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |
| MR2 | later | On a `429`: an explicit retry honouring `Retry-After` (A), retry off (B), or pi's default retry except on a plan-window `429` (C)? (C) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |

## MR1

**Question** Cap the flash route's `max_tokens` at 8k (A), leave it uncapped (B), or cap it and name the balance in the 402 (C)?
Not asking: the cap's value and the error text.

**Gap** No doc covers the flash route's `max_tokens`. `decisions/model-tiers/005-shared-allowance-not-buckets.md` covers the route's shared allowance and the 429 at exhaustion, not the request's prompt-plus-`max_tokens` reservation, so a ruling would extend that file.

**Settled by** none found — `rg -ln 'max_tokens|402|flash route' docs/ decisions/` matches only data files and this review.

**Example** The `subagent-model-inheritance` child session, 2026-11-30:

```
402: … You requested up to 38831 tokens, but can only afford 29350 …
```

Within one call the ceiling fell 34591 → 29350. A request reserves prompt plus `max_tokens`, so a large prompt fails even when the completion is short.

**Options**

- **(A) Cap output on the flash route,** say at 8k, so the reservation fits a thin balance.
  **Pro:** A thin balance answers a short turn.
  **Con:** A cap alone moves the cliff; the error stays generic.
- **(B) No cap.** The turn dies and the error surfaces, as today.
  **Pro:** No turn loses output to a ceiling.
  **Con:** A thin balance kills the turn mid-report.
- **(C) Cap, and name the balance in the 402** instead of a generic model error (recommended).
  **Pro:** The cap bounds the loss; the message makes it actionable.
  **Con:** The cap must sit above the largest legitimate turn or long reports and completion reports truncate.

**Reversibility** two-way — one config value and one message string.

**Confidence** medium — the balance behind the 402 has not recurred in six hours.

**Unblocks** Nothing — documentation only: no provider error in any session log for six hours.

## MR2

**Question** On a `429`: an explicit retry honouring `Retry-After` (A), `retry.enabled` off (B), or pi's default retry except on a plan-window `429` (C)?
Not asking: which seats take it, or whether pi's loop moves into the harness.

**Gap** `decisions/model-tiers/005-shared-allowance-not-buckets.md`: "HTTP 429 hard block until the window resets — no grace margin, no overage billing." That settles that a plan 429 outlasts a bounded retry. It leaves open whether an agent-level retry should fire on one, and whether backoff is shared across seats, so the ruling lands there.

**Settled by** Same decision (the reset window); pi's defaults are `retry.enabled` true, `retry.maxRetries` 3, `retry.baseDelayMs` 2000 (`pi docs/settings.md:130-137`), and our settings set no `retry` key.

**Example** Today a 429 is retried 2 s then doubling, no jitter, no `Retry-After` (`pi-ai/dist/utils/retry.js:156-160`), then the turn ends with the error:

```
↻ retry 1/3 in 2000ms: Rate limit exceeded
↻ retry 2/3 in 4000ms: Rate limit exceeded
```

**Options**

- **(A) Set an explicit retry policy:** honour `Retry-After`, add jitter, share the backoff across seats, at most 60 s.
  **Pro:** Seats stop retrying in step; a server-requested delay is respected.
  **Con:** It is near the default, and still retries a plan 429 three times and fails anyway.
- **(B) Turn `retry.enabled` off.**
  **Pro:** A 429 costs no delay.
  **Con:** A burst kills the turn outright, losing its tool work.
- **(C) Keep the default retry, and do not retry a plan-window `429`** (recommended) — a policy on pi's defaults, not a new loop.
  **Pro:** It separates a burst from a reset window without guessing at the window.
  **Con:** Telling a plan-window 429 from a transient one can fail a recoverable turn.

**Reversibility** two-way — `retry.*` keys and one policy switch; reverting restores today's behaviour.

**Confidence** high — 53 429s and 3 503s in one hour, the reset ruling, two bug-triage refinements.

**Unblocks** Nothing — documentation only: no retry policy is dispatched; the default covers a common burst.

## Background

MR1's record: bug-triage's `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR1, from the child transcript of the `subagent-model-inheritance` row.

MR2's measurements: `pi-config-qa` counted 53 429s and 3 503s in the hour to 2026-12-01 20:22 across about 10 sessions, and one burst ran four minutes on 2026-11-29. Backoff is per seat, so parallel sessions retry in step, and a retried turn counts against its subagent's cap (one reviewer was at 66 of 150). That is why most 429s recover and the count overstates deaths. Records: `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR2 and `~/Developer/notes/registry-p1/mr1-mr2-from-bug-triage.txt`, including the 20:24 refinement.
