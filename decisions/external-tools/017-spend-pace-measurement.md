---
title: "Spend pace measures before it holds; the usage anchor is the endpoint's percent"
type: decision
status: accepted
date: 2026-12-04
---

# Spend pace: measure first, then hold

**Ruling (owner, 2026-12-03 and 2026-12-04).** Hold new opencode-go requests once the day's spend passes the day's allowance, or the rolling 5 h spend nears $40, or the week's nears $100. Build it ahead of the shared gate. The owner answered the plan's seven questions as recommended (`work-orders/WO-rate-gate.md` § Plan answers, owner event `$ucX2zUNAxYHG3U61hIR2G3IhKBG34osRhGyKfRVlUHQ`). On the usage source he wrote: "you can get accurate remaining usage numbers with the same API call our pi footer uses".

**What holds.** S2 measures and shows the pace. No request is held or refused. Three parts:

- Spend is pi's `usage.cost.total` on each opencode-go assistant message, each compaction that ran on the fleet seat, each cache refresh, and each branch summary on an opencode-go session. It is a list-price estimate, not the provider's billed figure.
- The period's spend is the endpoint's percent times the plan's dollar cap, plus the ledger since that reading. The endpoint is `GET /zen/go/v1/usage` (decisions/external-tools/006).
- Without a usable anchor the gate is unarmed. The status line shows `pace: unarmed (<cause>)`, and nothing is held.

The design, the formulas and the stages are in `docs/design/spend-pace.md`.

**Rejected: a ledger-only sum.** The meter holds about $70 of this period's spend that no local log has (`WO-rate-gate.md`, plan § 1.3). A ledger-only sum starts at $0 mid-period and grants about 70% too much.

**Rejected: a proxy at `baseUrl`.** It holds an open HTTP request and needs TLS, streaming and identity plumbing. The shared 429 gate remains the candidate for it. The decision core is a pure function that a proxy can call.

**Rejected: a daemon for the ledger.** It is one more process to keep alive. Each record is an append or a first-writer-wins create, so the ledger needs no lock and no daemon.
