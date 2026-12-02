# WO: one shared request gate for pi sessions

Slug-only draft. Status: **planned after the owner-asks work** (owner 2026-12-02: "Shared gate can be planned after owner asks yeah").

## What it is for

opencode-go answers 429 in bursts when many sessions run at once: 110 in five days, all in two bursts (2026-11-29 05:00 UTC; 2026-12-01 06:00–09:00 UTC), and again on 2026-12-02 from 08:03 UTC. Each failing session retries on its own, so a burst feeds itself.

## Shape to plan

- Every pi session's model requests pass one local gate. The gate learns the rate: it backs off on a 429 and raises slowly after successes. Over the rate, a request waits in a queue instead of failing.
- It adds no capacity. With many sessions each runs slower; the errors and retry storms go.
- Settle at planning: the seam (a provider `baseUrl` at a local proxy, or a shared limiter the pi extension consults), where its state lives, and what a session sees while queued.
