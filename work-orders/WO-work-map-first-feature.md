# WO: the first real feature on the work map

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **plan, dispatchable**, 2026-12-24. Carrier: rokusho, handing stages to a pi seat through Mira. Ask: owner 2026-12-24 (`$vOFGTiq8NdGEBrYiBwEdvkaXf0D9S4F6lAsS2KkFvDM`): "Start the work order conversion work please."

## Rulings this order applies

- Convert the real backlog before map filters (owner 2026-12-22, `docs/design/work-scheduling.md` § Work map delivery plan).
- Convert a whole feature at a time; a published feature includes all its confirmed items. Start with one pinned pi-config feature and validate it offline through the shared reader and the existing projection (owner 2026-12-22, same section).
- Done is derived from an `Item: <repo>:<name>` trailer on the landing commit (`WO-work-scheduling.md` point 7, owner 2026-12-18).
- The file shapes are `docs/design/work-scheduling.md` § Which file answers which question, a draft. This order settles them for the files it writes, except where an owner question below is open.

## The feature

`pi-config:no-real-timers`: tests use no real timers (owner 2026-12-14). It spans two repos and both question kinds the map reads, so it exercises the cross-repo and question paths on a feature already half landed:

- `pi-config:no-real-timers` (item): `work-orders/WO-no-real-timers-in-tests.md`. Stages landed: 1 (e0934b5), the worktree-lock part of 2 (3b09a37). Stage 2's background-jobs part waits on `pi-config:docs/reviews/tooling.md#TL16`.
- `agent-chat:no-real-timers` (item): agent-chat `work-orders/WO-no-real-timers-in-tests.md`, stages 2a-2g′ landed, the send-ts stage waiting on `pi-config:docs/reviews/tooling.md#TL14`, the helper deletion and guard test waiting on agent-chat #52.

Stage 1 confirms this list against both orders and the mainline history; the item set is whatever that census finds.

## Stages

1. **Reader** (agent-chat, beside `apps/asks-page/map-data.js`). `readPlan(trees)` reads `plan/features/*.md` and `plan/items/*.md` from each repo's tree at a pinned tip and returns the snapshot's `features` and `items` collections. It rejects a missing field, an unknown field, an unknown reference and a bad stage id, naming the file. `landings` come from `Item:` trailers on each repo's first-parent mainline. `claims` and `gates` are empty arrays in this order. The output feeds `projectMap` unchanged. Rows run on fixture trees, no network.
2. **Files.** Write the feature and item files for `no-real-timers` in pi-config and agent-chat, and the landing evidence for the stages already landed (see question B). Validate offline: `readPlan` on both pinned tips, then `projectMap` with the asks question store, shown in the offline preview. Record the pinned tips and the preview check in the order's record.

Publishing the feature on the signed-in page is the next order, after the publication plan (`work-scheduling.md` § Publication plan).

## Preparatory refactor

To settle at the stage 1 spike: `rg` the producers of the snapshot (`map-data.js`, the sample host, the stage-replay fixtures) so the reader adds no second validator. `projectMap` keeps the one set of rules, and the reader checks only the file grammar.

## Owner questions (answered 2026-12-24, `docs/reviews/tooling.md` TL17 and TL18: "Agree on both")

- **A. Stage syntax** (TL17, ruled: adopt as written). `work-scheduling.md` § Stage declarations and waits lists "confirm the stage syntax before accepting files". Recommended: adopt the proposal as written (`stages` list on the item, optional `stage` on a need naming the consumer).
- **B. Landing evidence for work landed before trailers** (TL18, ruled: the frozen per-repo file). Both items have stages landed without an `Item:` trailer. Recommended: one frozen file per repo, `plan/landed-before-trailers.md`, mapping each target to its landing commit; the reader checks every commit is on the first-parent mainline, and nothing is added to the file after the cutover. Alternatives: rewrite no history and count those stages as unlanded (wrong state on the map); or git notes (not pushed by default, so other checkouts miss them).

Priority labels stay open (`work-scheduling.md` § Decisions still needed). The snapshot carries no priority, so these feature files omit the field until labels are ruled.

## Acceptance

- Reader rows: each rejection names its file; a fixture with a pre-trailer landing and one trailer landing projects both as landed; a stage need on a question projects as blocked while the question is open.
- Stage 2: the preview shows both items, each landed stage done, and the TL14 and TL16 stages blocked by their questions.
