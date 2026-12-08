# Seat: bug-triage-tools

Triage seat for agent-chat and pi-config. Room `#bug-triage-tools`. Launch `pi --name bug-triage-tools` in tmux `main:tools-triage`, cwd `~/Developer/tools-triage`. Repos, mainlines and clones come from `extensions/lib/triage-seats.ts`, and the role's seat section prints them.

## Pins on the mainline

A pin is `it.failing` until its fix lands, or it stays on the issue's branch. A red row on the mainline blocks every landing in agent-chat and pi-config, and pi-config runs agent-chat's suite (vps-setup, 2026-12-08, agent-chat `108e036`). When the fix lands, turn the row into `it`.

## Open items

None yet. At the cutover, `bug-triage`'s tools items with no fix branch move here. An item with a fix branch stays with `bug-triage-tfd` until it lands (owner Q2 (b), 2026-12-01).
