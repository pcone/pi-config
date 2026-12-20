# WO-work-scheduling — schedule future work as data: dependencies, blockers, order

Status: **plan approved**, 2026-12-18. Integrator: Mira. [File format draft and open points](../docs/design/work-scheduling.md).

## Ask

Owner 2026-12-18 (`$0kRE2YJNw9z22CRAyy7zVN3G7PHUAE9C0eCk1PRZNCw`, chat to rokusho): "Yeah it sounds like we need to start scheduling future work in a more organized way, let's look into that in a parallel session too". It followed the planned-work tree prototype (`$wbk4AMSI6an8Zw0uohfqOL40BOlVtWle4Ai2AheOE1I`: one root per project; dependent items chained; parallel items as branches; cross-links for other blockers; done work collapsed; in-flight highlighted; ready bright; question-blocked red, linking to the questions).

## Requirements (owner 2026-12-18)

"I want to make sure each piece of information has a single source of truth, changes are idempotent, derivable values are never stored, errors fail loudly rather than falling back to defaults" (`$0DLQdn4QoKljF2TXFBAmcYiv8YNvpMaKVt9qWaIyz5o`). Every proposal meets these four, and shows how:

- **One source of truth.** Each fact (an edge, an order's priority, a question's state) is written in one place. The roadmap, seat tables, the asks-page tree and any order list are views derived from it, never edited beside it.
- **Idempotent changes.** Recording an edge, a landing or a ruling twice leaves the same state as recording it once; a generator re-run on the same inputs writes the same bytes.
- **Derivable values are never stored.** An item's state (landed, in flight, ready, blocked) is computed from facts held elsewhere: the landing record, dispatch, the questions the step names in `needs` and external gates (points 4–5). Counts, orderings and "blocked" flags are computed, not written.
- **Fail loudly.** A dependency on an id that does not exist, a cycle, a question reference that resolves to no row, or an item with no derivable state is an error at the first check that sees it (a validator on push), never a default such as "ready" or "no dependency".

Recorder's reading (rokusho): existing stores that break these rules are findings for the session. Examples are the roadmap's In flight and Recently landed sections and the seat tables' status column, which may restate what the records already hold. Name each, with the source it should derive from.

## Joint proposal (rokusho and Mira, 2026-12-18; for the owner)

The owner approved points 1–13 and the backlog pass (see **Go-ahead** below).

1. **The unit is a plan item, not a work order.** Its id is stable: `repo:item[/stage]`. tfd writes an order only when its lane is about to dispatch it (tfd R14, owner 2026-11-02; tfd `work-orders/README.md` § Write an order). Later work lives in plan sections, so a scheduling unit must exist before its order does. The order points back at its item, so the edges survive renumbering. A staged order's last stage closes it (tfd R145). A step is sized to become one work order: id, title, purpose, prerequisites, features and a pointer to the plan section that explains it. Owner 2026-12-18 (`$QHKFS40UhdLM33Sx2Jio-pbcv6WFc8-NQSRyZUUgszY`): "each item would get turned into a work order when development gets to it - I still agree on only creating the work order with detail, spiking etc immediately before dispatching". An item that turns out to need more than one work order at dispatch is split then, one item per order. Each item carries a freeform todo list, kept by the orchestrator and the implementing subagents, for the tasks the work reveals. Owner 2026-12-18 (`$BpgykO_1iu2FBUbVhR_LXkhOmdNOQs6HCVDAlVuW838`): "if we get to work order dispatch and realize that an item needs to be more than one work order, we should split the item into one per work order at that point"; "each item can have a relatively freeform 'todo list' on it … likely be the responsibility of the orchestrator, and the implementing subagents".
2. **Edges are written once, on the dependent item.** Each item lists its direct prerequisites (an explicit `[]` when there are none). There is no sequence field and no edge added to force an order. Priority is not on the item: it comes from its features (point 8).
3. **The next item is computed.** Among ready items: first mandatory policy (point 11: the hard overrides, then the bug and refactor shares), then the highest priority among the features this step serves or its unfinished downstream steps serve, then the stable id. A low-priority prerequisite of a high-priority step inherits the urgency, not the membership. Serving more features or paths adds no boost.
4. **Every wait is written on the step.** A step's `needs` lists the steps and questions it waits on, one direction for every wait (point 2's prerequisites included). The question row stays a question; its "blocks" list is derived. Owner 2026-12-18 (`$D8wCmU5zlxk18oA8L95sDZ_LrshZuQeUe83IwZ-HbYo`): "if you were designing everything from scratch, would blockers live on questions still?"
   - A question ref is typed and fully qualified: repo, registry file and row id, never a bare `Q21`.
   - The step's owner records the wait before the question is released or the step dispatched. A cross-repo ask needs a coordinated handoff, or a durable hold until the wait is recorded, never a second edge on the question.
   - "Blocks nothing" and "not recorded yet" stay distinct: a question with no step naming it is not proof that it blocks nothing.
   - Carrier is not a blocker: of 64 open tfd rows at `d4eaa122c`, 49 have no Carrier line and 7 say unscheduled. It stays tfd R13's field for answered rows. The registry's existing Unblocks field (agent-chat `docs/design/registry.md` § Item shape) gets an explicit migration, not a second editable list.

5. **State is derived, never stored.** Done comes from completion facts, in progress from a visible claim (released on stop), blocked from a `needs` entry naming an open question (point 4) or from an external gate (a reload, a date), ready otherwise. Neither tooling repo tracks its work records today: dispatch writes them in the worker's tree. So claims and completions need a home that is tracked. Each claim carries an attempt id. Replaying a claim, release or completion changes nothing; a release for attempt A cannot free attempt B; two different payloads for one event fail. Blockers stay independent of claims: a question raised mid-attempt stays visible, and releasing the claim does not make the item ready. The Stop hook's readiness check reads the same derivation (agent-chat `docs/design/chat.md` § the Stop hook), not a second status column.
6. **One validator over the combined graph**, run on push against pinned tips of every repo. It fails on an unknown id, a cycle (cross-repo included), a missing `needs` list, or a question ref that does not resolve to a registry row.
7. **The repos are the tree's source; the room only carries it.** chatd reads plan items and registry rows from the repos, as it does for the asks mirror, and posts only changed per-item facts to the authenticated room. The page derives the tree from them. A JSON file shipped at deploy would go stale between deploys and bypass the room's sign-in (agent-chat `WO-asks-page` P1, owner 2026-12-03). A blocked item links to its question's post. The page shows whether that post has an active thread, read from the room's own threads as the asks page already does. Conversation is the one fact the room owns.
   Owner 2026-12-18 (`$-zxcWaOA2e7fgxQQitEFZxH1EfGRKSC6xl0cPdFnS0E`): "feels like the tree should use the repo registry as its source of truth too rather than the asks channel, although it should probably show whether there's a conversation thread active, just like the asks page - up to you on appropriate data flow there".

   **Deployment (owner 2026-12-18, [sessions/011](../decisions/sessions/011-tooling-operations.md)).** Move the private prototype out of Claude Artifacts into regular code deployed to asks.

   **Timing (owner 2026-12-18, [sessions/011](../decisions/sessions/011-tooling-operations.md)).** “Yeah no rush on migrating that - fine to just wait until the first usable version with all the data”.

   **Hosted preview (owner 2026-12-20 UTC, [sessions/011](../decisions/sessions/011-tooling-operations.md#hosted-work-map-preview)).** “can you host it on the asks page, as it would be when it's done - fine that it's still got fake data for now”.

   **Preview plan (Mira).** Supersede the wait for full data for hosting only. Put the map beside questions in the signed-in asks page. Label the fictional data and keep its questions read-only. Do not ship private data. Replace the sample source with the authenticated feed at integration.

   **Cutover plan (Mira).** Use the existing asks sign-in and the feed above. Keep private sample data out of the web bundle. Check signed-out access, phone gestures and desktop navigation before rokusho unpublishes the artifact. Verify the old link no longer serves the map.

8. **Features are nodes; each step lists the features it serves.** Owner 2026-12-18: "We also need to be able to know what feature each item belongs to. I'm not totally sure on best approach for that - I think it's either tags, or the ability to essentially nest work step nodes inside a higher level feature node?" (`$zvM6MJDqR08wHI3s9PzYtM6ShBi1HghalAbYaTA8TWc`); "Suspect we would occasionally have single pieces of work that technically contribute to more than one feature?" (`$iF1PJ3ycYynPbO1rvX22ffYhh1-zUfUzuB5UDzrnHTY`).
   - A feature is an outcome, maintenance and operations included, with an id, a title and the owner's priority, set once (tfd `docs/roadmap.md` holds today's ordering, owner 2026-12-12: memory ahead of concurrency and FFI). There is no catch-all default feature.
   - Each step lists `features:`: non-empty, distinct ids. Membership lives there alone; a work order carries no feature list and reaches its features through its item (point 1).
   - A feature's state and progress are computed from its steps. A shared step counts once per feature and once globally, with one claim and one completion.
   - The tree nests steps under each feature they serve, marked shared where there are several.
   - Migration: tfd's `parent_plan_id` is provenance, and an input to `scripts/coupling_scan.py` (tfd RP25, owner 2026-10-29). It is not migrated mechanically: several references are not several features (WO-614 cites A152 and two builtins decisions, all one feature). Its values are leads; the author confirms each membership, and historic orders stay as written.

9. **Each step has one purpose tag.** Owner 2026-12-18 (`$x-Rfz_rpyd6kkbpUgXSB3UviUO0i-CN0rh8cZGytbh4`): "can we clearly separate bugs from feature work from refactors?"
   - The tag is `bug(<bug record>)`, `refactor(<target>)` or `feature`. It is written once; the map's badge, filter and per-kind progress derive from it.
   - The kind is never inferred from which links a step happens to carry. A feature step can pay down a closed area, and a bug fix can need a preparatory refactor; tfd R137's bug-first ordering must still see the bug.
   - `features:` stays membership (point 8). The purpose does not repeat a feature id. If two outcomes can land independently, split the step.
   - A fourth tag, `ops`, covers standalone operations and measurement work (a seat reload, a model trial). Owner 2026-12-18 (`$SI44DJip_dHS9NqiepAVdvaVIP8kI5qbh3V8Jy3GTug`): "yeah agree on the ops tag."

10. **Storage: one file per item, the work order beside it.** Owner 2026-12-18 (`$nZI33wwv9kshvVfLV6SDrWo7XyT9SO9XU9dd05IFrVI`): "sounds good", to this shape after he asked (`$z6VfZ5IDked17jOMJP310MdwguQ4oaa3WzwY9LIpsfY`) "wondering if the editable data like the todo list should sit in a parallel file rather than the single main one?"
   - An item is a Markdown file in its own repo (`plan/items/<name>.md`); a feature is one in `plan/features/`. The filename is the id. A YAML header holds the planned fields (title, purpose, needs, features), validated on push; the body points to the plan section.
   - The item file changes only by a deliberate replan. The working data, the todo list from point 1, lives in the item's work order, written at dispatch and edited by the orchestrator and implementers. A push check refuses an implementer's landing that edits an item's fields.
   - Done is derived: the landing commit carries an `Item: <repo>:<name>` trailer.
   - The checker adds: every order names exactly one item, and no item has two orders.
   - Rejected: one table per repo, because concurrent seats collide on one file and a freeform list does not fit a cell; JSON or a database, because they are awkward to review and a database leaves the repo.

11. **Bugs and refactors get capacity shares, tuned from their trends.** Owner 2026-12-18 (`$nZI33wwv9kshvVfLV6SDrWo7XyT9SO9XU9dd05IFrVI`): "not really sold on *capping* bugs or refactors, but recording needed refactors and keeping an eye on growth of bugs + refactors to tune an automatically allocated part of capacity towards fixing them seems sensible?"; then (`$8sAom3H_y9TbFxlWF-SyRERacZX_HjXGSmorlgf-U3c`) "I agree, are you sure about combining bugs and refactors?"; then (`$XrQGtnijSnvX2UGIp_7PT4qwsNf_8ndftxhHEk5rEtQ`) "yeah happy with that shape", to two separate shares.
    - A bug share and a refactor share, each a fraction of the items a lane takes. Each is retuned on a fixed cadence from its own backlog's trend: up a step when the backlog grew, down when it shrank. The share is computed from the counts, never set by hand.
    - Separate, because the backlogs grow for different reasons, small bug fixes would starve refactors inside one share, and the two differ in size.
    - A refactor a feature needs (a closed area, a preparatory refactor) is that feature's prerequisite and rises with its priority (point 3). The refactor share covers proactive cleanup.
    - Hard overrides stay ahead of the shares: a bug past its age limit (tfd R137: 14, 30 or 60 days by severity) and a closed area.
    - This replaces tfd R137's "over the cap, a bug before each feature" rule; the cap of 50 becomes the bug trend's target. The R137 record lives in tfd's registry, so charlie records the change there.
    - Point 3's "mandatory policy" is these overrides and shares.

12. **Three practices from the research.** Owner 2026-12-18 (`$A-FKnh9n1rnK1zTS_Y77Xn7ACxqPHNeGjXc77GQPmB8`): "fine with 1 if the items to delete come to me to confirm first / 2 agree / 3 agree".
    - **Standing prune.** A periodic sweep proposes deleting items that nothing needs and that have gone untouched past an age set from the backlog pass's data. Every proposed deletion goes to the owner to confirm; none is deleted without his yes.
    - **Missing links caught at dispatch.** The spike names the files an order will touch. The checker compares them with in-flight orders' files and flags an overlap that no `needs` link records: a missing dependency or a merge collision. Dispatch is the earliest point, because a placeholder item names no files.
    - **Urgency stays out of the type.** A purpose (point 9) says what an item is. Urgency comes only from feature priority, age limits and the shares (point 11), so no kind such as "critical bug" is ever added.

13. **Questions get repo-unique ids and one file each.** Owner 2026-12-18 (`$OuJOYRaMly1heeRXjYNwAcUVN_rW3-2_j4ZPreHcZJk`): "'questions fully named' implies questions don't have some kind of unique id and easy lookup?"; (`$1SGCvkdkw7XvRfFJZKhIaRF7KFK2NgeD4eY0jbypCTI`) "wondering if we should be retiring the 'all questions in one file' storage format too?"; (`$Ty3v3fT_pHG1VOIo8N2tfGh0v2KIn5dClSpfvUIQpRM`) "yeah this seems solid, I agree on this plan".
    - Today an id is unique only within its file: 1,527 rows in 144 registry files across tfd, pi-config and agent-chat at their tips on 2026-12-18, with 57 ids reused (`Q1` in over 30 files).
    - Each question gets one id unique in its repo (`tfd:Q1412`), minted by the registry tool as the next free number and never reused, and one file (`questions/<id>.md`): the filename is the id, the area is a field, the write-up and options are the body. One lookup finds it by id.
    - One mechanical migration per repo moves the rows and rewrites every reference. Old ids are not kept as a second name. The readers move first: the registry tool, tfd's `reviews_status.py` and `ruling_trace.py`, the asks mirror and the validators. charlie co-owns the tfd side.
    - The asks room stores nothing the files lack except conversation: the owner's answers (recorded onto the row from his message), threads, timestamps, and post bookkeeping rebuilt from the room.
    - The drafts of the backlog pass cite questions by repo, file and old id; the migration rewrites those references with the rest.

**Go-ahead.** Owner 2026-12-18 (`$Ty3v3fT_pHG1VOIo8N2tfGh0v2KIn5dClSpfvUIQpRM`), to the whole plan (points 1-13 and the backlog pass): "yeah this seems solid, I agree on this plan".

Trace: tfd `python3 scripts/ruling_trace.py 'memory rework.*priority|memory lane.*ahead|memory rework first|RP25\b|R137\b|R145\b'`.

## Practice elsewhere (research, 2026-12-18)

A Sonnet worker's web search. Most sources were read from search summaries, not in full.

- **Item size:** keep items as small as possible, and turn an oversized one into a project ([Linear method](https://linear.app/method/introduction), [parent and sub-issues](https://linear.app/docs/parent-and-sub-issues)). INVEST asks for small, vertically sliced items that depend only on earlier ones. Shape Up finds scopes and tasks during the work, not before it ([ch. 11](https://basecamp.com/shapeup/3.3-chapter-11)). So steps get added and split as work reveals them.
- **Hierarchy:** keep it shallow. Projects over deep parent trees, and add a level only for a real coordination problem. Many-to-many membership has weak support; the usual shape is one parent plus labels ([Atlassian community](https://community.atlassian.com/forums/App-Central-articles/Above-Epic-hierarchy-in-Jira-Standard-what-works-what-breaks-and/ba-p/3239193)).
- **Dependencies:** hand-kept links are often missing, and a study of Qt's Jira proposes detecting the missing ones ([arXiv 2102.08485](https://arxiv.org/abs/2102.08485)). Slicing to avoid links beats recording them.
- **Classification:** Kanban caps tech-debt work as a capacity share (the "intangible" class of service), and warns against putting urgency in a type ([Thoughtworks](https://www.thoughtworks.com/en-us/insights/blog/predictability-and-classes-service)). No source settles a fourth chore type.
- **Priority:** one ranked order beats numeric labels, which invite ties ([Simser](https://weblogs.asp.net/bsimser/priority-is-a-sequence-not-a-single-number)). Cost of delay and WIP limits are Reinertsen's frame ([InformIT](https://www.informit.com/articles/article.aspx?p=2928185&seqNum=6)).
- **Backlog size:** "no grooming or backlog to organize"; ideas that matter come back ([Shape Up ch. 8](https://basecamp.com/shapeup/2.2-chapter-08)). Keep the backlog manageable (Linear).
- **Tracking as code:** issue files in the repo, validated in CI, exist as tools (git-issue, IssueSpec). No source argues derived against stored state.

## What the prototype found (rokusho, 2026-12-18)

- tfd's upcoming work lives in `docs/roadmap.md` prose (In flight, two Next sections, Backlog, Recently landed). Of 362 items, 11 carry a dependency the prose states readably ("after WO-2026-569", "waits on WO-…"). Items repeat across sections, and many Next bullets name no work order.
- **Superseded by point 4 (owner 2026-12-18).** The prototype inferred waits from `Carrier`. An open row can lack a carrier, and the order carrying the answer need not be the step waiting for it. Record the wait on the consuming step.
- pi-config's and agent-chat's work lives in seat backlog tables (`docs/seats/*.md`: ready / running / blocked / done) with no dependency data. agent-chat has no seat files.
- Work-order metadata has `sequence_position`, `parent_plan_id` and `priority` on most tfd orders, but no dependency field; `unblocks` appears on 5.

## Investigation prompts (answered by the approved plan above)

1. **Where does each fact live?** For each fact the schedule needs, name its one home and the views derived from it.
2. **The dependency field.** It needs a name, grammar and validator: depends-on between orders, blocked-by registry ids, and which side records the edge. It is new surface, so it needs an owner ruling.
3. **Who keeps it current, and when.** Order authoring, dispatch, landing and the registry's carrier field. A check that fails a push when the data drifts, like the docs validators.
4. **Ordering.** How a seat picks next work from the graph: priority, critical path, the owner's asks.
5. **The visualizer's feed.** How the asks page receives the graph (a generated file served beside the page, or a Matrix state event).

Each answer is checked against past data (APPEND_SYSTEM § Check a limit against past data) and traced through existing rulings (tfd process-controls, pi-config decisions). Output: a design doc proposal and owner questions, with options and a recommendation each. Nothing lands without his rulings.

## Context

- Prototype: `~/Developer/notes/work-tree-proto/gen.ts` (reads the sources above).
- Registry reader: `bun ~/Developer/agent-chat/registry/cli.ts parse --root <repo> --ref <ref>`.
