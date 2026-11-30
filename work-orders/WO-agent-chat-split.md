# WO: move chat and the shared question tools into their own repo

Slug-only until dispatch (`rules/work-order-numbering.md`). Runs before the owner asks plan (`WO-chat-rooms.md` § Owner asks plan), so that plan's shared script moves once.

## Ruling (owner, 2026-11-30, in the terminal)

Asked where the shared question-list script should live (pi-config or tfd), the owner answered: "can we put the chat stuff in a separate repo? only necessary project specific hooks etc should be in pi-config or tfd".

Then four questions, each offered with a recommendation and each answered with it:
- **Scope:** "Chat + shared question tools". chatd, the pi chat extension, their tests, design doc and work orders, the shared question-list script, and the status-bar question count. pi-config and tfd keep their question folders and the hooks that load the shared code.
- **Repo:** "Private GitHub, pcone/agent-chat", cloned at `~/Developer/agent-chat`.
- **History:** "Keep history". The moved paths keep their commits.
- **Order:** "Split first". The owner asks plan is built in the new repo afterwards.

## Facts from the spike (2026-11-30, pi-config `ede491a`, tfd-charlie checkout)

- **Chat in pi-config:**
  - `apps/chatd/`, including `chatd.service`.
  - `extensions/chat/` (with `model-error-mail.ts`).
  - `extensions/owner-asks/`.
  - `docs/design/chat.md`, `docs/design/model-error-mail.md`.
  - `tests/chatd/`, `tests/chat-behaviour/`, `tests/chat-smoke.ts`, and test helpers `chatd.ts`, `chatd-entry.ts` and `tuwunel.ts`.
  - The chat work orders, decision `external-tools/015`, and `bin/setup`'s Tuwunel and chatd sections.
- **Coupling the split must resolve:**
  - `extensions/chat/index.ts` imports `extensions/lib/waits.ts` (checkpoint waits) and `extensions/subagent-async/rpc.ts` (`subagentDepth`).
  - `extensions/owner-asks/lib.ts` imports `extensions/lib/git-fetch.ts` and `git-run.ts`.
  - pi-config tests outside the chat folders exercise chat, for example `tests/subagent-owner-asks-gate.test.ts` and the chat rows in `tests/checkpoint-waits.test.ts`.
  - `settings.json` loads `extensions/chat/index.ts`.
- **Outside the repo:** the Claude hooks in `~/.claude/settings.json` call `pi-config/apps/chatd/cli.ts`. Sessions never edit that file, so the owner changes the paths. The installed `chatd.service` unit runs from the pi-config checkout.
- **tfd's question tools:** `scripts/reviews_status.py` (199 lines), `reviews_table.py` (549) and `carriers.py`. tfd's `docs_validate.py` builds on `reviews_table` (`parse_items`, the state sets). `carriers.py` resolves tfd's carrier links (work orders, the structure-trend register).

## Plan

To be written by the planning pass: the file map (what moves, what stays as a hook), how the coupling above is cut, the cut-over order that keeps chat working throughout, and the tfd side.
