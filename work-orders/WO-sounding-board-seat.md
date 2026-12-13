# WO-sounding-board-seat: Jerry, a standing Astra seat charlie bounces ideas off

Status: **ready**, 2026-12-14. The owner subscribed and signed pi in; steps 1 and 2 are done. Integrator: vps-setup.

## Ruling

[sessions/009](../decisions/sessions/009-sounding-board-seat.md) (owner 2026-12-14). Its "What holds" list is the spec.

## Mechanism

1. **Model.** Done: `models.json` adds `openai/gpt-6.3-astra`, copied from 6.2's catalog entry (272k window). Remove the entry once pi's downloaded catalog lists 6.3 (`pi update --models`, then `pi --list-models gpt-6.3`). Add a compaction override only if the 220k trigger misfires at 272k.
2. **Sign-in.** Done 2026-12-14: pi's `openai` provider is signed in to the owner's ChatGPT account.
3. **Seat.** Name it `jerry` (owner 2026-12-14), with cwd at a detached worktree `~/Developer/wt/tfd-jerry` on `origin/hamster`. Its tool loadout is read-only (read, grep, find, ls, chat). It has no edit, write, bash or subagent. It refreshes its worktree to the tip before answering, through a read-only helper.
4. **Start on mail.** It relies on sessions/008's supervisor. It is not added to the permanent table.
5. **Charlie's side.** One paragraph in tfd's integrator instructions:
   - when to use the seat: design choices before recommending to the owner, and proof or invariant checks;
   - the bare-brief rule;
   - that its answers are input, not rulings.
6. **Retire `pi-oracle`.** Delete `~/.claude/skills/pi-oracle` and every pointer to it (`rg -l pi-oracle` across pi-config, tfd and `~/.claude`). Record it as a supersession note in any decision that names the oracle.

## Preparatory refactor

none: the seat reuses sessions/008's start path and pi's provider list. No mechanism is added.

## Acceptance

- A DM to `jerry` with no running seat starts it, and it answers in the thread.
- An edit, write or bash call from the seat is refused, shown by a row against its loadout.
- After retirement, `rg -l pi-oracle` finds no live pointer. History in decision records is fine.

## Prohibitions

- No Claude process is started or driven (external-tools/013).
- The seat never writes to any repo and never dispatches.
- It never answers an owner question itself.
