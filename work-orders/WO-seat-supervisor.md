# WO-seat-supervisor — keep permanent seats up, start any named pi seat on mail, alert when a seat cannot start

Status: **draft**, 2026-12-13. Integrator: vps-setup.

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

## Questions to pin before dispatch

- Does chatd expose "undelivered DM for seat X", or does it need a query? If it needs one, it is an agent-chat change, landed first.
- A seat that ended by `/quit` is a finished puppet (agent-chat chat.md § Finished sessions). Does a DM to it still count as undelivered mail? Carry it as an owner question if the answer is not already in the design.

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
