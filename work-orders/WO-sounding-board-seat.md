# WO-sounding-board-seat: a standing Astra seat charlie bounces ideas off

Status: **blocked** on the owner subscribing to ChatGPT Plus. 2026-12-14. Integrator: vps-setup.

## Ruling

[sessions/009](../decisions/sessions/009-sounding-board-seat.md) (owner 2026-12-14). Its "What holds" list is the spec.

## Mechanism

1. **Model.** Add `gpt-6.3-astra` under `openai-codex` in `~/.pi/agent/models-store.json`. pi's bundled list ends at `gpt-6.2-astra`; follow how Hy4 was added (model-tiers/006). The window is 272k. Add a compaction override only if the 220k trigger misfires at that window.
2. **Sign-in.** The owner signs pi in to his ChatGPT account (`/login`, openai-codex) once. No agent sees the token.
3. **Seat.** Name it `sounding-board`, with cwd at a detached worktree `~/Developer/wt/tfd-sounding-board` on `origin/hamster`. Its tool loadout is read-only (read, grep, find, ls, chat). It has no edit, write, bash or subagent. It refreshes its worktree to the tip before answering, through a read-only helper.
4. **Start on mail.** It relies on sessions/008's supervisor. It is not added to the permanent table.
5. **Charlie's side.** One paragraph in tfd's integrator instructions:
   - when to use the seat: design choices before recommending to the owner, and proof or invariant checks;
   - the bare-brief rule;
   - that its answers are input, not rulings.
6. **Retire `pi-oracle`.** Delete `~/.claude/skills/pi-oracle` and every pointer to it (`rg -l pi-oracle` across pi-config, tfd and `~/.claude`). Record it as a supersession note in any decision that names the oracle.

## Preparatory refactor

none: the seat reuses sessions/008's start path and pi's provider list. No mechanism is added.

## Acceptance

- A DM to `sounding-board` with no running seat starts it, and it answers in the thread.
- An edit, write or bash call from the seat is refused, shown by a row against its loadout.
- After retirement, `rg -l pi-oracle` finds no live pointer. History in decision records is fine.

## Prohibitions

- No Claude process is started or driven (external-tools/013).
- The seat never writes to any repo and never dispatches.
- It never answers an owner question itself.
