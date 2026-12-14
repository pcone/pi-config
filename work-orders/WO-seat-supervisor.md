# WO-seat-supervisor — keep permanent seats up, start any named pi seat on mail, alert when a seat cannot start

Status: **landed**, 2026-12-14. Integrator: vps-setup. agent-chat `f4373a7` (wake write, attach-only `who` and `alert`), pi-config `e3c4def` (the pass, the permanent table, the timer, the rows). The timer's units are installed by `bin/setup` and enabled there; on this box they stay unarmed until chatd runs `f4373a7`.

## Ruling

[sessions/008](../decisions/sessions/008-seats-are-supervised.md) (owner 2026-12-13):
- Permanent seats are restarted when down.
- Every other named pi seat starts when chatd holds an undelivered DM for it. This is general, never a list of project seats.
- A seat that cannot start alerts the owner loudly and repeatedly.
- Claude seats alert only.

## Mechanism

1. **One home for "permanent".** Permanent seats are named in `extensions/lib/triage-seats.ts`, derived from `LANES` and `TRIAGE_SEATS` plus a `PERMANENT_EXTRA` entry for `pi-aux`. It is never a second copy of those tables.
2. **Where a seat comes from.** A seat's session id, session file and cwd come from its chatd registration (the puppet profile `who` prints) and the session file's header. Nothing else holds them.
3. **One idempotent pass, every 2 minutes and at boot,** from a systemd user timer like `reaper.timer`. For each permanent seat and each named pi seat with undelivered DM mail:
   - **Online** (registered with a live pid): nothing.
   - **Down:** ensure a tmux window `main:<seat>` exists, with a shell in the seat's cwd, and start `pi --session <id>` in it. A window whose pane already runs pi is never started twice.
   - **Started but not online within 3 minutes, or the start failed:** DM the owner with the seat, the command and the error, then again every 30 minutes until it is online.
   - **On-mail start:** one line to the owner, "<seat> was down, starting it".
   - **Claude seat down** (`vps-setup`, `charlie`): DM the owner to start it. Never launch it.
4. **State the pass needs** (alert times, start times) lives in one file under `~/.cache/seat-supervisor/`. The pass recomputes everything else from chatd and tmux each run, so a lost state file costs at most a repeated alert.

## Pinned before dispatch

- **Pinned (vps-setup, 2026-12-13): chatd marks the wake.** chatd's `classify` already decides a `direct` push. When it decides one for a registered pi seat with no live registration, chatd writes `~/.cache/seat-supervisor/wake/<seat>`, an empty file, idempotent. The supervisor starts seats with a wake file and removes the file once the seat is online. The seat's backlog on connect (chat.md § Backlog on connect) delivers the DM, so no message is copied. This is an agent-chat change, landed first, with its own row (a DM to an offline fixture seat writes the file; to an online seat, nothing).
- **Ruled (owner 2026-12-13, sessions/008): a finished seat starts on mail too.** A DM to a seat chatd has finished (chat.md § Finished sessions) writes its wake file like any other. The started seat registers again and rejoins its rooms through the normal hello. Add a row: a DM to a finished fixture seat writes the wake.

## Preparatory refactor

`reload-pi-seats` and `extensions/lib/reload-seats/reload.ts` already find seat panes and drive them (`paneState`). The supervisor's start uses that module. It never adds a second pane finder.

## Acceptance

- A permanent seat killed by pid is online again within 5 minutes, on its own session id.
- A named non-permanent pi seat that is down, sent a DM, is online within 5 minutes, and the owner gets the start line. With no DM, it stays down.
- A seat whose start fails (an unreadable session file, in a fixture) yields an owner DM naming it, and a second one 30 minutes later.
- Two passes run back to back start one process.
- A down Claude seat yields an owner DM and no process start.
- Tests run against a fake chatd and a tmux server on their own socket. They never touch the live chatd (`CHATD_SOCKET`) or the `main` tmux session.

## Prohibitions

- Never launch a Claude process.
- No hard-coded list of project seats.
- Never kill or restart a seat that is online.
