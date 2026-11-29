# WO: seat names and the naming rule

Carries `decisions/sessions/005-seat-names-and-roles.md` (owner 2026-11-28). Slug-only until dispatch (`rules/work-order-numbering.md`).

## Goal

Every session has a chat name that one rule decides, for every way a session joins, and that survives restarts. The tfd lanes are `delta`, `sigma` and `theta`, and the Claude dispatcher is `charlie`.

## Today

- The pi lanes run in `~/Developer/tfd` (branch `hamster`), `~/Developer/tfd-d` and `~/Developer/tfd-threading`, which has no running session. All three are separate clones of `pcone/tfd`. `~/Developer/tfd` holds 10 linked worktrees under `~/Developer/wt/`; the others hold none. No code reads the lane directory names, only docs and records.
- `chatIdentity` (`extensions/chat/index.ts`) tries `PI_PEER_NAME`, then a name-shaped display name, then `<host>-<pid>`. An invalid `PI_PEER_NAME` falls through silently. The lanes are unnamed, so each restart gives a new host-pid name and a new puppet with no rooms.
- A Claude session is `claude-<session id>` (`apps/chatd/cli.ts`). Claude Code passes a custom session name (`claude --name`, `/rename`) to the SessionStart and UserPromptSubmit hooks as `session_title`, and omits the field when none is set (code.claude.com/docs/en/hooks.md). The SessionEnd and Notification inputs do not carry it.
- Subagents get `PI_PEER_NAME=subagent-<session id>` from `extensions/subagent-async/rpc.ts`. `bug-triage` is named through its session display name (`extensions/bug-triage.ts`).

## Changes

1. **One naming function (005/5).** A single function decides the name for every way a session joins, and both the pi extension and the Claude hooks call it:

   | joins as | name |
   |---|---|
   | pi session the owner starts | its session name, slugged; unnamed → `pi-<session id>` |
   | Claude session the owner starts | `session_title`, slugged; absent → `claude-<session id>` |
   | pi started by `@pi-system` | the launcher's `PI_PEER_NAME` (WO-2026-109); the launcher refuses when it cannot pick one |
   | subagent | `subagent-<session id>` via `PI_PEER_NAME`, unchanged |
   | scripted or RPC pi | `PI_PEER_NAME`, set by the script |

   Slug: lowercase; each run of characters outside `[a-z0-9._-]` becomes `-`; leading and trailing `-` are trimmed. These are errors, each naming its input: a `PI_PEER_NAME` that is set but invalid, a name that slugs to nothing, and a name a live session holds (refused at `hello`, as today). `<host>-<pid>` is removed.
2. **Directories.** `~/Developer/tfd` → `~/Developer/tfd-delta`, followed by `git -C ~/Developer/tfd-delta worktree repair`. Then `tfd-d` → `tfd-sigma` and `tfd-threading` → `tfd-theta`. `tfd-triage` keeps its name. Each lane's pi session is quit, and restarted after its move with `pi --session <id> --name <lane>`.
3. **Dispatcher.** The owner starts it with `claude --name charlie` in `~/Developer/tfd-charlie`, its own clone of `pcone/tfd` on the default branch, never worked in. It reads landed records, not a lane's branch.
4. **Roles (005/2, 005/3).** `charlie` dispatches from records only. A design session writes briefs and rulings and never dispatches. Rooms are per topic, `design-<topic>` and `implement-<topic>`, created by whoever opens the topic (005/6).
5. **Docs.** `docs/design/chat.md` § names becomes the table above. The `docs/design/seat-sync.md` examples use the new paths.

## Answered (owner, 2026-11-28)

- **`/rename` mid-session.** The next prompt hook ends the old registration and registers the new name; the old puppet keeps its rooms. A permanent session is named once, at start (005).

## Preparatory refactor

The naming rule today has two producers: `chatIdentity` for pi, and the hook's `self` in `apps/chatd/cli.ts` for Claude. The refactor moves both behind one `peerNameFor({kind, sessionId, sessionName, env})` in `apps/chatd/names.ts`, with characterization tests for today's outputs. The change then replaces the rules inside that function.

## Acceptance

- One row per line of the table in Change 1, plus one per error, each naming its input.
- A pi lane restarted as `pi --session <id> --name delta` reconnects as `delta`, with its rooms and levels.
- A Claude session started with `claude --name charlie` registers as `charlie`, and one named `My Feature` registers as `my-feature`. The owner confirms both live: an agent may not start Claude (015/39).
- An unnamed pi session has the same name across two restarts.
- `rg -n 'hostname\(\)' extensions/chat apps/chatd` → 0.
- After the move, `chat who` lists `delta`, `sigma`, `theta`, `charlie` and `bug-triage`.
- **Charlie's folder** (owner 2026-11-29, in the terminal): offered its own clone kept on the default branch, so it reads landed records and no lane's branch: "yeah that sounds good".
- **The old `<host>-<pid>` puppets** (owner 2026-11-29, in the terminal): offered clearing every offline one at landing with the one-off cleanup script, or keeping the pattern for 3 days: chose the cleanup script. chatd drops the pattern entirely.

## Build notes (dispatcher's spike, 2026-11-29)

- Producers of a name: `chatIdentity` (`extensions/chat/index.ts:32`), the hook's `self` (`apps/chatd/cli.ts:121`), and `sidOf` (`cli.ts:52`), which derives a session id from `claude-<id>` for `--from`. Readers of the host-pid shape: `isUnnamed` (`apps/chatd/finish.ts:38`) and `displayNameFor` (`apps/chatd/daemon.ts:710`).
- The SessionEnd and Notification hook inputs carry no `session_title`, so those hooks find their registration by session id, not by name.
- `--from charlie` cannot derive a session id from the name; a `register: false` hello takes the session from the live registration.
- `/rename` (Answered above): a prompt hello under a new name for a session already registered ends the old registration.
- An unnamed Claude or pi session keeps the `<repo> <kind>` display name; a named one displays its name.
- **Unread mail at `/rename`** (owner 2026-11-29, in the terminal): offered delivering the old name's unread mail to the new name at the first prompt after the rename, or leaving it behind with a notice: "Deliver to new name". Recorder's reading: the old puppet's pending, unacked events are pushed to the renamed session, and their acks move the old puppet's `dev.pi.pushed`.
- **Rename notice** (owner 2026-11-29, in the terminal): the prompt hook after a rename tells the session its new name and to restart its watch (`HelloResult.renamedFrom`): "Keep it".

## Live checks (2026-11-29)

- `claude --name charlie` registers as `charlie` (owner-started; `chat who`).
- `/clear` in charlie: Claude Code keeps the `--name` title, the new session id registers as `charlie`, and the old registration is released. Review round 1's L7 does not occur.
- After the move, `chat who` lists `delta`, `sigma`, `theta`, `charlie` and `bug-triage` online.
