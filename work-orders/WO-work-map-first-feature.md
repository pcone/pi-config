# WO: the first real feature on the work map

Slug-only until dispatch (`rules/work-order-numbering.md`). Status: **stage 2 next**, 2026-12-25. The reader correction landed (agent-chat WO-2026-129, `0715b98`). Carrier: rokusho dispatches through Claude; Mira gates. Ask: owner 2026-12-24 (`$vOFGTiq8NdGEBrYiBwEdvkaXf0D9S4F6lAsS2KkFvDM`): "Start the work order conversion work please."

## Rulings this order applies

- Convert the real backlog before map filters (owner 2026-12-22, `docs/design/work-scheduling.md` § Work map delivery plan).
- Convert a whole feature at a time; a published feature includes all its confirmed items. Start with one pinned pi-config feature and validate it offline through the shared reader and the existing projection (owner 2026-12-22, same section).
- Done is derived from an `Item: <repo>:<name>` trailer on the landing commit (`WO-work-scheduling.md` point 7, owner 2026-12-18).
- The file shapes are `docs/design/work-scheduling.md` § Which file answers which question, a draft. This order settles them for the files it writes, except where an owner question below is open.

## The feature

`pi-config:no-real-timers`: tests use no real timers (owner 2026-12-14). It spans two repos and both question kinds the map reads, so it exercises the cross-repo and question paths on a feature already half landed:

- `pi-config:no-real-timers` (item): `work-orders/WO-no-real-timers-in-tests.md`. Landed: subagent lifecycle (`e0934b5`), worktree locks (`3b09a37`), and the wait-wake fixture (`f6e3d5a`). The wait-wake row 3 timer conversion is open. TL15 authorizes the background-jobs exit-file rename. The conversion waits on `pi-config:docs/reviews/tooling.md#TL16`, which asks what to report if the rename fails.
- `agent-chat:no-real-timers` (item): agent-chat `work-orders/WO-no-real-timers-in-tests.md`, stages 2a-2g′ landed, the send-ts stage waiting on `pi-config:docs/reviews/tooling.md#TL14`, the helper deletion and guard test waiting on agent-chat #52.

Before writing the files, reconcile this inventory against both timer orders and first-parent history at the selected tips.

## Stages

1. **Reader landed** (agent-chat `d7efd7d`, `WO-2026-128-work-map-reader.md`). `apps/work-map/reader.ts` reads pinned plan files, `Item:` trailers and frozen landing evidence. It validates the file grammar; `projectMap` validates references and cycles. `claims` and `gates` are empty. Both full suites passed: agent-chat 2168 pass / 7 skip / 0 fail, pi-config at `5343ba4` 2785 pass / 15 skip / 0 fail. Rows run on fixture trees, no network.
2. **Files.** Write the feature and item files for `no-real-timers` in pi-config and agent-chat, and the landing evidence for the stages already landed (see question B). Validate offline: `readPlan` on both pinned tips, then `projectMap` with the asks question store, shown in the offline preview. Record the pinned tips and the preview check in the order's record.
   - **Stopped before dispatch, 2026-12-24 (Mira): PREMISE FALSIFIED.** `readPlan` names trees from registry discovery, which lists only checkouts with `scripts/reviews_status.py`, so agent-chat's plan files cannot be read. Agent-chat `work-orders/WO-2026-129-work-map-plan-trees.md` (#70) restores explicit `{repo, dir, tip}` trees. Its changes to rows R9 and R12 are ruled (TL19, owner 2026-12-25).
   - **Resumed, 2026-12-25.** WO-2026-129 landed at agent-chat `0715b98` (full suite 2,169 / 7 / 0). `readPlan` takes `{repo, dir, tip}` trees: the caller names each repo, and discovery resolves question origins only. Stage 2 runs as written above, with that tree shape. Before dispatch, its brief reconciles the inventory against both timer orders and the first-parent line at the selected tips. Registering agent-chat as a question repo (WO-2026-130) is separate, and stage 2 does not wait on it. This stage resumes after that order lands.

Publishing the feature on the signed-in page is the next order, after the publication plan (`work-scheduling.md` § Publication plan).

## Preparatory refactor

Stage 1 shares the id, field and need checks with `projectMap`. Stage 2 adds plan facts and reuses the landed reader and projection.

## Owner questions (answered 2026-12-24, `docs/reviews/tooling.md` TL17 and TL18: "Agree on both")

- **A. Stage syntax** (TL17, ruled: adopt as written). `work-scheduling.md` § Stage declarations and waits lists "confirm the stage syntax before accepting files". Recommended: adopt the proposal as written (`stages` list on the item, optional `stage` on a need naming the consumer).
- **B. Landing evidence for work landed before trailers** (TL18, ruled: the frozen per-repo file). Both items have stages landed without an `Item:` trailer. Recommended: one frozen file per repo, `plan/landed-before-trailers.md`, mapping each target to its landing commit; the reader checks every commit is on the first-parent mainline, and nothing is added to the file after the cutover. Alternatives: rewrite no history and count those stages as unlanded (wrong state on the map); or git notes (not pushed by default, so other checkouts miss them).

Priority labels stay open (`work-scheduling.md` § Decisions still needed). The snapshot carries no priority, so these feature files omit the field until labels are ruled.

## Acceptance

- Reader rows: each rejection names its file; a fixture with a pre-trailer landing and one trailer landing projects both as landed; a stage need on a question projects as blocked while the question is open.
- Stage 2: the preview shows both items and each evidenced landing as done. The send-ts stage is blocked by TL14 and background jobs by TL16. Answered TL15 does not block the background-jobs stage. The wait-wake row 3 conversion remains unfinished.
