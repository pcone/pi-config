# Work scheduling: file format proposal

**Status: draft, not a dispatch contract.** [The approved plan](../../work-orders/WO-work-scheduling.md) sets the rules. The file examples below are proposals from Mira and rokusho, not owner rulings. They are not runnable: the proposed item reader is not implemented.

## Which file answers which question?

A **feature** is an outcome, including maintenance and operations. An **item** (the plan's “step”) is the work for one order. A **stage** is a separately landable part of that order. A stage can satisfy a dependency before the whole item closes.

The repo and filename supply identity. `agent-chat:dm-split-conflict` denotes `plan/items/dm-split-conflict.md` in agent-chat. A reference to `agent-chat:dm-split-conflict/2` denotes stage 2 of that item, not a second file. Never rename a landed id: a rename cannot rewrite its landing trailer. Before landing, a replan that renames an id must update its references in the same validated graph. No aliases.

### Feature: `plan/features/chat-continuity.md`

```markdown
---
title: Keep peer conversations intact
priority: high
---
```

The owner sets priority once, on the feature. Ordered labels allow ties. The example label is illustrative, not a priority assignment. The feature does not list its items, state or progress.

### Item: `plan/items/dm-split-conflict.md`

```markdown
---
title: Report conflicting DM rooms without choosing one
purpose: {bug: 'agent-chat#44'}
features: [agent-chat:chat-continuity, agent-chat:delivery]
needs:
  - {item: 'agent-chat:direct-index'}
  - {item: 'agent-chat:wait-scan-release'}
  - {item: 'agent-chat:wait-settlement'}
  - {question: 'pi-config:docs/reviews/tooling.md#TL4'}
---
[Reply waits](../../docs/design/chat.md#reply-waits-01533)
```

[TL4](../reviews/tooling.md#tl4--what-answers-a-waiting-question-across-dm-rooms) (owner 2026-12-19) rules out searching both rooms. Keep the reference on the item. The reader resolves the answer from the registry, so it no longer blocks work. The example uses the [backlog draft](work-backlog-draft.md#chat-delivery-and-routing), not a dispatch decision.

The header requires all four fields. For a staged item, add [the landing ids](#stage-declarations-and-waits-proposal). The body points to the section explaining the work.

- `purpose` is `feature`, `ops`, `{bug: <record>}` or `{refactor: <target>}`. Links in prose do not classify work. The [reference cases](#what-does-a-purpose-identify) test the distinction.
- `features` is a nonempty list of distinct feature references for **every** purpose. Shared work has one file and one completion. Inheriting urgency from downstream work adds no membership.
- `needs` lists direct prerequisites only. Write `[]` for none. Missing is an error. Use a typed reference for each, for example `{item: 'agent-chat:dm-split-conflict/2'}` or `{question: 'pi-config:Q27'}`. These illustrate syntax, not dependencies of the example item.
- Before the question migration, backlog drafts qualify question ids by file, e.g. `{question: 'pi-config:docs/reviews/tooling.md#TL2'}`. The migration replaces those references once. The permanent reader resolves `pi-config:Q27` to `questions/Q27.md` in pi-config, not through an old-id lookup.

## What does a purpose identify?

The purpose classifies **one item**, not everything its order touches. Split independently landable outcomes. Keep a bug fix that needs a preparatory refactor under `bug`. Conversely, when a planned feature removes a bug, tfd records the bug against the feature instead of scheduling a second fix (owner 2026-12-17, tfd `docs/seats/tfd.md` § Bug schedule).

**A wait on other work is that work's own item** (owner 2026-12-26, `$I8lXmlYG2IIPOQR0u96P0p1kDOlx-UYheWUjDXLXnMc`: "those things all sound like they should be bugs/work items on their own, registered as a dependency of the item they block"). Record a blocking bug or refactor as its own item in the blocked item's `needs`, never as prose. The first feature's three such items use `<repo>#<n>` for a bug and the register row's anchor for a refactor (agent-chat `work-orders/WO-2026-132-work-map-publish.md` question 1). The rest of the reference grammar stays open (§ Decisions still needed).

**Cases for the file contract, not a proposed encoding.** Pins: pi-config `1ffc978`, agent-chat `d8c1705`, tfd `1e2d6cf57`.

| Distinguish | Check |
|---|---|
| Issue from intake | The [tools queue](../bug-triage-queue.md) has two #50s: pi-config's push check and agent-chat's reply waits. Qualify the issue by repo. In tfd `docs/bug-triage-queue.md`, intake label F54 names both #741 and #670. |
| Issue from item | Agent-chat #50 spans [admission and settlement](work-backlog-draft.md#chat-delivery-and-routing). Count the landed admission once, not as a second bug or as closure of #50. |
| Cause from symptom | In tfd `docs/roadmap.md`, `WO-extern-by-binder` groups #769–771. Check #618 in the investigation, not as a confirmed fourth symptom. Each symptom needs its own passing repro. |
| Purpose from provenance | [Pi-config WO-116](../../work-orders/WO-2026-116-facts-import.md) names agent-chat #45 as its parent but fixes pi-config #91. Agent-chat WO-122 fixed #45 and #55 together and reopened the import extraction area. That is one landing. |
| Area from path | In tfd `docs/investigations/register.json`, FunctionCall construction and DeferredNode child source both cover `types/expression.rs`. Use `python3 scripts/register.py state` for derived state. Rows 27 and 29 are display positions at this pin. |
| Target from closure | In the [pi-config register](../investigations/structure-trend.md#refactor-needed-register), quota overflow is cleanup without a strike. A target need not be closed. [SL9](../reviews/spend-and-lanes.md#sl9) permits one checkpoint import, not general clearance. |

**Scheduling inputs.** An issue number doesn't supply its age. The tools queue has columns for status and a test pin, not filing date and severity. The `blocks:<session>` label assigns responsibility. In tfd, `scripts/bug_ledger.py` reads number, title and labels from the tracker. A pinned repo alone doesn't freeze a tracker response. Don't substitute an item's creation, first mention or landing date for filing.

Under tfd `docs/reviews/process-controls.md` R137, wrong values and crashes need a carrier order by day 14 from filing. The limits for medium and low severity are 30 and 60 days. Age and closed areas take precedence over capacity shares. Age doesn't waive a closure: check the proposed work against the repo's admission rules (tfd `docs/investigations/structure-trend.md` § Refactor-needed register).

The bug and proactive refactor shares respond to their own trends. A refactor required by a feature takes that feature's priority instead. The tfd target of 50 open bugs isn't a switch to bug-first scheduling. Keep backlog counts separate from the fraction of items a lane takes.

## Which stages can a plan name? (proposal with Jerry)

A plan section called a stage that becomes its own order is an ordinary item. In tfd `docs/plans/suspension-as-return.md`, item 3 needs 1 and 2, and 12 needs 6 and 8. These edges exist before the orders do.

Reserve `/stage` for one separately sealed landing within an order. Declare its opaque id on the planned item, with the direct needs specific to that landing. At dispatch the order assigns each order item to a landing and covers every declared id (tfd R145). Reject an unknown stage rather than waiting on the whole order.

A heading is not a landing id. In tfd WO-424, stage 5 spans the swap (`7f62a11d2`), step (c) (`ece4924e1`) and step (d) (`6168506a2`), with work left at `8ed596f08`. Give them distinct ids such as `5-swap`, `5-c` and `5-d`. Do not infer the last landing from the largest id or file order: Q28 put 5 before 4 (2026-12-04, under R115). WO-607 used `PR`; its successors 617–620 are separate orders.

A wait can gate a particular landing. At tfd `5e186b07f`, W594-Q4 is open under WO-594 but gates WO-596 stage B (`work-orders/WO-2026-596-…`, § Stage B). Put the wait on that consumer, not on 594. If a question affects part of a landing, the landing waits, not its independent tasks. WO-424 Q37 held up the guard repairs, not the swap or the other pins (Q35 supersession and Q37, 2026-12-12).

### Stage declarations and waits (proposal)

**Ruled** (owner 2026-12-24, `docs/reviews/tooling.md` TL17): item files use this shape. Work landed before `Item:` trailers is recorded in each repo's frozen `plan/landed-before-trailers.md` (TL18).

Use one `stages` list of local landing ids and one exhaustive `needs` list on the item. Use distinct, nonblank strings for stage ids. Quote numbers. Reserve `/` to separate the item from a stage. List order carries no dependencies. Omit `stages` for an unstaged item. Otherwise list at least one stage.

A need names an item, stage or question. An optional `stage` on that need names the **consumer** within this item. Without it the need applies to every stage. Reject unknown fields, undeclared stages and repeated prerequisites for the same consumer, including overlap between common and local needs. Two stages may need the same thing independently.

Example fragment for `tfd:call-marks`, not runnable: [the traced waits](work-backlog-draft.md#call-marks-source-check) cover two stages, not the full order.

```yaml
stages: ['A', 'B']
needs:
  - {stage: 'A', item: 'tfd:binding-numbers'}
  - {stage: 'B', item: 'tfd:call-marks/A'}
  - {stage: 'B', question: 'tfd:docs/reviews/owner-review-wo-2026-594.md#W594-Q4'}
```

Check cycles between exact targets. A whole staged prerequisite requires every landing. A stage requires its own needs and the common ones. If B needs A, that is not a self-cycle. If B needs its own whole item, it is. Two items can depend on each other’s stages without a cycle: X/A unlocks Y, then Y unlocks X/B. Checking the item cards instead would reject that plan.

Keep claims and external gates on the item for the replay. Show waits separately for each unfinished stage, including during a claim. Count progress by item, not by stage. The replay does not choose an order for dispatch.

## What changes at dispatch and landing?

The order names its item once, for example `item: agent-chat:dm-split-conflict`. It owns the working todo list and stage breakdown, not the lane or worker route. Select the route at dispatch. An implementer cannot change planned fields in a landing.

Another lane can pick up the same order after a handoff or by reading the session history ([owner 2026-12-22](../../work-orders/WO-dynamic-lanes.md#replan-lane-placement-and-pickup)). History gives the successor context; it does not itself transfer the claim or reset the review budget. The pickup protocol is part of the lifecycle replan.

An unstaged landing carries `Item: agent-chat:dm-split-conflict`. For staged work each landing names its stage, e.g. `Item: agent-chat:dm-split-conflict/2`. Match each stage trailer to the landing record and its reviewed item set. The item closes when all required stages have landed. One order per item still applies. If the plan needs separate orders, split the item before dispatch.

### What proves that work started or finished?

Each claim carries an attempt id. On stop, release only that attempt. Keep claims, releases and external gates out of planned fields. The page, dispatchers and Stop hook must derive readiness from the same facts ([points 5 and 10](../../work-orders/WO-work-scheduling.md), owner 2026-12-18).

Exercise this sequence before migrating live work:

1. Claim attempt A. Raise a question the item needs. Show both the claim and the wait.
2. Release A. The question still blocks the item. Record the answer, clear any other gates and claim B.
3. Replay A’s release. B still holds the item.
4. Deliver B’s report and both reviewers’ approvals. The item remains unfinished. Land the change with its `Item:` trailer on the mainline. Verify that the unstaged item closes there.

For each claim, release and completion, replay the event unchanged and check that nothing changes. Then change the payload for that same event and expect rejection.

The [migration cases](work-backlog-draft.md#dispatch-evidence) show why a worker record cannot stand in for these facts.

## Decisions still needed

- Priority labels and their order.
- The bug reference grammar, including several symptoms fixed together. How to pin issue history and severity, handle reopened issues and apply the age rules to tooling.
- How to identify a refactor target across repeated closures and register edits, including targets outside the register. Reconcile the checkpoint growth row with the WO-076 snapshot before using it: the row calls the November strike open, the snapshot calls it spent.
- Check that the order’s stage assignments cover exactly the declared stage ids, without copying assignments into the plan. (The stage syntax itself is ruled: owner 2026-12-24, `docs/reviews/tooling.md` TL17.)
- Where to persist attempts, external gates and evidence that question linkage is complete across repos. A missing edge is not a declaration that a question blocks nothing.
- How to publish a consistent graph from pinned repo tips without exposing partial updates in asks. Keep question details and discussion on the existing authenticated room path. Do not package private sample data with the page.

## Work map delivery plan (draft)

**v1 priority (owner 2026-12-22).** Convert the real backlog before map filters. Chain highlighting and the project tree follow v1. Agent-chat `WO-work-map-filters-hover` and `WO-work-map-tree` record the ruling.

**Display by purpose.** Keep bugs, ops and refactors separate from the feature graph unless a recorded dependency connects them to the work in view. Feature membership alone does not create a dependency. Use the same stored graph for every view ([owner 2026-12-22](../../decisions/sessions/011-tooling-operations.md#work-map-display)).

**Convert a whole feature at a time** ([owner 2026-12-22](../../decisions/sessions/011-tooling-operations.md#work-map-conversion-in-feature-chunks)). The page can show a partial backlog, but a published feature includes all its confirmed items. A feature reached only through a published item's need may be partly converted. The map marks it so and shows no progress for it ([owner 2026-12-26](../../decisions/sessions/011-tooling-operations.md#work-map-conversion-in-feature-chunks)). Reconcile the inventory with repo authors while settling the file contract. Start with one pinned pi-config feature and validate it offline through the shared reader and existing projection.

**Publication plan.** Identify the published scope. Resolve cross-feature dependencies before publishing a slice whose readiness depends on them. An unknown need is not an empty list, and past work needs real landing evidence. Keep the previous complete snapshot if a refresh fails. The partial rollout does not retire the private artifact.

**tfd inventory.** Charlie reconciles the draft census with Jerry and records the verified scope and open decisions in tfd `docs/plans/work-map-draft.md`. This pass creates no item files and does not block the first pi-config slice.

Planning milestones in pi-config:

- `19e7c21` settled deployment. `c627ec6` transferred operations.
- `bb5fe10` proposed the files. `b5952bf` mapped question migration gates and separated spend reporting from the proposed launch requirement.
- `47d3829` added [attempt and seat checks](work-backlog-draft.md#dispatch-evidence) for retries, rejected branches and handoffs.
- `b45a9b3` separated [registry, room and page work](work-backlog-draft.md#questions-and-the-asks-page) from the map.
- `5e37b21` distinguished items from [bug and refactor records](#what-does-a-purpose-identify).
- `766555b` records the [lost-response cases](work-backlog-draft.md#room-and-completion-checks) for the feed. Agent-chat `3b95f52` maps them to the question mirror. `4f2b885` traces the evidence gap: a missing root can still arrive and recovering an answer does not prove delivery.
- `1ed64cb` split the offline preview from feed integration. Charlie and Jerry landed the first inventory in tfd `a9b59814d`, `docs/plans/work-map-draft.md`. It proposes features and checks direct waits.
- `e0de117` pinned the [stage replay](work-backlog-draft.md#migration-checks). Charlie’s [source pass](work-backlog-draft.md#reading-the-sample) in tfd `29118b2e3` covers plans and drafts, not a count of open items.

**Offline preview done (agent-chat `8e547ec`).** See agent-chat `docs/design/work-map.md` § Offline preview for the build and `work-orders/records/WO-2026-123-map-view.md` for browser checks. The renderer reads synthetic facts and the asks question store. It makes no scheduling recommendations.

**Sample host landed (agent-chat `1a65e47`).** The [owner’s fictional preview](../../decisions/sessions/011-tooling-operations.md#hosted-work-map-preview) keeps Questions as the default and gives the signed-in page a separate read-only sample. The sign-out fix landed at `f532f6f`. Agent-chat `work-orders/records/WO-2026-126-asks-map-host.md` records the browser checks. Switch the data source at integration, not the navigation.

**Deployment pending confirmation.** Infra `8ff06c8` pins agent-chat `a4b0d56`, which contains the sample, plain asks and clickable options. A pin is not a deploy. Scott has been asked to deploy the page through Caddy. Rokusho owns verification and the reader-first rollout; restarting chatd needs separate approval. Keep the private artifact until the full-data cutover.

**Stage replay done (agent-chat `2713f17`).** The synthetic replay models the [call-marks example](work-backlog-draft.md#call-marks-source-check). B needs both A and an answer. Either can arrive first. A does not wait for that answer. Reuse the graph in agent-chat `docs/design/work-map.md` § Landing graph.

**Pinned plan reader landed (agent-chat `d7efd7d`).** The reader handles file grammar and first-parent landing evidence; the projection checks the graph.

**First feature validated offline (pi-config `05befde`, agent-chat `612dcf8`).** The [first feature order](../../work-orders/WO-2026-118-work-map-first-feature.md#record) records the pinned timer inventory, landing evidence and replay. Agent-chat `work-orders/WO-2026-132-work-map-publish.md` carries publication on the signed-in page. Its replacement plan landed at `1553a9b`. The plan is not a release.

**Plan dependencies recorded (stage 1R).** Both repos have the three timer-stage needs and their target items. [The offline acceptance pins](#stage-1r-pins) feed the real-data replay in stage 4.

**Linked question replay done (agent-chat `cab3616`).** The [local replay](work-backlog-draft.md#linked-question-replay) runs the registry, mirror and mounted map together. Publication builds on its fixture contract. The separate [lost-response probe](work-backlog-draft.md#room-and-completion-checks) can reuse the fixtures but has not run.

**Snapshot writer landed (stage 2R, agent-chat `6132343`).** The mirror builds the scoped map from pinned plan tips and preserves the previous room event on a failed build. The reader and question-replay fixtures use the scoped snapshot. Agent-chat `work-orders/WO-2026-132-work-map-publish.md` § Stage 2R record holds the reviews and offline evidence. Nothing was published. Stage 3R connects the signed-in page and labels partial features without showing their progress. Stage 4 replays the pinned feature locally before any live action.

1. **Settle the file contract.** Use the [chat and scheduling sample](work-backlog-draft.md). [With Charlie and Jerry](../../decisions/sessions/011-tooling-operations.md#work-map-inventory), reconcile tfd drafts and plan sections with bug intake and the refactor register. Replay the [purpose cases](#what-does-a-purpose-identify). Keep the author’s feature assignments separate from inherited urgency. Verify the question migration against file-qualified references.
2. **Read and validate facts.** One graph reader checks pinned tips, references, cycles, attempts and stage landings. Before moving live data, replay the [attempt sequence](#what-proves-that-work-started-or-finished) and [seat handoffs](work-backlog-draft.md#seat-inventory) in fixture repos. Missing facts must not make an item ready.
3. **Carry the graph through asks.** Extend agent-chat’s `AsksMirror` and its restart reconstruction, rather than creating another writer. Prove an unchanged pass writes nothing, a failed pass cannot expose an incomplete graph, and a reader can distinguish an empty graph from a missing feed. Check question links after a lost response or row change. A reopened question must not point to the closed thread. The map needs stable question links, not confidence sorting or a notification digest.
4. **Connect the same view to the authenticated feed.** Use the existing asks page’s room state, thread summaries and single sync loop. Trace a real dependency chain and its question from pinned sources through a local replay to the right post. Verify that a changed detail and a subsequent reply both reach the view.
5. **Cut over when usable with the full data** ([owner 2026-12-18](../../decisions/sessions/011-tooling-operations.md)). Keep the private prototype until then. Verify the real backlog and feed, get approval before restarting chatd, then pin the tested agent-chat commit in infra’s asks deployment. Check signed-out isolation and signed-in use on phone and desktop. Keep the previous deploy pin for rollback. Ask rokusho to remove the artifact only after verification, then check the old link.

### Stage 1R pins

Use these first-parent merges for agent-chat WO-2026-132:

| Repo | Pin |
|---|---|
| pi-config | `8f052905110bdf7711a512a944a6965cb7f9b6af` |
| agent-chat | `5a57f89a3213c7e12f18647d53345b6edd9650ea` |

From an agent-chat checkout at its pin, with dependencies installed and both pins reachable from local branches, run:

```sh
export CHATD_SOCKET=/nonexistent/x.sock GIT_ALLOW_PROTOCOL=file
unset LIVE_MODEL_TESTS
set -- --pi-config "$HOME/Developer/pi-config" \
  --pi-config-open dfee0f446acbc131c48a9005f06b5f87806086be \
  --pi-config-pin 8f052905110bdf7711a512a944a6965cb7f9b6af \
  --agent-chat "$HOME/Developer/agent-chat" \
  --agent-chat-pin 5a57f89a3213c7e12f18647d53345b6edd9650ea
bun tests/work-map-first-feature/accept.ts "$@"
bash tests/work-map-first-feature/red-controls.sh "$@"
```

The acceptance passed 50 of 50: three features, five items and ten landings. Controls (a)–(g) each failed on their named check. Adding `pi-config:no-real-timers` to `heavy-slots` made R3 fail. Deleting the guard's need on `waitended-seam` made the narrowed Q7 assertion fail. The P15 literals live in `accept.ts`; conversion is recorded there, not asserted by 1R.

## Trace

Owner approvals: [work scheduling](../../work-orders/WO-work-scheduling.md), 2026-12-18, points 1–13; [deployment](../../decisions/sessions/011-tooling-operations.md), 2026-12-18. tfd: R13 and R14 (2026-11-02), R98 (2026-11-23), RP15 (2026-10-24 and 27), R137 (2026-12-13, amended 2026-12-18 by point 11), R141 (2026-12-14), R145 (2026-12-15), R146 (2026-12-18). Trace commands in tfd:

```sh
python3 -B scripts/ruling_trace.py 'R137\b|R141\b|R146\b|bug (age|share|backlog)|age limits? from filing|symptom issues?|sev:(critical|high|medium|low)|aging sweep|refactor share|bug registration|closed area.*(critical|severity)|growth ranks|per-stage item sets|daily Astra sweep' --limit 100
python3 scripts/ruling_trace.py 'plan/items|plan/features|item file|work scheduling|R137\b|R145\b|R14\b|R13\b|feature priority'
python3 scripts/ruling_trace.py 'stage 5 before stage 4|stage 4 cannot land before stage 5|chunk 1 stage 4'
python3 scripts/ruling_trace.py 'W594-Q4|parameter capture carries'
python3 -B scripts/ruling_trace.py 'WO-2026-596|596.{0,12}Stage|W594-Q[146]|stage[- ]specific|stage [AB].{0,22}596' --limit 35
python3 -B scripts/ruling_trace.py 'stage.*seal|stage.*review table|landing.*last stage|one .*landed.*per landing|R145\b|FS17\b' --limit 45
python3 scripts/ruling_trace.py 'per-stage item|stage landing|review budget|review cap|stage 4 cannot land before stage 5|W594-Q4|guard should assert'
```
