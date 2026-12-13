# WO-seat-supervisor — plan and chunk ledger

The order is [WO-seat-supervisor.md](WO-seat-supervisor.md), pinned by vps-setup
2026-12-13. Ruling: `decisions/sessions/008-seats-are-supervised.md` (owner
2026-12-13). This page holds the resolved policy the chunks share, and where each
chunk is. Remove it in the landing that completes the order.

## Chunks

| # | Repo | What | State |
|---|------|------|-------|
| A | agent-chat | chatd writes the wake file on a `direct` push to a down or finished pi seat; attach-only `who` and `alert` | landed `f4373a7` |
| B | pi-config | one supervisor pass, its permanent table, its timer, its tests | in flight (`pi-subagent-c7f2fd074bfa`) |

A lands first: B's pass reads the file A writes. Landed: agent-chat `f4373a7`,
full suite 1701 pass / 0 fail at that tip, re-run by the integrator. The two
attach-only verbs (`who`, `alert`) ride in it because the pass has no chat
session; its surface note is with vps-setup.

## Resolved policy

**The wake file.** `~/.cache/seat-supervisor/wake/<seat>`, empty, idempotent,
written by `classify`'s `direct` arm when the seat is a registered pi seat with a
recorded session and no live registration (down, or finished per chat.md §
Finished sessions). Never written for an online seat, a Claude seat, a subagent
or an unregistered name. `<seat>` is the recipient's roster name, the name `who`
lists and a DM addresses. The supervisor removes it once the seat is online. The
message itself is never copied: the seat's backlog on connect delivers it.

**Who the permanent table names.** Roster names. `pi-aux` is this seat, whose
roster name is `pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae` (display name
`pi-config pi`): a pi session has no path to `/`-commands, so it cannot rename
itself, and the table names it by the name chatd knows. `PERMANENT_EXTRA` holds
that string with a comment saying what it is; a permanent entry with no
registration at all is reported to the owner and never started.

**No renumbering.** The order keeps its slug. Renumbering would rewrite the
dispatch text, the ruling's carrier link and this plan for no gain, and the
numbered namespace is what `bin/pre-push` gates; sibling orders already in flight
use slugs (`WO-idle-lanes`, `WO-spend-pace`, `WO-chat-rooms`).

**Reading a seat's facts.** `who` becomes attach-only, as `quote` and
`answers` are: `statusOf` answers for a seat with no live registration from its
homeserver profile (`dev.pi.session`, `dev.pi.session_file`, `dev.pi.cwd`,
`dev.pi.kind`), and `restoreSessions` rebuilds those facts at boot, so a freshly
started chatd answers too. Chunk A carries the one-line access change and its
rows; chunk B reads those rows. No new verb, no roster file: the supervisor runs
with no chat session, so `who` behind a `hello` was the whole gap. A record of
the rejected options is in the transcript of this order: a separate `roster`
verb, a chatd-written `seats.json`, a local session-store scan, and chatd
triggering the pass itself.

**The owner alert.** The pass has no chat session, so `send`, `notify` and
`system_mail` are closed to it, and `owned.systemDm` is chatd-internal. Chunk A
lands one attach-only verb beside the `who` change: `{verb:"alert", text}` →
`owned.systemDm(owner, text)`, from `@pi-system`, empty text refused. The
supervisor uses it for every owner alert the order names; a rejection from chatd
is the alert's failure and goes to the journal, never swallowed. A short-lived
`subagent` registration is rejected: it joins `#peers` and would sit in `who` for
ever.

**The start path.** `extensions/lib/reload-seats/reload.ts`'s pane machinery is
the one pane finder. The supervisor adds no second one.

**Isolation.** Every test runs against a fake chatd and a tmux server on its own
socket, with `CHATD_SOCKET=/nonexistent/x.sock`. Nothing reads or drives the live
`main` tmux session, and no test starts, scripts or drives `claude`.

## Gates

- agent-chat: `bin/test` green on the landing tip; a pi-config landing that
  touches a file `bin/sibling-imports . pi-config` prints runs
  `bin/test-with-pi-config <pi-config worktree>`.
- pi-config: `bin/test` green on the landing tip, and
  `bin/test-with-agent-chat <agent-chat worktree>` for the pairing.
- Both shas reported to vps-setup.

## Queued behind this order

- agent-chat `work-orders/WO-owner-tag-split.md` (`3850ece`, owner OK 2026-12-13;
  dispatched by vps-setup): chatd splits an owner-bound send at a `noticed:` or
  `deviation:` paragraph. Starts when the supervisor lands; same rules (bare
  review briefs, fake chatd, no `claude`).
- pi-config `work-orders/WO-jerry-spend.md` (vps-setup, owner-ruled 2026-12-14;
  after `WO-owner-tag-split`): a calibrated `openai` plan row in spend-pace and
  the footer; its preparatory refactor replaces the literal `opencode-go` checks
  with a plan table. No hold on `openai` requests, and no calls to
  chatgpt.com/backend-api. Report the sha to vps-setup.
- pi-config `work-orders/WO-pi-background-jobs.md` (owner-approved 2026-12-14;
  ahead of `WO-owner-tag-split` and `WO-jerry-spend`): a jobs extension with
  `bash_background` and `job_output`, plus a completion wake, so seats stop
  blocking on suites. Read the order on main before dispatch; it is not written
  yet here.
