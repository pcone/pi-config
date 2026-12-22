---
by: rokusho (worker spike for Mira, 2026-12-22)
gates: WO-review-exhaustion-handoff § Before dispatch, its round unit, budget identities and admission point
---

# What is a review round, and where is it counted? (2026-12-22)

The handoff order ([WO-review-exhaustion-handoff](../../work-orders/WO-review-exhaustion-handoff.md)) counts review rounds per work order and stops at three. Before it is built, three questions need answers:
- which unit is a round;
- which identities key the count;
- where admission refuses a fourth round.

This page tests candidate units against past runs and proposes the rest. Nothing on it is an owner ruling.

## Ruled (owner 2026-12-22)

- **Q5 is answered by [TL8](../reviews/tooling.md#tl8--review-cap-round-rule).** A rejection spends a round, and an approval with notes does not. This supersedes § Replan's qualifying-round proposal (d). Below, the case table's "approve with an open HIGH" row stays under the existing rules: no landing with a blocking finding.
- **Q1 is answered by [TL9](../reviews/tooling.md#tl9--review-cap-record-and-findings-location):** records go on remote refs, and findings stay machine-local.
- **Q3 is answered by [TL10](../reviews/tooling.md#tl10--review-cap-replan-activation):** one ledger event activates the replan.
- **When a rejection spends, [TL11](../reviews/tooling.md#tl11--when-a-rejection-spends-a-round):** once committed and recoverable. Failed delivery does not refund it.

## Status: returned at round 3 (Mira, 2026-12-22)

Mira reviewed three rounds of this page and returned it at round 3 (`$t9c-qLt-EbI8rgkLBQArHs8b53Y1ApTbm_wT-gVY24g`). It gets no fourth worker round: the next step is a replan. What stands:
- **Kept:** the three replay pins (`scripts/test_review_rounds_history.py`) and the remote-ref probe under § Ledger.
- **Q2 is settled by the integrator:** inherit the checked identity, and declare it only for a direct-seat launch. No duplicate path and no session key. Changing whether an orderless reviewer is admitted still needs owner authority, and ad-hoc review is preserved until that boundary is settled.
- **Q6 blocks neither #92 (WO-2026-117) nor the pi enforcement.** #85 is the next evidence boundary.

What is open:
- **Committed vs delivered.** § Admission and the failure model charges a rejection once its ledger write commits, even if no recipient sees it. § Definitions counts a *delivered* rejection. These disagree. #85 cannot give approval credit for a verdict that is committed but undelivered, so the budget charge and the approval credit are carried separately. The replan puts two traces side by side, and shows whether each should exhaust, before the owner is asked to choose the round rule (Q5):
  1. The parent dies after the rejection commits and before delivery.
  2. Three re-reviews of the same finding end with unresolved notes and no rejection.
- **Replay defect, not fixed:** `ledger_reduce(history_events([{'t':T,'end':T,'verdict':'reject'}]))` raises `KeyError(0)`, because an outcome with the same timestamp sorts before its own admit.
- The one matching historical count (WO-2026-553) is weak evidence, as § Verdicts says.

## Governing rulings

The newest ruling wins.

- **004 § Review loop cap**, implement.md:445: stop "after 3 unsuccessful rounds".
- **006** (2026-07-18): re-reviews use `subagent_resume` (006:135-147), and the report has per-reviewer `rounds` (006:116-131).
- **018** (2026-08-10): the review gate keys on whoever spawned the reviewers. Orchestrator-owned rework is rejected.
- **Q-074-b** (owner 2026-11-05): plan reviews spend no round.
- **059** (owner 2026-12-12): exhaustion is a finished state, and the dispatcher replans with a fresh budget.
- **059 note** (owner 2026-12-18): count per work order, across implementers.
- **R145** (tfd, 2026-12-15, at handoff:43): a stage is not a fresh order.
- **model-tiers/010 ruling 8** (2026-12-21): on the fallback route, an Opus worker run by a Claude seat reviews.
- **WO-review-round-cap** (owner 2026-12-21): a hard stop in pi, then a Claude Code hook.
- **Owner 2026-12-21** (`$EHPLfepz9HEBmbiBkM4cwO6UaohEcY86XukERC-rH5I`, on agent-chat WO-2026-125 stage A): "four rounds? shouldn't there have been a replan at 3?"

## Expect

**Hypothesis H.** The owner's "round" is the rejection-bounded round that the proposed ledger's reducer computes (`ledger_reduce` in the script):
- a run takes the round open when it is admitted;
- a delivered rejection closes the round of the run that delivered it;
- the next admission after a close opens the following round.

**Test**, stated before this run. Several orders have a round count cited in a ruling or record. On those orders, H predicts that the ledger reducer reproduces the cited count and per-kind and tip rounds do not.
- If it reproduces every count that the data can check, recommend it.
- If it reproduces some, keep it as the recommendation and report the misses.
- If it reproduces none, take the unit question to the owner with no recommendation.

The cited counts:
- WO-2026-553, "code-review round 18" (059);
- WO-2026-591, "round 12" (handoff:15);
- WO-2026-613, "round 8" (handoff:13);
- WO-2026-424, "approved over 25 rounds" (059);
- WO-2026-125 stage A, three rejected rounds, then a fourth (owner, above).

**Candidates.** Each counts a reviewer run (a harness launch of `review-code(-deep)` or `review-tests(-deep)`, fresh or resumed). The refusal point is the first run whose round would be 4.
- **Per-kind:** 1 + the earlier verdict-bearing runs of the same kind.
- **Tip:** the ordinal of the first distinct commit the run's task names.
- **Ledger:** H.

Overlap clusters of runs are not evidence of rework cycles, so they are not a candidate.

## Data

- **Source:** pi session files under `~/.pi/agent/sessions`, live and rotated `.historyN` files, on the shared Debian box.
- **Window:** runs launched 2026-11-08 to 2026-12-21, read at 2026-12-21T23:55Z.
- **Size:**
  - 1,110 runs on 107 `(repo, order)` keys;
  - 324 runs (29%) name no `WO-YYYY-NNN`;
  - 182 have no labelled verdict;
  - 309 name no commit;
  - 334 were launched by a seat session rather than a subagent.
- **Verdict:** the last labelled verdict ("Verdict:", "Round-2 verdict:", a Verdict heading) in the reviewer's final message before its next launch. A verdict token in prose does not count.
- **Replan boundaries** come from the order records:
  - tfd `origin/hamster` at `b12e1e3da`;
  - agent-chat `origin/main` at `eeccac6`;
  - pi-config and pi-memory have no records.

  A dispatch whose `wo_blob` differs from the previous one starts a segment. 60 of the 107 orders have a record, and 13 of those show a blob change. Whether a blob change is a replan or an edit, the record does not say. For the 47 orders without a record, the boundaries are unknown (`#?`).

## Method

```sh
python3 -B scripts/review_rounds_history.py \
  --records tfd=$HOME/Developer/tfd-charlie@b12e1e3da \
  --records agent-chat=$HOME/Developer/agent-chat@eeccac6 [--split]
python3 -m pytest -q scripts/test_review_rounds_history.py
```

Without `--split`, each order is one history. With `--split`, the script cuts histories at blob changes. The history replay calls `ledger_reduce`, the same function the ledger proposal below specifies.

The test rows pin three defects in the first version, `1031333`. Each was red there, and each goes red alone when its fix is mutated back:

| Row | Red at `1031333` | Mutation that turns it red |
|---|---|---|
| Same id in two repos stays two histories | a 4-run `tfd:WO-2026-099` row | key without the repo |
| Concurrent rejections close one round | `assert 3 == 2` | close the open round instead of the run's own |
| Only the final verdict line counts | `assert 'reject' == 'approve'` | take any verdict token in the window |

## Result

**H against the cited counts.**

| Order | Cited | Ledger | Per-kind | Tip | Check |
|---|---|---|---|---|---|
| WO-2026-553 | 18 | **18** | 19 | 19 | ledger only |
| WO-2026-591 | 12 | 7 | 7 | 6 | none (9 of its 21 runs have no verdict; no record at the pinned ref) |
| WO-2026-125 A | 3, then a 4th | 3 | 3 for tests | 3 | all agree (a Claude seat ran it; not in pi data) |
| WO-2026-613 | 8 | — | — | — | unknown: 1 run in pi data |
| WO-2026-424 | 25 over one stage | 47 whole | 56 | 53 | unknown: no stage boundary in the data |

H reproduces one of two checkable counts. Neither other unit reproduces either.

**Stop points against the ledger reducer**, over histories past 3 on some unit:

| | Same | Earlier | Later |
|---|---|---|---|
| Per-kind, whole orders (29) | 16 | 9 | 4 |
| Per-kind, split at blob changes (35) | 17 | 14 | 4 |
| Tip, whole orders (29) | 11 | 10 | 8 |
| Tip, split at blob changes (35) | 12 | 13 | 10 |

Per-kind stops earlier when approval or restatement re-runs spend a kind's count. It stops later when kinds alternate. Tip coverage is partial: 309 runs name no commit.

**Re-runs no rejection paid for** (Q4). Under the ledger reducer, 145 groups ran the same kind two or more times within one round:

| Group length | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|
| Groups | 106 | 26 | 7 | 2 | 2 | 2 |

The 209 extra runs re-ran a run that had:
- no verdict, 108;
- an approval, 99;
- a rejection still in flight, 2.

<details><summary>Per-order counts, whole orders past 3 on some unit</summary>

| Order | Runs | No verdict | Rejections | Per-kind | Tip | No tip | Ledger |
|---|---|---|---|---|---|---|---|
| pi-config:WO-2026-092 | 7 | 7 | 0 | 0 | 4 | 0 | 1 |
| tfd:WO-2026-518 | 22 | 12 | 4 | 6 | 13 | 1 | 5 |
| tfd:WO-2026-424 | 126 | 17 | 62 | 56 | 53 | 34 | 47 |
| tfd:WO-2026-550 | 15 | 4 | 9 | 6 | 9 | 0 | 5 |
| tfd:WO-2026-552 | 10 | 0 | 7 | 5 | 5 | 0 | 4 |
| tfd:WO-2026-555 | 19 | 8 | 8 | 6 | 9 | 2 | 8 |
| tfd:WO-2026-556 | 31 | 8 | 13 | 12 | 12 | 4 | 9 |
| tfd:WO-2026-553 | 42 | 7 | 23 | 19 | 19 | 8 | 18 |
| tfd:WO-2026-517 | 16 | 8 | 6 | 4 | 6 | 3 | 4 |
| tfd:WO-2026-548 | 35 | 10 | 14 | 16 | 17 | 5 | 12 |
| tfd:WO-2026-576 | 8 | 2 | 5 | 3 | 5 | 1 | 4 |
| tfd:WO-2026-578 | 8 | 1 | 4 | 4 | 4 | 0 | 4 |
| tfd:WO-2026-580 | 6 | 4 | 2 | 1 | 4 | 0 | 2 |
| tfd:WO-2026-592 | 10 | 3 | 3 | 5 | 3 | 4 | 3 |
| tfd:WO-2026-601 | 7 | 0 | 2 | 5 | 3 | 1 | 2 |
| tfd:WO-2026-603 | 11 | 2 | 5 | 5 | 6 | 0 | 4 |
| tfd:WO-2026-604 | 19 | 2 | 8 | 9 | 2 | 13 | 7 |
| tfd:WO-2026-454 | 7 | 0 | 2 | 5 | 3 | 1 | 3 |
| tfd:WO-2026-606 | 11 | 4 | 4 | 4 | 5 | 1 | 4 |
| tfd:WO-2026-469 | 4 | 0 | 2 | 4 | 0 | 4 | 3 |
| tfd:WO-2026-610 | 4 | 0 | 0 | 4 | 0 | 4 | 1 |
| tfd:WO-2026-607 | 16 | 7 | 4 | 5 | 5 | 7 | 4 |
| tfd:WO-2026-591 | 21 | 9 | 12 | 7 | 6 | 8 | 7 |
| tfd:WO-2026-614 | 8 | 0 | 1 | 4 | 3 | 3 | 2 |
| pi-memory:WO-2026-004 | 24 | 4 | 13 | 10 | 3 | 18 | 9 |
| pi-memory:WO-2026-005 | 14 | 0 | 11 | 7 | 1 | 12 | 7 |
| tfd:WO-2026-622 | 9 | 1 | 7 | 5 | 3 | 4 | 5 |
| ?:WO-2026-007 | 9 | 0 | 6 | 5 | 0 | 9 | 5 |
| pi-memory:WO-2026-008 | 11 | 0 | 7 | 6 | 0 | 11 | 6 |

</details>

## Limits

- **Two cited counts checked.** Only two are checkable, and one matches. That is a weak test.
- **Cited counts are lane labels.** handoff:44 shows record labels disagree with entry counts.
- **Delivery is approximated** by the reviewer's last message before its next launch. A reviewer aborted with its parent (#85) can count as delivered.
- **The verdict reader is heuristic.** Final messages that carry a verdict token but no label (12 or fewer in an audit) count as having no verdict.
- **Missing sources.** Opencode lanes and Claude seats leave no pi session file.
- **Repo unknown.** `?:` keys are seats whose cwd names no repo; they are not merged into any repo's history.
- **Replan boundaries** are blob changes where a record exists, and unknown elsewhere.

## Proposal for the handoff order (not a ruling)

### Definitions

- **Reviewer run:** one launch of a requirement-kind reviewer, fresh or resumed. Both launch paths go through `spawnSubagent` (2 call sites in `index.ts`).
- **Delivered verdict:** the run's report reaches its parent through the close funnel, and #85's reader parses one labelled verdict from it.
- **Round:** H, if the owner adopts it (Q5).

### Order identity: inheritance against repeating `workOrderPath`

- **Inheritance.** The dispatch declares the order once, with `workOrderPath`. Decision 058's tree check verifies it, and the implementer's reviewers inherit it through `WorkOrderSource` "inherit" (`spend-attribution.ts:93-109`). This matches 018 and 004: reviewers belong to the implementer that spawned them.
  - A seat that spawns reviewers itself has nothing to inherit. That was 334 of 1,110 runs, 206 of them in tfd lanes. Such a spawn declares `workOrderPath`, and the same tree check verifies it.
  - A declared order that disagrees with an inherited one is refused.
- **Repeating `workOrderPath` on every gated reviewer spawn.** Each call becomes a producer that the implementer can get wrong. It would be checked against the inherited value anyway.

**Recommend inheritance**, with an explicit declaration only where nothing is inherited. A spawn with neither is refused. There is no session-key fallback.

The cap's binding:
- widen `WorkOrderSource` from the file stem to `{repo id, order id}`;
- add the direct-seat declaration.

It does not depend on `WO-order-family-route`, which is superseded: work orders name no route or lane (owner 2026-12-22, `WO-dynamic-lanes` § Replan).

**Repo id:** host plus `owner/repo` from the mainline remote's URL, normalized across https and scp forms (`github.com/pcone/pi-config`). It is not the remote alias. `bin/heavy_slot.py:_repo_name` (a basename with a directory fallback) and agent-chat `registry/unrecorded.ts:originUrl` (a raw URL) are neighbours that could share the helper.

### Ledger

One event chain per order: `admit{run_id, kind, replan, round, parent}`, `outcome{run_id, verdict | cause}` and `replan{n}`. `run_id` is the reviewer session id plus its launch ordinal. The round in `admit` and the closing in `outcome` follow `ledger_reduce`; the replay and the ledger share it.

**Q1 probe on remote refs.** On 2026-12-22, on `pcone/pi-config`, through the installed `bin/pre-push`:
- **Create:** a non-force push of a commit to `refs/review-rounds-probe/7c6216025fe7` was admitted by the hook. It printed only its non-blocking owner-answer advisory, and the push took 1.9 s.
- **Race:** two non-force pushes from the same old value ran in parallel. One won (`53e1571..1b1ad4b`). The other was rejected by the server: `cannot lock ref '…': is at 1b1ad4b… but expected 53e1571…`. That is compare-and-swap in `receive-pack`'s ref transaction.
- **Stale lease:** `--force-with-lease=<ref>:<old>` was rejected client-side as `stale info`.
- **Offline:** an unreachable remote fails with rc 128 (`Failed to connect`). Admission refuses with that text.
- **Cleanup:** the ref was deleted (`- [deleted]`). `git ls-remote origin 'refs/review-rounds-probe/*'` returns 0 lines.

An old replan's admission, or a concurrent one, loses that check. On retry it reads the newer `replan`, or the third close, and is refused.

### Admission and the failure model

**Admission** is `admitReviewRun` at the entry of `spawnSubagent`, before the process starts. It refuses:
- a run with no order key;
- a binding that disagrees with a resumed reviewer's persisted order or replan;
- a replan older than the chain's latest;
- a fourth round;
- a live same-kind reservation.

It appends `admit` before the launch. A failed write refuses the launch; this is kept from d15fbe8. `releaseReviewerSpawn` is dropped.

**Write the outcome before delivery.** The close path appends `outcome` beside `closeWorkRecord`, before `deliverCloseResult` (`spawn.ts:825-858`). Recovery's direct `deliverResult` (`recovery.ts:654`) goes through the same step.

| Window | What durably holds the rejection | Charged |
|---|---|---|
| Reviewer wrote its final message, close not yet handled | only its session file | no; not delivered |
| `outcome` write failed | nothing in the ledger. The parent is told "verdict not recorded: <error>" and gets no verdict | no; not delivered, so nothing vanishes. A stale reservation later becomes `lost` |
| `outcome` written, parent dies before delivery | the ledger | yes, at most one undelivered rejection. `subagent_review_status` shows it to the next implementer |
| `outcome` written, delivery dropped (empty slot) | the ledger | yes, as above |
| Delivered | the ledger, from the moment of the write | yes |

A rejection therefore cannot be delivered without being recorded. The ledger write is the point where it becomes durable.

### Claude Code stage 2

The pi stop works alone. Go-route rounds are all pi runs.

The fallback route's reviews run in a Claude seat at a lane's request (ruling 8). Until stage 2 lands, the manual gate (subagent-tools.md:26-28) counts them. Traced:
1. The lane asks the seat by chat.
2. The seat calls `Agent`. `SendMessage` to a reviewer agent is the resume.
3. A `PreToolUse` hook on both tools calls the same admission CLI. A refusal is a deny whose reason goes to the seat's model. The seat starts every review on this route, so the session that would start the next review receives the refusal. The lane learns of it only through the seat's chat reply, which is the relay.
4. The outcome is written from `SubagentStop`. Unverified: that it runs before the seat sees the result.

## Replan: when does a verdict count, and which verdicts open a round? (rokusho, 2026-12-22)

This section replaces the round-3 proposal's two inconsistent definitions. It is a proposal for the owner's choices (Q5, Q1, Q3), not a ruling. Mira reviewed its first draft (`$Ft43V-MnAPslch7M6iy2A74LI2XAoocnQPckL7dZW18`), and this version takes her changes.

### Recovery is not approval

- **Charge.** A rejection charges the round once its outcome is committed to the ledger. A rejection that crashes before the commit charges nothing.
- **Recovery.** A committed outcome can be replayed to the responsible parent: the implementer, or its replacement on the same order and replan. Replaying it does not count as delivering it.
- **Approval.** Approval still requires #85's delivered-verdict contract, unchanged. A committed verdict that no parent received gives no approval credit.
- **Replacing #85's contract** with "committed is enough" would be a separate owner option. This proposal does not take it.

So a round can be charged by a committed rejection and still be credited only by a delivered approval. The two are carried separately, as Mira's round-3 review required.

### When a round closes and the next opens

- **A round qualifies** when both required verdicts (code and tests) qualify, and every note in them is resolved, or accepted under the rules that already allow it (decision 004; `agents/implement.md`'s completion with qualifying notes).
- **A new round opens** when the dispatcher sends work back after a round that did not qualify.
- **A re-run after a run with no committed outcome** (an abort, a crash, a kill) stays in the same round and costs nothing. That covers the #85 abort class, 108 of the 209 extra re-runs.
- **Exhausted:** the third round closes without qualifying.

**Round 3, case by case:**

| Round 3's verdicts | Notes | Result |
|---|---|---|
| Code approves, tests rejects | any | Not qualifying. Exhausted: replan. |
| Both approve | Low notes, accepted under the existing rules | Qualifies. Complete. |
| Both approve | One open HIGH, neither resolved nor validly accepted | Not qualifying. Exhausted: replan. |
| Both approve, clean | none | Qualifies. Complete. |
| Tests rejected in round 2; round 3 re-runs only tests (a targeted 006 re-review), which approves; code's round-2 approval stands | none open | Qualifies. Complete. Two required verdicts do not mean two fresh launches each round: a verdict from an earlier round still counts until the code it reviewed changes. |

Decision 059 does not turn open findings into debt, so an open HIGH cannot land by being recorded.

### The two traces

| | Trace 1: the parent dies after a rejection commits | Trace 2: three re-reviews of one finding, each approving with an open note that is neither resolved nor accepted |
|---|---|---|
| Charge | The round is charged at commit. | Each round fails to qualify, and the third exhausts. |
| What the replacement gets | The committed rejection, replayed to it as recovery input. | Not applicable. |
| Approval credit | None until a later verdict is delivered under #85. | None: no round qualifies. |

**Trace 2 is not the owner's 2026-12-21 case.** His correction ("four rounds? shouldn't there have been a replan at 3?") was about WO-2026-125 stage A, whose rounds were rejections. That correction supports exhausting at three rejecting rounds. It does not decide whether approving rounds with open notes count. The trace above is new, and the owner question asks it on its own.

**Not measured:** how this rule would have counted past orders. 99 re-runs followed an approval, with no record of whether its notes were open. This page cites no number for the rule.

### What leaves the machine (input to Q1)

| Payload | Contents | Readers | Retention |
|---|---|---|---|
| Admission metadata | order key, replan, run id, kind, round, outcome verdict or cause, timestamps | admission, on every machine that reviews the order | the order's life, plus a replan's history |
| Recovery metadata | which run's outcome a replacement must act on, and where its findings live | the responsible parent or its replacement | until the order lands or is replanned |
| Findings | the reviewer's final text: findings, code excerpts, paths | the responsible parent, for recovery; never admission | as long as the copy exists |

- **Admission needs only the admission metadata.** Remote refs can carry it, as the CAS probe shows.
- **The probe proves transport, not authority to publish findings.** Findings may quote private code and paths. Pushing them to a shared remote is a publication choice, and it belongs to the owner.
- **Local findings are unavailable to a replacement on another machine.** The recovery metadata can still say that a rejection exists and where it lives, but the replacement cannot read it.
- **Expiring a ref does not delete the findings.** Git history and every fetched copy keep them. Findings pushed once are, in practice, kept for good.

### The replan key (input to Q3, drafted separately)

**A header field alone is not atomic.** Under decision 058, a stale checkout can pass its own tree check. The ledger can accept that checkout's admission after the header commit and before the first admission under the new `n`. So a header field cannot enforce the replan boundary by itself. The options:
- **Activate only at a shared ledger event.** The dispatcher writes `replan{n, brief: <blob>}` with one CAS write. Every later admission must cite that `n` and blob, and anything else is refused. The order's header may state `replan: n` for readers, but enforcement reads the ledger.
- **An actual atomic activation**, if one exists: one CAS operation that covers both the header commit and the ledger. A ref transaction updating the order's branch and the ledger ref together would be one. It is not probed yet.

## Open questions

- **Q1. Where findings live (owner).** Admission metadata goes on remote refs on the order's remote. The probe shows creation through pre-push, compare-and-swap, and the offline failure. Local files and chatd were rejected for admission, because neither is shared and atomic. The open choice is the findings (§ Replan, What leaves the machine).
  - (a) Machine-local. A replacement on another machine learns only that a rejection exists.
  - (b) Pushed with the metadata. This publishes text that may quote private code, and in practice keeps it for good.
  - **Recommend (a):** admission never reads findings, and publishing them is a choice that cannot be undone.
- **Q2. Order identity (integrator): settled, see § Status.**
  - (a) Inheritance, with direct-seat declaration.
  - (b) `workOrderPath` on every gated reviewer.
  - **Recommend (a).**
- **Q3. What activates a replan's budget (owner; new order metadata).** A header field alone is not atomic (§ Replan, The replan key).
  - (a) A dispatcher ledger event `replan{n, brief}`, as one CAS write. The header may restate `n`.
  - (b) One atomic step that updates the order's branch and the ledger ref together. It is not probed.
  - (c) A new order number.
  - **No recommendation until (b) is probed.** The blob alone is rejected as the key: 13 recorded orders change blob, and the record cannot say which changes were replans.
- **Q4. Re-runs without a rejection (owner).** 145 groups, at most 7 runs long. 108 of the extra runs followed a run with no verdict, and 99 followed an approval.
  - (a) No second bound.
  - (b) Cap same-kind runs per round.
  - **Recommend (a)** until #85 records outcomes. The no-verdict re-runs are mostly the #85 abort class.
- **Q5. The round unit (owner).**
  - (d) Qualifying rounds, § Replan. **Recommend (d)** over (a).
  - (a) Ledger, H.
  - (b) Per-kind.
  - (c) Tip.
  - The round-3 recommendation was (a), with weak support: it reproduces one of two checkable cited counts. § Replan supersedes it with (d), qualifying rounds.
- **Q6. Claude ordering (integrator).** Does `SubagentStop` run before the seat sees the result? It needs a probe before stage 2 is built.

## Verdicts

- inconclusive: H, the rejection-bounded round from `ledger_reduce`. It reproduced WO-2026-553's cited 18 and missed WO-2026-591's 12; two other cited counts are not in the data. Revisit: once opencode and Claude runs are recorded, recheck WO-2026-591 and WO-2026-613.
- rejected: per-kind rounds. They reproduce neither checkable count (553: 19), and they stop earlier than the ledger on 9 of 29 orders and later on 4. Revisit: a one-kind reviewer roster.
- rejected: tip rounds as the budget unit. They reproduce neither count, and 309 runs name no commit. Revisit: if review tasks must name their tip.
- rejected: overlap clusters as rework cycles. Runs that overlap in time need not belong to one fix cycle. Revisit: none.
- rejected: the order blob as the replan key. The 13 blob changes are not marked as replans. Revisit: orders whose working data leaves the order file.
- inconclusive: a second bound on re-runs within a round (Q4). Revisit: once #85 records outcomes per run.
