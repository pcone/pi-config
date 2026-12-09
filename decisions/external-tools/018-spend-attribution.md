---
title: "Spend attribution: each ledger row names its seat, role and work order, written when it is spent"
type: decision
status: accepted
date: 2026-12-09
---

# Spend attribution: record at write

**Ruling (owner, 2026-12-09).** Goal: "Yeah if we can enhance the data collection without increasing cost we should - I want to be able to track spend, and why fairly well" (`$136d6N9KC9HmK5hAbl2Kx_xAZyplMGE5Yb6dNbmxseM`). Q1 answered A: "(A) Use `workOrderPath` and inheritance, persist it, and let the report measure the gap (recommended)." (`$AO75rTy2jzgUNib2ZIGLC0LA9OzJUwvnrFZwbGgddkM`). The order's § Open questions holds the question and the three options.

**What holds.** Each row carries `seat`, `role` and `wo`, set when the row is written. The rule is in `docs/design/spend-pace.md` § Ledger and § Classes and admission. Attribution is resolved in `extensions/lib/spend-attribution.ts` and nowhere else.

**Recorder's reading, not the owner's words.** The rule against joins is the recorder's reading of the owner's cost objection, quoted in the next section; the owner did not state it as a rule. The choice of record-at-write over a join rests on cost: a join reads session logs at report time, and the owner named that cost when he set aside the session-log work.

## Why record at write: the cost of a join

Owner 2026-12-09, `$duTgQ08ZVvx1F7FVlNTayezXWKv-uuuHlX_jIK6W558`: "E.g. our abandoned session log stuff got really expensive to parse". `~/.pi/agent/sessions` held 516 MB at the time.

Rejected: joining each `subagent-<uuid>` sid to its `/tmp/pi-subagent-<sid>.meta.json` at report time. The metas sit in `/tmp`, which is cleared at reboot, so the join would lose rows. It is also the report-time parse whose cost the owner objected to.

## Work order from the dispatch, not the brief

Rejected: parsing a work-order stem out of the brief text (Q1 option B). Two regexes already exist for it (`records.ts`, `watch-session-v2.ts`) and disagree. A brief that cites an earlier order would be read as the executed one.

Rejected: a new `subagent` parameter `work_order` (Q1 option C). It duplicates `workOrderPath`, which names "the order this task executes", and adds tool surface.

The stem comes from `workOrderPath` (declared), else the dispatcher's own `PI_SPEND_WORK_ORDER` (inherited). The owner agreed to splitting the resolver into `seatWoOf` and `attributionOf` (owner 2026-12-09, "Agree"; `$0jQshqzrJvrRLTxWz0HRIeNe5KvO_W-gtZH8DsLgB0M`), so a spawn needs no input class.

## A row whose seat is unresolvable is written

Rejected: dropping the row. The write runs in a child's hook, where pi swallows the error, after the model request has been paid for.

Rejected: a child that refuses its first model request when unstamped. It would make the state impossible instead of recorded. Unverified: whether pi lets a hook fail a request (`before_provider_request` is documented to delay, not to veto). If a spike shows it can, this is the better shape and the `unattributed:unstamped` seat goes.

Rejected: defaulting a subagent's seat to its session name. A subagent's session name is its own process, not the seat that paid for it.

## Cost

Row size grows by about 65 bytes (about 40%), under the 4 KB cap. The hooks read process env and in-memory state only: no file read, no parse, no model call.
