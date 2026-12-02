---
title: "Seats checkpoint at 200k, down from 256k"
type: decision
status: active
date: 2026-11-27
---

# Seats checkpoint at 200k, down from 256k

**Ruling (owner 2026-11-27).** `.pi/auto-checkpoint.json` sets `defaultThreshold` to
200000. The owner approved "200k for pi implementers and seats" in the token-usage
review of 2026-11-27. This record carries the seat half. The subagent half is
`work-orders/WO-subagent-context-cap.md`.

**Why.** Every turn re-reads the whole context, so a seat's tokens are turns × context.
Seat sessions from 2026-11-16 to 2026-11-27 used 1,195M tokens. Replaying their
per-turn context with a 200k threshold gives 985M, 18% less, for 34 more compactions.

**Why not lower.** 150k saves 30% but costs 59 more compactions. Across 117 seat
compactions, the 30 turns after one had a 3.4% tool-error rate against 1.8% in control
windows, and re-read about 5k tokens of material the seat held before. Each compaction
has a cost, so the threshold stays where the saving per compaction is highest.

**Side effect.** Idle compaction (002) fires only above the threshold, so it also
covers sessions idling between 200k and 256k.
