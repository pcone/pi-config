# WO: chat test suite review, runtime first

Asked by the owner on 2026-11-29 over Matrix: "can you schedule a review of our test suite for this at an appropriate point, especially focusing on runtime". Slug-only until dispatch (`rules/work-order-numbering.md`).

## When

Next after `WO-peers-membership.md` lands, and before `WO-seat-names.md` and `WO-chat-rooms.md` add more rows. It absorbs the S4 preparatory item in `WO-matrix-bridge.md`, the shared test server (WO-2026-107 § Landing rulings).

## Scope

The chat tests: `tests/chatd/`, `tests/chat-behaviour/`, `tests/chat-smoke.ts` (manual), and the chat rows in `tests/checkpoint-waits.test.ts` and `tests/subagent-abnormal-stop.test.ts`.

1. **Measure.** Record per-file wall time and process spawns in a full run, and the chat files' share of the whole suite. Before WO-2026-107 the suite took 244 s, and 281 s after it.
2. **Review for runtime.** Look at:
   - homeserver starts per file, and whether one Tuwunel server can be shared across the run;
   - fixed sleeps and long timeouts;
   - rows that poll where an event would do;
   - duplicate setup;
   - rows that pin the same behaviour twice.
3. **Review for soundness.** Look at:
   - port races (`tests/helpers/tuwunel.ts` `freePort`);
   - wall-clock dependence;
   - rows that hold either way.
4. **Report.** Each finding with its measured cost and a proposed fix, ordered by seconds saved. Fixes are a follow-up landing behind the same rows, which keeps behaviour unchanged.

## Acceptance

A report under `docs/investigations/`, with before figures taken at the tip it reviews. The owner then picks which fixes to land.
