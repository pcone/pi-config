# WO-work-scheduling — schedule future work as data: dependencies, blockers, order

Status: **brief for an investigation session**, 2026-12-18. Integrator: rokusho.

## Ask

Owner 2026-12-18 (`$0kRE2YJNw9z22CRAyy7zVN3G7PHUAE9C0eCk1PRZNCw`, chat to rokusho): "Yeah it sounds like we need to start scheduling future work in a more organized way, let's look into that in a parallel session too". It followed the planned-work tree prototype (`$wbk4AMSI6an8Zw0uohfqOL40BOlVtWle4Ai2AheOE1I`: one root per project; dependent items chained; parallel items as branches; cross-links for other blockers; done work collapsed; in-flight highlighted; ready bright; question-blocked red, linking to the questions).

## What the prototype found (rokusho, 2026-12-18)

- tfd's upcoming work lives in `docs/roadmap.md` prose (In flight, two Next sections, Backlog, Recently landed). Of 362 items, 11 carry a dependency the prose states readably ("after WO-2026-569", "waits on WO-…"). Items repeat across sections, and many Next bullets name no work order.
- Question blockers are recoverable from the registry: an open row's `**Carrier:**` names the work order it blocks. Roadmap prose rarely names them.
- pi-config's and agent-chat's work lives in seat backlog tables (`docs/seats/*.md`: ready / running / blocked / done) with no dependency data. agent-chat has no seat files.
- Work-order metadata has `sequence_position`, `parent_plan_id` and `priority` on most tfd orders, but no dependency field; `unblocks` appears on 5.

## Questions for the session

1. **Where does the schedule live?** It needs one source of truth per project: the roadmap, work-order metadata, or a schedule file. The roadmap, seat tables and the order list must derive from it, never sit beside it.
2. **The dependency field.** It needs a name, grammar and validator: depends-on between orders, blocked-by registry ids, and which side records the edge. It is new surface, so it needs an owner ruling.
3. **Who keeps it current, and when.** Order authoring, dispatch, landing and the registry's carrier field. A check that fails a push when the data drifts, like the docs validators.
4. **Ordering.** How a seat picks next work from the graph: priority, critical path, the owner's asks.
5. **The visualizer's feed.** How the asks page receives the graph (a generated file served beside the page, or a Matrix state event).

Each answer is checked against past data (APPEND_SYSTEM § Check a limit against past data) and traced through existing rulings (tfd process-controls, pi-config decisions). Output: a design doc proposal and owner questions, with options and a recommendation each. Nothing lands without his rulings.

## Context

- Prototype: `~/Developer/notes/work-tree-proto/gen.ts` (reads the sources above).
- Registry reader: `bun ~/Developer/agent-chat/registry/cli.ts parse --root <repo> --ref <ref>`.
