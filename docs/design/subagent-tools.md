# Subagent tools

`extensions/subagent-async/index.ts` runs non-blocking subagents over pi's RPC mode. It registers the tools below, `/subagents` (progress), `/watch <id>` (live log viewer) and the external viewer `watch-session`. `extensions/subagent/` is the original synchronous extension, disabled and kept for reference.

## The child

- A child forks from HEAD, not the working tree. Commit what it needs before delegating.
- The session id the spawn prints is the child's real pi session id (the spawn passes `--session-id`). It is searchable in `/resume` and joinable from a terminal with `pi --session <id>`.
- The session id is also the child's chat name. `chat_send` to it injects a user message and its reply comes back automatically. It receives only DMs and @mentions of it (015/30).
- `PI_PEER_NAME` is always set to the session id. An inherited value would make sibling children collide on one chat account.
- The child gets the shared global prompt (`APPEND_SYSTEM.md`) through an extra `--append-system-prompt`, because passing the agent body suppresses pi's own append-system-prompt discovery (`decisions/subagents/025-global-append-for-subagents.md`). An `orchestrator` child also gets `APPEND_ORCHESTRATE.md` as a second one, right after the global prompt.

## `subagent(agent, task, cwd?, inheritParentModel?, model?, isolate?, carryUncommitted?, baseRef?, review_policy?, workOrderPath?, silenceTimeoutMs?)`

Spawns a child in the background.

- `workOrderPath` makes the referenced work order's `review_policy` the single source of truth for the review gate (decision 014). The spawn is refused when the order is missing or unreadable in the parent checkout, or when the tree the child would run in does not hold that same content: a `baseRef` that predates the order, or holds an older copy (decision 058).
- `inheritParentModel` runs the child on the caller's active model instead of the agent's own, as an explicit per-spawn choice (decision 020). The `orchestrator` agent always inherits the caller's model and keeps its own `:level` suffix whatever the flag says (decision 031).
- `model` (`provider/id[:level]`) runs the child on that model, only when the agent's `allowedModels` frontmatter lists its id. A `:level` on `model` wins; otherwise the seat's level applies. The call is an error when the id is unlisted or when `inheritParentModel` is also set (decision 054).
- `silenceTimeoutMs` auto-kills a child that makes no progress (no tool calls and no assistant messages) for that many milliseconds. The default is 30 min; `0` or a negative value disables the auto-kill. The session stays resumable with `subagent_resume` (decision 015).

## Review completion and handoff

**Rule.** A gated implementation needs delivered, approving verdicts from both required reviewers. A launch, a missing report, a timeout or a rejection does not authorize completion. Resolve notes under [the implementer's verdict rules](../../agents/implement.md#verdict-handling). A plan review satisfies neither requirement and spends no review budget.

**Stop report.** A recognized stop needs no reviewers, so the review gate does not prompt for them. A stop is one top-level `**status:**` line under a top-level `**Completion Report**` line, with the value `partial` or `blocked`, optionally followed by ` — <suffix>`. A missing, duplicate, unknown or quoted or fenced status keeps the gate. Owner-asks still checks a stop. Delivering a stop records the stop; it is not approval and authorizes no landing. Tracker reads, delivery and verdicts are unchanged here ([#85](https://github.com/pcone/pi-config/issues/85)).

**Manual gate.** Check the reports themselves. `subagent_review_status` reports spawns, not delivery ([#85](https://github.com/pcone/pi-config/issues/85)). Count review rounds on the work order, across implementers. A different implementer is not a fresh budget.

After three unsuccessful rounds, stop. Send the integrator the branch tip, what changed, the findings the reviewers kept raising and what remains open. Exhaustion is a handoff, not approval. The [handoff order](../../work-orders/WO-review-exhaustion-handoff.md) carries automated enforcement.

**Restart.** The GPT integrator replans. Go work restarts with a revised brief and fresh budget on the fallback route: DeepSeek V4.1 Flash implements; an Opus worker reviews, run by a Claude seat that relays its findings ([model-tiers/010](../../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md)). If GPT is held, the work waits. If the restart exhausts review, replan or ask the owner. Claude seats give second opinions and help plan; they do not take over implementation ([059, amended 2026-12-19](../../decisions/subagents/059-review-exhaustion-is-a-finished-state.md)).

## The other tools

| Tool | Does |
|---|---|
| `subagent_status(session_id)` | Reports progress of a running child. |
| `subagent_steer(session_id, message)` | Injects a steering message into a running child. |
| `subagent_stop(session_id, final_message?)` | Tells a running child to wrap up and return. |
| `subagent_kill(session_id)` | Terminates the child's `pi` process: SIGTERM, then SIGKILL after 5 s. |

Use `subagent_kill` when `subagent_stop` cannot recover the child: RPC stdin not read, a deadlock, an infinite loop, a blocked provider call. It is destructive; prefer `subagent_stop` when the child responds. The result arrives as a user message with a `[Killed via subagent_kill ...]` marker.
