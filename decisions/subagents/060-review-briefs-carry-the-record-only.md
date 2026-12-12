---
title: "A review brief carries the spec and its recorded changes, never anyone's account of the work"
type: decision
status: accepted
date: 2026-12-12
---

# A review brief carries the spec and its recorded changes, never anyone's account of the work

**Ruling (owner, 2026-12-12, DM thread to vps-setup `$uKs85UoFoaVpU3D19tGlDPFiew1Jhje77o5d28KojmM`):**
- "Yeah I think bare briefs are definitely the correct approach. Do plan changes still get mentioned in the bare review brief too?" (`$MCO-1xHRknbD8V47gS6vi9XZ0yK2Lwhg3_oHElhRjCs`).
- To vps-setup's answer (the in/out line below): "Yeah I agree. Ultimately it's still the implementer dispatching the review though - can we mechanically guarantee the review brief is as needed?" (`$ogPDr3vcW9cXeuchnC5JeCdcPsxfJceqXyLdjxqhhN0`).

**What.** A code or test review brief holds:
- **In:** the work order as it stands at the landing tip, with its amendments and appended answers; every owner ruling dated after dispatch that bears on it, by pointer; and the landing's whole diff from its base.
- **Out:** the implementer's completion report, the orchestrator's summary, and any claim about the work ("behaviour-preserving", "this departure was approved", "judge what landed, not what is absent"). An approved departure is an owner ruling, so it enters under **In**.

**Why.** On six tfd landings whose in-loop review missed a HIGH or MEDIUM defect, the same review-code checklist on a brief holding only the order and the whole diff caught more of them:

| reviewer | in-loop brief | bare brief |
|---|---|---|
| DeepSeek V4.1 Flash | 0 of 6 | 1, and 1 partial |
| Hy4 Flash | — | 2 of 6 |

The trial reviewers ran no builds or probes, which weakens them, so the gain came from the brief. Data: `~/Developer/notes/reviewer-trial/scoresheet.md`. The misses write-up (tfd `docs/investigations/first-review-misses-2026-12.md`) traces the in-loop misses to reviewers checking the implementer's claims instead of the code.

**Mechanism (owner, 2026-12-12, "Agree", `$7C76F8wyfaSHdoQaFK34nNAVzFSHmuBoe_9Pzv7e-5o`, to vps-setup's proposal and its recommended option).**
1. The subagent tool refuses free-text task text for an agent with a `reviewer_kind`. The dispatcher names the work order. The harness knows the base and tip from the implementer's worktree.
2. The harness renders the brief from one template: the order at the tip, the owner rulings dated after dispatch that name the order, the whole-diff command, and the role checklist pointer.
3. The reviewer's checklist forbids reading the implementer's records.
4. Each round is a fresh blind review of the whole diff and carries no earlier round's findings. The loop controller compares rounds ([006](006-review-loop-control.md)).

Carrier: [WO-review-brief-from-record](../../work-orders/WO-review-brief-from-record.md).
