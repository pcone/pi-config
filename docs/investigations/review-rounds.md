---
by: rokusho (worker spike for Mira, 2026-12-22)
gates: WO-review-exhaustion-handoff § Before dispatch, its round unit, budget identities and admission point
---

# What is a review round, and where is it counted? (2026-12-22)

The handoff order ([WO-review-exhaustion-handoff](../../work-orders/WO-review-exhaustion-handoff.md)) counts review rounds per work order and stops at three. Before it is built, three questions need answers:
- which unit is a round;
- which identities key the count;
- where admission refuses a fourth round.

This page settles the unit on past data and proposes the rest. Nothing on it is an owner ruling.

## Governing rulings

The newest ruling wins.

- **004 § Review loop cap**, implement.md:445: stop "after 3 unsuccessful rounds (same or equivalent finding still flagged, or a new critical/high issue)".
- **006** (2026-07-18):
  - re-reviews use `subagent_resume` (006:135-147);
  - the report keeps per-reviewer `rounds` and `rounds_total` (006:116-131).
- **Q-074-b** (owner 2026-11-05; 004:259, 006:170): a plan review spends no round.
- **059** (owner 2026-12-12): exhaustion is a finished state, and the dispatcher replans with a fresh budget.
- **059 note** (owner 2026-12-18): count per work order. A fresh implementer does not restart the count.
- **R145** (tfd, 2026-12-15, as read at handoff:43): a stage is not a fresh order.
- **059 amendments** (owner 2026-12-19 and 12-20), with **model-tiers/010 ruling 8** (2026-12-21): no Claude takeover. On the fallback route, an Opus worker run by a Claude seat reviews.
- **WO-review-round-cap** (owner 2026-12-21): a hard stop in pi, plus a Claude Code hook keyed on the order.
- **Owner 2026-12-21** (`$EHPLfepz9HEBmbiBkM4cwO6UaohEcY86XukERC-rH5I`, to rokusho, on agent-chat WO-2026-125 stage A): "four rounds? shouldn't there have been a replan at 3?" That stage ran three review rounds, and each ended in a rejection:
  - rounds 1 and 2 ran both reviewers;
  - round 3 re-ran only the tests reviewer.
- **Owner 2026-12-22** (handoff:13): schedule the handoff order next. It changes no semantics.

## Expect

The rule below was stated before the comparison run. A unit matches the intent on a history when it refuses the first run after the third rejecting round, the owner's "replan at 3" and 004's "3 unsuccessful rounds".
- If per-kind or per-cycle matches on every history with verdicts, adopt it.
- Otherwise adopt the rejection-bounded round defined below, and record how far each candidate departs.

## Data

- **Source:** pi session files under `~/.pi/agent/sessions`, `*.jsonl*` including rotated `.history*`, on the shared Debian box.
- **Runs:** every `subagent` or `subagent_resume` launch of `review-code(-deep)` or `review-tests(-deep)` that the harness started.
- **Verdicts:** read from the reviewer's own session file.
- **Window:** 2026-11-08 to 2026-12-21.
- **Size:** 1,111 runs on 96 order ids. 324 runs (29%) name no `WO-YYYY-NNN` in their task. 171 runs carry no parseable verdict.
- **Over cap:** 35 orders exceed 3 under some unit.

A second source is the subagent meta files in `/tmp`, kept since the last reboot (oldest 2026-12-12). Of 424 reviewer metas there, 231 have `workOrder: null`. tfd lanes spawn reviewers from the lane seat with no `workOrderPath`. The order records in `work-orders/records/` keep one entry per reviewer session per implementer close (`records.ts:296-358`), so they cannot count resumed runs. They were not used.

## Method

```sh
python3 -B scripts/review_rounds_history.py ~/.pi/agent/sessions > history.tsv
```

The script groups runs by `(repo, WO id)` and orders them by launch time. It counts each history under three units:
- **Per-kind:** a run's round is 1 + the earlier verdict-bearing runs of its kind. The first run whose round would be 4 is refused. This was this spike's first proposal.
- **Cycle:** runs whose spans overlap form one cycle. A run that starts after every run of the cycle has ended opens the next one. The first run of cycle 4 is refused.
- **Rejection-bounded round:** a run opens the next round when a rejection ended after the current round began and before the run started. The first run of round 4 is refused.

## Result

| Unit | Matches the intent | Stops early | Stops late |
|---|---|---|---|
| Per-kind | 14 of 35 | 12 | 9 (by up to 4 runs) |
| Cycle | 6 of 35 | 24 | 5 (by up to 5 runs) |

**Per-kind does not match the intent.**
- It stops early on 8 of the 13 histories that never launched a run after a third rejection. An approval re-run, or a verdict restated for the record seal (WO-2026-614: 6 resumes, 1 rejection), spends a kind's round.
- It stops late on 9 of the 22 histories that did. When kinds alternate, each kind stays under 3: WO-2026-517 ran 4 more runs past its third rejection.

**Cycle is worse.** Sequential re-launches, and runs without a verdict, each open a cycle. It stops early on all 13 histories that never launched a run after a third rejection.

22 of the 35 histories launched a run after a third rejection. Across all 35, the rejection-bounded round would have cut 324 of 587 runs.

**Rounds hold few runs.** Under the rejection-bounded unit, 247 of 328 rounds held one or two runs. Seven held 7 or more. The largest, WO-2026-518's first round, has 14 runs; that order has 12 runs without a verdict.

<details><summary>Per-order comparison (offsets in runs against the rejection-bounded stop)</summary>

| Order | Runs | No verdict | Rounds reached (rejection-bounded) | Per-kind stop | Cycle stop |
|---|---|---|---|---|---|
| WO-2026-094 | 4 | 4 | 1 | match | early 1 |
| WO-2026-092 | 7 | 7 | 1 | match | early 4 |
| tfd:WO-2026-543 | 6 | 2 | 2 | match | early 2 |
| tfd:WO-2026-518 | 22 | 12 | 5 | early 1 | early 14 |
| tfd:WO-2026-424 | 126 | 15 | 49 | match | early 4 |
| tfd:WO-2026-550 | 15 | 4 | 7 | late 1 | early 5 |
| tfd:WO-2026-552 | 10 | 0 | 4 | match | match |
| tfd:WO-2026-555 | 19 | 7 | 8 | late 1 | early 6 |
| tfd:WO-2026-553 | 42 | 6 | 18 | match | match |
| tfd:WO-2026-556 | 35 | 8 | 11 | match | early 2 |
| WO-2026-560 | 4 | 1 | 3 | match | early 1 |
| tfd:WO-2026-517 | 16 | 8 | 5 | late 4 | early 4 |
| agent-chat:WO-2026-114 | 7 | 0 | 3 | early 1 | early 1 |
| pi-config:WO-2026-115 | 10 | 0 | 6 | late 2 | late 2 |
| tfd:WO-2026-548 | 35 | 9 | 10 | match | late 5 |
| tfd:WO-2026-573 | 9 | 0 | 3 | early 4 | early 6 |
| tfd:WO-2026-578 | 8 | 1 | 4 | match | late 1 |
| tfd:WO-2026-576 | 8 | 2 | 4 | late 2 | match |
| tfd:WO-2026-592 | 11 | 4 | 3 | early 3 | early 5 |
| tfd:WO-2026-603 | 11 | 2 | 5 | late 1 | late 1 |
| tfd:WO-2026-601 | 7 | 0 | 2 | early 2 | early 2 |
| tfd:WO-2026-604 | 23 | 2 | 8 | early 6 | early 6 |
| tfd:WO-2026-454 | 7 | 0 | 3 | early 2 | early 2 |
| tfd:WO-2026-606 | 11 | 3 | 4 | early 2 | early 4 |
| tfd:WO-2026-591 | 21 | 9 | 7 | late 1 | early 8 |
| tfd:WO-2026-375 | 6 | 0 | 3 | match | early 2 |
| tfd:WO-2026-607 | 16 | 7 | 4 | late 1 | early 2 |
| tfd:WO-2026-610 | 4 | 0 | 1 | early 1 | early 1 |
| WO-2026-614 | 8 | 0 | 2 | early 2 | early 4 |
| tfd:WO-2026-469 | 4 | 0 | 3 | early 1 | early 1 |
| pi-memory:WO-2026-004 | 24 | 4 | 9 | early 2 | early 6 |
| pi-memory:WO-2026-005 | 15 | 0 | 8 | match | match |
| pi-memory:WO-2026-008 | 11 | 0 | 6 | match | late 1 |
| pi-memory:WO-2026-007 | 16 | 2 | 8 | late 1 | match |
| tfd:WO-2026-622 | 9 | 1 | 5 | match | match |

</details>

## Limits

- **The rejection-bounded unit matches by construction.** It is the intent's wording turned into a rule. The data measures how far the other two depart from it; it does not test it.
- **Delivery is approximated.** A run counts as delivered when the reviewer's last message before its next launch carries a verdict. Reviewers aborted with their parent (#85) can count as delivered here.
- **The verdict pattern is loose.** It accepts the non-canonical `APPROVE` and `APPROVE_WITH_NOTES`, and it does not separate approvals with notes from clean approvals.
- **Repo labels are guessed.** The repo comes from the caller's cwd. Runs resumed without a recorded spawn fold into the first order with that id, and ids collide across repos (`pi-config` and `agent-chat` both have a WO-2026-114). Rows without a repo prefix are unresolved.
- **The source misses two kinds of run.** Opencode lanes and Claude seats leave no pi session file, so their runs are not counted. Runs whose task names no order id (29%) are dropped.

## Proposal for the handoff order (not a ruling)

### Definitions

- **Reviewer run:** one launch of a requirement-kind reviewer, fresh or resumed. Both launches go through `spawnSubagent` (`rg -c 'await spawnSubagent\(' extensions/subagent-async/index.ts` gives 2). Recovery (`recovery.ts:654`) re-attaches a run; it starts none.
- **Delivered verdict:** the run's report reaches its parent through the close funnel (`sleep-guard.ts:384`, or recovery's `deliverResult`), and #85's shared reader parses one valid verdict from it (subagent-tools.md:24; WO-review-report-lines:29,36). These are not delivered:
  - a launch;
  - a crash, a kill or a timeout;
  - an abort when the parent exits;
  - an empty delivery slot;
  - a refused report;
  - a verdict that exists only in the session log.
- **Round:** rejection-bounded. A run belongs to the round that is open when it is admitted. A delivered rejection closes that round, and the next admitted run opens the following one. Admission refuses a run once three rounds have closed on a rejection.
  - A parallel pair is one round.
  - Targeted re-review is a round only after a rejection.
  - Approval at round 3 is `complete`, not exhausted.

### Charge and approval, per case

The budget is charged only by a delivered rejection. Approval is #85's per-kind gate, and the budget never reads it.

| Case | Charges a round | Can approve |
|---|---|---|
| Verdict delivered: rejection | closes the run's round | no |
| Verdict delivered: approval | no | yes, under #85 |
| Approval with unresolved notes | no | not until the notes are resolved (implement.md:411-413); the follow-up re-run stays in the same round |
| Crash before the outcome is written | no | no |
| Live reservation (admitted, no outcome, owner alive) | no | no; same-kind admission waits |
| Stale reservation (owner dead, decision 027 liveness) | no; written `lost` at the next admission | no |
| Duplicate replay of an outcome with the same run id and payload | no-op | no-op |
| Replay with the same run id and a different payload | refused, named as a conflict | no |
| A verdict from an old replan delivered after the replan | charges the old replan only (the run's admit record names it) | no |

A free re-run never closes a round, so rounds with no rejection are not bounded by this budget; WO-2026-518 had 14 runs in one round. See Q4.

### Identities

**Order key = `<repo id>:<WO-YYYY-NNN>`.**
- The repo id is the canonical URL of the remote that holds the repo's mainline (today `origin` in every checkout): the host plus `owner/repo`, with scheme, user and `.git` removed, so the https and scp forms agree. For example, `github.com/pcone/tfd`.
- A remote alias, a directory name (`pi-config-mira`) or a basename does not serve. Two neighbours do not meet this:
  - `bin/heavy_slot.py:_repo_name` takes a basename and falls back to the directory;
  - agent-chat `registry/unrecorded.ts:originUrl` compares raw URLs.
  Each could share one helper.
- Orders are numbered at dispatch (`rules/work-order-numbering.md` §1), so a reviewed order has a number.

**Replan key.** The dispatcher writes it in the replan commit. Its form is Q3. The order blob was rejected as a replan key: implementers edit the order's todo list (WO-work-scheduling.md:63), and the order forbids inferring a replan (handoff:49).

**Binding producer.** Today `PI_SPEND_WORK_ORDER` carries only the order's file stem through `WorkOrderSource` (`spend-attribution.ts:93-109`), and resume reads it back from meta (`index.ts:2068`). Family-route (`WO-order-family-route.md`:51) plans one binding of repo, order, blob and family on that carrier. Its location, model-authority and conflict choices are unanswered owner choices (:35-37). What can land now without them:
- widen the same `WorkOrderSource` carrier from the stem to `{repo id, order id}`;
- have the order's lane or implementer pass `workOrderPath` on every gated reviewer spawn (accepted at `index.ts:1724`, where it opens no record).

Family-route later adds the blob and family to the same binding. Neither order builds a second producer.

### Ledger and admission

**The ledger** is one event chain per order. It holds `admit{run_id, kind, replan, round, parent}`, `outcome{run_id, verdict | cause}` and `replan{n, by}`. `run_id` is the reviewer session id plus its launch ordinal. Where the chain lives is Q1.

**On a remote ref** (Q1 option b), the chain is a commit chain under `refs/review-rounds/<WO id>` on the order's own remote.
- An append is a non-force push whose update carries the old object id. `receive-pack` applies each update in a ref transaction that checks the ref still holds that id, which gives compare-and-swap. `--force-with-lease=<ref>:<oid>` states the expected value explicitly.
- A loser re-fetches, re-reads and retries. An old replan's run, or a concurrent admission that read the chain before a `replan` or a third rejection, fails that check. On retry it sees the newer event and is refused.
- Offline, the fetch or push fails and admission refuses, naming the remote error.
- Cost: about 25 runs a day over this window, each one fetch and one push.
- The pre-push hook (`bin/pre-push`:200) runs on these pushes. Verify it accepts a ref outside `refs/heads` before building.
- WO-wo-number-claim plans the same create-or-advance-a-remote-ref step (owner 2026-12-03, its option a). Share one helper.

**Admission** is one `admitReviewRun(binding, kind, runId)` at the entry of `spawnSubagent`, before the process starts. It covers both launch paths by structure. It:
- skips `plan`;
- refuses with no order key;
- refuses when the binding disagrees with a resumed reviewer's persisted order or replan;
- refuses when the binding's replan is older than the chain's latest;
- refuses when three rounds closed on a rejection;
- refuses when a live same-kind reservation exists;
- otherwise appends `admit`.

The exhaustion text stays `review exhausted: 3 rounds used; replan (059)`.

From `rokusho/review-round-cap` d15fbe8:
- **Kept:** reserving before the launch, and refusing on a failed write.
- **Dropped:** `releaseReviewerSpawn`, whose failed write is logged and ignored. Write a `not-started` outcome instead.
- **Dropped:** the per-parent memory and its per-kind count.

The close path writes `outcome`. A failed `outcome` write leaves the run live until its owner dies, which fails closed.

### Claude Code

The pi stop works alone. Go-route rounds are all pi runs, so the pi count never needs Claude data.

Claude runs only on the fallback route (ruling 8), which is a fresh replan. Until stage 2 lands, the manual gate (subagent-tools.md:26-28) counts those runs.

Stage 2 then calls the same admission through a CLI entry:
- on `PreToolUse` for `Agent`;
- on `PreToolUse` for `SendMessage` to a reviewer agent, which is Claude's resume;
- the outcome comes from the reviewer's final message at `SubagentStop`. The seat's relay to the lane is a second hop that this budget does not count.

### Order against #85 and #92

1. **#92** (Mira's draft) lets stop reports deliver, which the exhaustion report needs.
2. **#85 + report-lines** give the delivered outcome per run. This settles Before dispatch bullets 1 and 3: the delivery boundary and interrupted delivery.
3. **This order** adds the ledger, the identities, admission and `review_exhausted` (bullet 2). It depends on Q1 to Q3.
4. **Round-cap stage 2** comes last.

## Open questions

- **Q1. Where the ledger lives (owner).**
  - (a) A local file under `~/.pi/agent/`, one per machine.
  - (b) Remote refs on the order's remote, as above.
  - (c) chatd.
  - **Recommend (b).** It is the owner's mechanism for number claims, it works from tfd-box, and it fails closed offline.
- **Q2. A gated review with no order key (integrator; owner if it is new surface).** 29% of runs named no order.
  - (a) Refuse admission, so `workOrderPath` is required on gated reviewer spawns.
  - (b) Key on the parent session, which is a fallback.
  - **Recommend (a).**
- **Q3. Replan key form (owner; new order metadata).**
  - (a) A `replan:` integer in the order header, beside family-route's proposed `family:`.
  - (b) A dispatcher-only `replan` ledger event.
  - (c) A new order number per replan.
  - **Recommend (a).** The revised brief and the fresh budget land in one commit. (c) lets a lane that writes orders reset its own budget.
- **Q4. Free re-runs within a round (owner; it shapes the cap).** Rounds with no rejection are unbounded; one history held 14 runs in a round.
  - (a) Leave them to turn caps and the silence kill.
  - (b) Also cap same-kind runs per round.
  - **Recommend (a)** until a measurement shows paperwork loops without rejections.
- **Q5. The round unit (owner; it sets the cap's meaning).**
  - (a) Rejection-bounded.
  - (b) Per-kind.
  - (c) Cycle.
  - **Recommend (a)** on the result above.

## Verdicts

- adopted: the rejection-bounded round as the proposed unit. It is the only unit that stops at the third rejecting round. Per-kind matched 14 of 35 histories and cycle 6 of 35. Revisit: an owner ruling that counts approval or paperwork re-runs as rounds.
- rejected: per-kind rounds (the highest per-kind run count). It stops early on 8 of 13 loops that never ran past a third rejection, and late by up to 4 runs when kinds alternate. Revisit: a reviewer roster with one kind.
- rejected: time-overlap cycles. Crash re-launches and serial re-runs each open a cycle, so it stops early on all 13 loops that never ran past a third rejection. Revisit: none.
- rejected: the order blob as the replan key. Implementers edit the order's working fields, so a blob change is not a replan. Revisit: orders whose working data moves out of the order file.
- inconclusive: whether rounds need a second bound on runs without a rejection (Q4). This data does not separate approvals with notes or restatements from crash re-launches. Revisit: once #85 records outcomes per run.
