---
status: active
---

# Model routes

Owner questions on the model routes. The item table is the list; each open item has a block under its id.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|
| MR1 | later | Should the cheap model route cap how many output tokens a request may ask for, or leave it uncapped, and should the error name the remaining balance? (recommended: cap it and name the balance) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |
| MR2 | later | On a rate-limit error: retry a fixed number of times, do not retry, or retry everything except a plan-quota block? (recommended: retry except a plan-quota block) | open | not-started | — | — | pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae | — |

## MR1 — Output-token cap on the cheap route

**Question** Should the cheap route cap how many output tokens a reply may ask for, or ask for everything and fail when the balance is thin? A request reserves its prompt plus its output tokens before it runs, so a large ask against a small balance fails partway through a long reply. No work is dispatched on this yet.
Not asking: the cap's value and the wording of the error.

**Terms**
  - **cheap route** — the config entry that names the low-cost model serving a session.
  - **output tokens** — the tokens a reply may contain; a request reserves them before it runs.
  - **balance** — the credit left on the provider account; a request the account cannot cover is refused.
  - **out-of-credit error** — the provider's refusal, HTTP 402, when the account cannot cover the request.

**Gap** No doc covers the cap on output tokens for the cheap route. `decisions/model-tiers/005-shared-allowance-not-buckets.md` covers how one allowance is shared across sessions and the too-many-requests refusal once it runs out, not the prompt-plus-output-tokens reservation, so a ruling would extend that file.

**Settled by** none found — `rg -ln 'max_tokens|402|flash route' docs/ decisions/` matches only data files and this review.

**Example** The `subagent-model-inheritance` child session, 2026-11-30, refused by the provider with an HTTP 402 out-of-credit reply:

```
402: … You requested up to 38831 tokens, but can only afford 29350 …
```

Within one call the credit the account could cover fell 34591 → 29350 tokens. Because a request reserves its prompt plus its output tokens, a large prompt fails even when the reply is short.

**Options**

- **(A) Cap output on the cheap route,** say at 8k, so the reservation fits a thin balance.
  **Pro:** A thin balance answers a short reply instead of refusing it.
  **Con:** A cap alone moves the problem; the error stays generic.
- **(B) No cap.** The reply dies and the error surfaces, as today.
  **Pro:** No reply loses output to a ceiling.
  **Con:** A thin balance kills a long report partway.
- **(C) Cap, and name the balance in the out-of-credit error** instead of a generic message (recommended).
  **Pro:** The cap bounds the loss; the message makes it actionable.
  **Con:** The cap must sit above the longest legitimate reply or long reports truncate.

**Reversibility** two-way — one config value and one message string.

**Confidence** medium — the balance behind the out-of-credit error has not recurred in six hours.

**Fresh read**: 2026-12-04 claude-haiku-5-5: Should the low-cost model setup limit how long one answer may be so a small remaining credit still covers it, or let every request ask for the full length and fail when credit runs short, and should the failure message say how much credit is left?
**Unblocks** Nothing — documentation only: no provider error in any session log for six hours.

## MR2 — Retry policy on rate-limit errors

**Question** Should a rate-limited reply keep the retries the tool already makes, drop them, or keep them except when the provider has blocked the account until its plan window resets? The tool retries a failed reply three times with a doubling backoff by default, and that backoff is not shared between sessions, so parallel sessions retry together. The retry policy for rate-limit errors waits on this answer.
Not asking: which sessions take it, or whether the retry loop moves out of the tool.

**Terms**
  - **rate-limit error** — the provider's reply that too many requests came too fast (HTTP 429).
  - **plan window** — the period the provider blocks every request until the account's allowance resets; it outlasts a short burst, which clears in seconds.
  - **backoff** — the wait before a retry; a shared backoff makes sessions wait together instead of each on its own.

**Gap** `decisions/model-tiers/005-shared-allowance-not-buckets.md`: "HTTP 429 hard block until the window resets". That settles that a plan window outlasts a bounded retry. It leaves open whether a retry should fire during one, and whether the backoff is shared, so the ruling lands there.

**Settled by** Same decision (the plan window); the tool's defaults are `retry.enabled` true, `retry.maxRetries` 3, `retry.baseDelayMs` 2000 (`pi docs/settings.md:130-137`), and our settings set no `retry` key.

**Example** Today a rate-limit error is retried after 2 s then doubling, with no random spread and no use of the wait the provider asks for (`pi-ai/dist/utils/retry.js:156-160`), then the reply ends with the error:

```
↻ retry 1/3 in 2000ms: Rate limit exceeded
↻ retry 2/3 in 4000ms: Rate limit exceeded
```

**Options**

- **(A) An explicit retry policy:** honour the wait the provider asks for, spread the delays randomly, share the backoff across sessions, at most 60 s.
  **Pro:** Sessions stop retrying together; a provider-requested delay is respected.
  **Con:** It is near the default, and still retries a plan window three times and fails anyway.
- **(B) Turn automatic retry off.**
  **Pro:** A rate-limit error costs no delay.
  **Con:** A short burst kills the reply outright, losing its tool work.
- **(C) Keep the default retry, but not on a plan window** (recommended) — a policy on the tool's defaults, not a new loop.
  **Pro:** It separates a short burst from a plan window without guessing at the window.
  **Con:** Telling a plan window from a transient failure can fail a recoverable reply.

**Reversibility** two-way — `retry.*` keys and one policy switch; reverting restores today's behaviour.

**Confidence** high — 53 rate-limit errors and 3 server errors in one hour, the plan-window ruling, two triage refinements.

**Fresh read**: 2026-12-04 claude-haiku-5-5: Should an agent keep trying again after a provider says it is getting too many requests, stop trying, or keep trying except when the provider has shut the account off until its usage allowance resets?
**Unblocks** Nothing — documentation only: no retry policy is dispatched; the default covers a short burst.

## Background

MR1's record: bug-triage's `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR1, from the child transcript of the `subagent-model-inheritance` row.

MR2's measurements: `pi-config-qa` counted 53 429s and 3 503s in the hour to 2026-12-01 20:22 across about 10 sessions, and one burst ran four minutes on 2026-11-29. Backoff is per seat, so parallel sessions retry in step, and a retried turn counts against its subagent's cap (one reviewer was at 66 of 150). That is why most 429s recover and the count overstates deaths. Records: `~/Developer/notes/bt-model-routes/MR1-MR2.md` § MR2 and `~/Developer/notes/registry-p1/mr1-mr2-from-bug-triage.txt`, including the 20:24 refinement.
