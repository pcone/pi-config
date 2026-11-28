# WO: chat test suite review, runtime first

Asked by the owner on 2026-11-29 over Matrix: "can you schedule a review of our test suite for this at an appropriate point, especially focusing on runtime". Slug-only until dispatch (`rules/work-order-numbering.md`).

## When

After `WO-chat-rooms.md` lands, once the chat is set up (owner 2026-11-29: "yeah I want to wait until everything is set up before we do that"). It absorbs the S4 preparatory item in `WO-matrix-bridge.md`, the shared test server (WO-2026-107 § Landing rulings).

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
4. **Report and land.** Each finding goes in the report with its measured cost and a proposed fix, ordered by seconds saved. Obvious fixes land in this order, behind the same rows with behaviour unchanged: a change that keeps every row's assertions, removes no row, and changes no product code beyond test seams. The rest wait for the owner.

## Acceptance

A report under `docs/investigations/`, with before and after figures taken at the tips it reviews and lands. Landed fixes are marked in it; the others are listed for the owner.

## Answered (owner, 2026-11-29, over Matrix)

- **What lands without a ruling:** "just land whatever fixes seem obvious - I will rule on the rest when I'm online again". The recorder reads "obvious" as the bar in step 4.
- **Test runs until this order lands** (owner 2026-11-29; *superseded the same day by APPEND_SYSTEM § Testing, which makes it the standing rule*): asked to "skip test runs where you can just to speed things up, we can run them once later", then offered A, one full run before each push with the extra runs dropped, or B, no suite before push: "A is good". Recorder's reading: for the chat orders before this one, builders run only the rows their change touches, reviewers do not repeat the suite, docs-only commits run no tests, and the landing session runs the full suite once on the tip it pushes.
