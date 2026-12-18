# Work scheduling: file format proposal

**Status: draft, not a dispatch contract.** [The approved plan](../../work-orders/WO-work-scheduling.md) sets the rules. The file examples below are proposals from Mira and rokusho, not owner rulings. They are not runnable: the proposed item reader is not implemented.

## Which file answers which question?

A **feature** is an outcome, including maintenance and operations. An **item** (the plan's “step”) is the work for one order. A **stage** is a separately landable part of that order. A stage can satisfy a dependency before the whole item closes.

The repo and filename supply identity. `agent-chat:dm-reply-wait` denotes `plan/items/dm-reply-wait.md` in agent-chat. A reference to `agent-chat:dm-reply-wait/2` denotes stage 2 of that item, not a second file. Never rename a landed id: a rename cannot rewrite its landing trailer. Before landing, a replan that renames an id must update its references in the same validated graph. No aliases.

### Feature: `plan/features/chat-continuity.md`

```markdown
---
title: Keep peer conversations intact
priority: high
---
```

The owner sets priority once, on the feature. Ordered labels allow ties. The example label is illustrative, not a priority assignment. The feature does not list its items, state or progress.

### Item: `plan/items/dm-reply-wait.md`

```markdown
---
title: Recognize replies across a pair's DM rooms
purpose: {bug: 'agent-chat#44'}
features: [agent-chat:chat-continuity]
needs: []
---
[Reply waits](../../docs/design/chat.md#reply-waits-01533)
```

The header requires all four fields. The body points to the section explaining the work.

- `purpose` is `feature`, `ops`, `{bug: <record>}` or `{refactor: <target>}`. Links in prose do not classify work. Age limits start at bug filing, not item creation (tfd `docs/reviews/process-controls.md` R137).
- `features` is a nonempty list of distinct feature references for **every** purpose. Shared work has one file and one completion. Inheriting urgency from downstream work adds no membership.
- `needs` lists direct prerequisites only. Write `[]` for none. Missing is an error. Use a typed reference for each, for example `{item: 'agent-chat:dm-reply-wait/2'}` or `{question: 'pi-config:Q27'}`. These illustrate syntax, not dependencies of the example item.
- Before the question migration, backlog drafts qualify question ids by file, e.g. `{question: 'pi-config:docs/reviews/tooling.md#TL2'}`. The migration replaces those references once. The permanent reader resolves `pi-config:Q27` to `questions/Q27.md` in pi-config, not through an old-id lookup.

## What changes at dispatch and landing?

The order names its item once, for example `item: agent-chat:dm-reply-wait`. It owns the working todo list and the stage breakdown. A proposed `family: go` or `family: gpt` in order metadata records the dispatch choice, not planned work ([dynamic lanes](../../work-orders/WO-dynamic-lanes.md), point 2a). An implementer cannot change planned fields in a landing.

An unstaged landing carries `Item: agent-chat:dm-reply-wait`. For staged work each landing names its stage, e.g. `Item: agent-chat:dm-reply-wait/2`. The final stage closes the item. One order per item still applies. If the plan needs separate orders, split the item before dispatch.

Keep claims, releases and external gate facts apart from planned fields. Attempt ids distinguish retries. A claim does not erase a blocker. The page and dispatchers must read the same derivation, not parallel status columns.

## Decisions still needed

- Priority labels and their order; the reference grammar for bug records and refactor targets.
- How a dependency names a stage before the order exists, and which fact establishes the final stage.
- Where to persist attempts, external gates and evidence that question linkage is complete across repos. A missing edge is not a declaration that a question blocks nothing.
- How to publish a consistent graph from pinned repo tips without exposing partial updates in asks. Keep question details and discussion on the existing authenticated room path. Do not package private sample data with the page.

## Work map delivery plan (draft)

The deployment decision landed in pi-config `19e7c21`. Operations transferred in `c627ec6`. The map is not deployed.

1. **Settle the file contract.** Check the open points against a backlog draft with Jerry for tfd. Keep the author’s feature assignments separate from inherited urgency. Verify the question migration against file-qualified references.
2. **Read and validate facts.** One graph reader checks pinned tips, references, cycles, attempts and stage landings. Exercise the reader against fixture repos before moving live data. Missing facts must not make an item ready.
3. **Carry the graph through asks.** Extend agent-chat’s `AsksMirror` and its restart reconstruction, rather than creating another writer. Prove an unchanged pass writes nothing, a failed pass cannot expose an incomplete graph, and a reader can distinguish an empty graph from a missing feed.
4. **Render an authenticated view.** Use the existing asks page’s room state, thread summaries and single sync loop. On fixture data check shared items, all four purposes, stage dependencies, collapse, pan, pinch, keyboard navigation and question links. Do not port the prototype’s simulated thread activity or bug-cap ordering. No new scheduling recommendations until the policy inputs exist.
5. **Cut over.** Verify the real backlog and feed, get approval before restarting chatd, then pin the tested agent-chat commit in infra’s asks deployment. Check signed-out isolation and signed-in use on phone and desktop. Keep the previous deploy pin for rollback. Ask rokusho to remove the artifact only after verification, then check the old link.

## Trace

Owner approvals: [work scheduling](../../work-orders/WO-work-scheduling.md), 2026-12-18, points 1–13; [deployment](../../decisions/sessions/011-tooling-operations.md), 2026-12-18. tfd: R13 and R14 (2026-11-02), R137 (2026-12-13, amended by point 11), R145 (2026-12-15). Trace command in tfd:

```sh
python3 scripts/ruling_trace.py 'plan/items|plan/features|item file|work scheduling|R137\b|R145\b|R14\b|R13\b|feature priority'
```
