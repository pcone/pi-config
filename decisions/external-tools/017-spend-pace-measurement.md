---
title: "Spend pace measures before it holds; the usage anchor is the endpoint's percent"
type: decision
status: accepted
date: 2026-12-04
---

# Spend pace: measure first, then hold

**Holds now.** The hold is on and gates on the usage page's percent, not dollars: see the supersession note at the end. Read current behaviour in `docs/design/spend-pace.md`.

**Ruling (owner, 2026-12-03 and 2026-12-04).** Hold new opencode-go requests once the day's spend passes the day's allowance, or the rolling 5 h spend nears $40, or the week's nears $100. Build it ahead of the shared gate. The owner answered the plan's seven questions as recommended (`work-orders/WO-rate-gate.md` § Plan answers, owner event `$ucX2zUNAxYHG3U61hIR2G3IhKBG34osRhGyKfRVlUHQ`). On the usage source he wrote: "you can get accurate remaining usage numbers with the same API call our pi footer uses".

**What holds.** S2 measures and shows the pace. No request is held or refused. Three parts:

- Spend is pi's `usage.cost.total` on each opencode-go assistant message, each compaction that ran on the fleet seat, each cache refresh, and each branch summary on an opencode-go session. It is a list-price estimate, not the provider's billed figure.
- The period's spend is the endpoint's percent times the plan's dollar cap, plus the ledger since that reading. The endpoint is `GET /zen/go/v1/usage` (decisions/external-tools/006).
- Without a usable anchor the gate is unarmed. The status line shows `pace: unarmed (<cause>)`, and nothing is held.

The design, the formulas and the stages are in `docs/design/spend-pace.md`.

**Rejected: a ledger-only sum.** The meter holds about $70 of this period's spend that no local log has (`WO-rate-gate.md`, plan § 1.3). A ledger-only sum starts at $0 mid-period and grants about 70% too much.

**Rejected: a proxy at `baseUrl`.** It holds an open HTTP request and needs TLS, streaming and identity plumbing. The shared 429 gate remains the candidate for it. The decision core is a pure function that a proxy can call.

**Rejected: a daemon for the ledger.** It is one more process to keep alive. Each record is an append or a first-writer-wins create, so the ledger needs no lock and no daemon.

## Superseded in part (owner 2026-12-04)

Owner 2026-12-04, `$oAGIyFJdC2tOOs0YS--mpcHnlVEmzE15wzSxrN831wA`: "Yeah a sounds good", after "I would rather get that in sooner and adjust once you have more data than delay it another day" (`$m4JgQkXmyNKJih-t7iJx9k_BFcfX8F4eVQvYDSSTn48`). Option (a) of vps-setup's question: turn the hold on now, gating on the usage page's own percentages (subagents pause once today's share of the month is used, seats at 1.25 times, owner turns at 1.5 times, the 5-hour and weekly windows near full stop everyone), with no dollar conversion. It was chosen over (b), dollars as planned after a day of data.

What it replaces here:

- "S2 measures and shows the pace. No request is held": S3 holds, in `before_provider_request`.
- "The period's spend is the endpoint's percent times the plan's dollar cap, plus the ledger since that reading": the gate uses the percent alone. Today's use is the monthly percent now less the monthly percent when the UTC day opened. The ledger measures and calibrates dollars per percent and is not read by the gate.
- The hold's thresholds in dollars ($40 rolling, $100 weekly, the allowance in dollars) are percents: 80, 90 and 97 of each window by class, and the allowance in percent of the month with the same formula.

Unchanged: the unarmed rule, the rejected ledger-only sum, proxy and daemon. The shared fetch across processes (a lock naming its holder's pid) answers the same rejection of a daemon. Recorder's reading, not the owner's words: the formula keeps its shape in percent units.
