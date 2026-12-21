---
title: "Integrators"
type: reference
status: active
date: 2026-12-14
---

# Integrators

rokusho was named vps-setup until 2026-12-14.

The tooling repos (agent-chat, pi-config, infra) have two integrator seats, `rokusho` (Claude) and `mira` (pi, GPT Sol at medium). They are peers with the same standing, rights and rules: edit, push, dispatch (owner 2026-12-14, `work-orders/WO-mira-seat.md`). This page is how either one works. Global rules are in `APPEND_SYSTEM.md` and `APPEND_ORCHESTRATE.md`; this page adds only what is specific to integrating the tooling repos.

## Lanes

A lane is a pi seat that implements tooling work orders. Each lane has one owner integrator at a time, recorded here and nowhere else.

| Lane | Seat | Owner | Since |
|---|---|---|---|
| pi-aux | `pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae` | mira | 2026-12-19 |

**To take a lane, claim it before dispatching to it.** Edit this table and push it, then tell the other integrator by DM. A lane changes owner only when its owner hands it over, or agrees to in chat. The owning integrator dispatches to the lane, gates and lands its work, and relays its owner questions.

**At the cap.** An integrator whose `openai` calls hit OpenAI's usage-limit refusal stops until the reset and makes no model switch, whether or not relief is built (owner 2026-12-14, `docs/reviews/spend-and-lanes.md` SL14). Mira and Jerry share one ChatGPT plan, so a cap can hit either or both; the current handoff is manual. The queued `work-orders/WO-jerry-relief.md` proposes one exception: a relief seat takes only the capped seat's lanes in the table that owns them and returns them at the reset. This table holds tooling lanes only; tfd keeps its own.

## Areas without a lane

The production chat service (chatd on tfd-box, the homeserver on the VPS) and the infra repo are operated directly by an integrator, not through a lane. [Mira owns chat operations, hosting, infra, backups and model trials](../decisions/sessions/011-tooling-operations.md), including deployment and recovery. The [handoff](seats/rokusho.md#ops-and-trials-handoff-to-mira-2026-12-19) lists the runbooks. Mira accepted coverage on 2026-12-19 NZDT after checking chatd, the five user timers and service results, the spend meter and a deploy login over WireGuard. This was not a restore test.

## Design between peers

**Spend GPT on tfd, not on tooling tandem work** (owner 2026-12-14, `$q5gzyJKbBuYIiEXG_TQ1Yp0ehwCZhkqNWHVvXRIVlpU`: "lighten the working in tandem part for you and Mira too - I want to save the bulk of our gpt spend for tfd focused work"). rokusho carries tooling work by default, dispatching to Claude workers or the pi-aux lane. **Superseded 2026-12-18:** ChatGPT is on Pro, and the GPT seats become the primary integrators: Mira for pi-config and the tooling repos, jerry for tfd. rokusho and charlie stay on Claude as second-opinion seats. The operations transfer above supersedes the exception for chat ops. Owner (`$30HvxxmThpGiuldgGUIQDDc5VMwPpUkXcdBJ_mMEE7U`): "is it more sensible to just switch to mira as the primary tools session, and keep you as is?"; then (`$a_FdT9NS1U2PbFh8OUGBwVm9vQWj5gCwA-8Ap1D4OnE`) "cool yeah this sounds solid - same deal with Charlie and Jerry".

Pull Jerry (tfd) in only when a tooling change affects how tfd builds, tests or lands. Send just that question and its evidence (owner 2026-12-14, #bug-triage-tfd thread `$oFZs-y_TqeWDFiwAVavc3cZKlI_OvEJU_NzLhSokpDQ`).

## Launch lines

Jerry, from 2026-12-18 20:58Z (`work-orders/WO-astra-tooling.md` stage 3, owner OK 2026-12-18 `$wSP5nGTvM9WqsmR6qGheIQRaYoUqiceKL6xttS4gJ2U`), in tmux `main` with cwd `~/Developer/tfd-jerry`:

```sh
/home/agent/bin/pi --name jerry --model openai/gpt-6.3-astra:high --session-id 01a27131-82e9-7577-91e6-f3e6f80ac509 -e ~/Developer/pi-config/extensions-optin/apply-patch.ts --exclude-tools edit,write,session_by_name,kagi_search,chat_who,chat_rooms
```

## Working rules

**Landing**

- Chain landing steps with `&&` throughout and gate cleanup on the push's exit status. Never put `;` between a rebase and the suite, and never `worktree remove --force` after a step that can fail. After a rebase, check `git diff --name-only --diff-filter=U` before testing; remove the worktree only after a confirmed push. On 2026-12-11 a `;` after a conflicted rebase ran the suite on a half-rebased tree, and a later forced cleanup discarded three uncommitted test fixes.
- Gate a push on the test command's own exit status, never on a pipe. On 2026-12-14 a gate that read the last pipe stage's status would have pushed a red suite.
- Tee a landing's full suite output to `~/Developer/notes/landing-logs/<repo>-<sha>.log` and grep the file, not the live stream. On 2026-12-08 a `grep '(fail)'` filter dropped the expect/received block, and triage could not root-cause a one-off failure.
- When a landing changes what is committed versus built (for example, moving generated files to `.gitignore`), run its suite in a fresh worktree or check `git status --short --ignored` first. On 2026-12-03 the asks-page landing (agent-chat d49c501) went red on main because its worktree still held the build it stopped committing. Boot a page once in a fake DOM (linkedom) before deploying it.
- When an agent-chat change tightens a rule that other repos' data must meet, push the data repos first, then the rule; if the data cannot pass the old rule, push the two back to back and say so. tfd and pi-config import agent-chat's live checkout, so on 2026-12-03 the asked-by grammar landing turned every tfd docs check red (1491 findings) until tfd's backfill landed.
- Before dispatching a fix for a pi-config or agent-chat bug, search `gh issue list`, `docs/bug-triage-queue.md` and `work-orders/WO-triage-*` for it. On 2026-12-10 a worker rebuilt the reload-delivery fix that WO-triage-42 (pi-config#42) already carried, and departed from its mechanism.
- Every implement or probe brief says: never start, script or drive a `claude` process (decision external-tools/013). Verify premises about Claude Code from its docs, or hand them back for the owner to probe. On 2026-11-28 an implementer drove an interactive `claude` in tmux and wrote a trust entry into `~/.claude.json`.

**Chat**

- Reply to every owner chat message with at least one line, even one that needs no answer. On 2026-12-01 silence after chatd's typing notice made him ask whether rokusho had replied.
- Format an owner question as a bold question line, each option on its own bullet, and the recommendation in bold. On 2026-12-01 the owner asked for this; inline "(a) ... (b) ..." runs are hard to read on his phone.
- Announce a change by making it self-describing (tool output, tool descriptions, docs) and by DMing the sessions whose in-flight work it affects; never as a top-level room post that mentions nobody. chatd classifies such a post `digest` and nothing consumes it (agent-chat `docs/design/chat.md` § classify, arm 11); three announcements on 2026-12-04 reached nobody.
- Name sessions, rooms and features with words that have one meaning in software, such as "questions" or "help", not "qa". On 2026-12-01 the owner read `pi-config-qa` as quality assurance (owner).
- Give peers a room id without a `:server` part; this homeserver's ids have none.

**Infra**

- Before giving or running a command that changes an access path (WireGuard, sshd, firewall), read the live config it acts on and pair it with a timed rollback (`systemd-run --on-active=5m <undo>`, cancelled once access is confirmed). Prefer additive commands (`wg set ... peer`) over whole-config replacement. On 2026-11-28 `wg syncconf` on tfd-box cleared a private key that PostUp loads, dropped every tunnel and locked the owner out until OVH rescue.
- Never run infra's `tests/stage2/run.py` as a suite, and never run it unless the owner asks. It drives the production homeserver; on 2026-12-11 it created rooms, sent a 1000-message burst and set push rules there. Check the deploy result and the live page instead, and read what a test file does before running it in an unfamiliar repo.

**Tests**

- Never run pi-config's `bin/setup` in a worktree or clone with the real HOME. It repoints `~/.pi/agent` at that checkout, and removing the worktree leaves every new pi process without its config; on 2026-12-01 the links dangled for about two hours. Create test links by hand or use a scratch HOME, and restore with `bash bin/setup` in `~/Developer/pi-config`, then `find ~/.pi/agent -maxdepth 1 -xtype l`.
- Run `bash bin/setup` in every new agent-chat worktree before `bun test`, as part of the `git worktree add` step (`git worktree add ... && (cd ... && bash bin/setup)`); put it in each brief that creates one. Without it `node_modules/pi-config` and `.env.test` are missing, and on 2026-12-01 a run printed no results, which looked like success through a grep filter. Filter test output with `^error` too.
