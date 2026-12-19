---
title: "Checkpoint waits: a pending wait is session state"
type: design
status: active
date: 2026-11-02
feature: checkpoint
---

# Checkpoint waits

A session can be waiting on someone: the owner's ruling, a restart, a peer's reply, a subagent it must gate. That wait is session state. A checkpoint continues unless a lane wait is pending, so a seat that is holding the whole lane does not start new work after its context is cleared. A wait on one item leaves the other items running.

Code: `extensions/lib/waits.ts` (store, sources, continuation rule, kickoff), `extensions/checkpoint.ts` (the `wait_for` tool, the surfaces). Decision: `decisions/checkpoint/003-wait-state-survives-checkpoint.md`. Tests: `tests/checkpoint-waits.test.ts`; the peer wait's rows: `agent-chat:tests/chat-behaviour/waits.test.ts`.

## The rule

`continue` unset continues unless a lane wait is pending. An item wait is listed and never stops the checkpoint (owner 2026-12-09, SL5; narrows decision `checkpoint/003` ruling 1). Explicit `true` continues, explicit `false` stops. Prompt text is never consulted: not `nextSteps`, not the last user message, not the compaction summary.

Wording alone was the defect this replaces. A seat replied RESTARTABLE, checkpointed with `continue: true`, and its 4 kB `nextSteps` never mentioned the restart, so the follow-up started new work a minute after compaction.

## Kinds

| Kind | Source | Who registers it |
|---|---|---|
| `manual` | `wait_for({ reason, kind?, blocks \| lane })` | the model itself |
| `derived` | the feature that owns the state, on demand | `subagent-async`, `chat` |

A wait is `{ id, kind, reason, since, source, scope }`. `kind` is one of `owner`, `peer`, `restart`, `subagent`, `other`.

## Scope

`scope` says what the wait stops: `{ kind: "lane" }` stops every item the session works through, `{ kind: "item", item }` stops the one item `item` names. The item is a label the seat copies from its own registry row or work-order stem; the store keeps no item registry. `WAIT_SCOPES` in `waits.ts` is the one table the kind decides from. `addManualWait` and the snapshot replay both read it.

| Kind | Allowed on a manual wait | `unscoped` (derived waits, pre-scope snapshots) |
|---|---|---|
| `owner` | item | item |
| `restart` | lane | lane |
| `subagent` | lane | lane |
| `peer` | lane, item | lane |
| `other` | lane, item | lane |

- A wait on the owner's answer is never lane-wide: an owner question suspends its item and nothing else (decision `sessions/006`; owner 2026-12-09, SL5).
- `restart` changes the whole session, and a running child or an unanswered `expectReply` gates it (decision `checkpoint/003`), so those stay lane waits.
- A derived wait takes its kind's `unscoped` scope in `pendingWaits`. A snapshot written before scopes takes it too; an `item` scope takes the wait's own `reason` as its label, the only label it carried. A snapshot whose `scope` its kind does not allow throws, naming the entry.
- The `wait_for` description states each kind's allowed scopes, built from `WAIT_SCOPES` at registration (`scopeRules`), so the text follows the table.
- A hold is not a wait. Held requests wait in the gate; `spend-pace status` says whether one is on (decision `sessions/007`).

- A **running child** is a `subagent` wait. Derived from the subagent meta registry, so a restart still sees a child that outlived its parent process. A child that ends stops being a wait without anyone clearing it. An orphaned child is not a wait: its owner is gone, nothing will deliver its result, and resuming it is work rather than waiting.
- An **unanswered `expectReply` send** is a `peer` wait. Recorded when the message is sent, and held at chatd. It ends on a reply to the asking message from anyone, a relayed reply included, or on a DM from the target to this session sent after it (`agent-chat:decisions/external-tools/015-matrix-chat-for-peers.md` rule 33). A target's post in a group room does not end it.

## Derived sources

`DECLARED_DERIVED` (`extensions/lib/waits.ts`) names every derived source and whether its state lives in the registering process. `registerWaitSource` accepts only a declared in-process id (`chat`); `registerDiskSource` accepts only a declared disk id (`subagent-async`). Each rejects the other's ids, and an undeclared id registers through neither.

`extensions/lib/derived-waits.ts` binds each disk id to its collector in `DISK_COLLECTORS`, a frozen table typed over the declared disk ids, so tsc rejects a disk source without a collector (no suite runs tsc; a row checks the key set at run time). `registerTableSource(id)` registers a disk id with the table's collector. `diskDerivedWaits({ sessionId })` runs every collector without registering anything, so a process that never loaded the source (chatd, asking about a seat) can read a seat's running children from the registry.

`diskDerivedWaits` differs from the seat's own source in two ways. It throws, naming the file or directory, on a malformed meta and on a registry directory that exists and cannot be read, because the caller decides a seat is idle on an empty answer. A missing directory is no children: the registry is under `/tmp`, which a reboot empties, so none means no subagent has spawned since boot. It also lacks the seat's pid. The seat's source adopts a child owned by its own process (`ownerPid` equal to `selfPid`, `decideRecoveryAdoption`); `diskDerivedWaits` has only a session id and adopts a child only when its `parentSessionId` equals that id. A child started before a session switch (`checkpoint_fork`, `/go`) in the same process is therefore missed: the known gap pinned by `tests/checkpoint-waits.test.ts`.

**Target ([SL13](../reviews/spend-and-lanes.md#sl13), owner 2026-12-10).** Count children of the same live seat process across session switches. A reused pid is not proof of identity. [Idle lanes](../../work-orders/WO-idle-lanes.md) stage 6 carries the registration and disk-reader changes.

`chat` stays in-process because its state is the sending process's `awaitingReply` map, which no other process can read.

## Where a manual wait is stored

`pi.appendEntry("checkpoint-wait", { waits })` writes a full snapshot of the manual waits. The store rebuilds by taking the last such entry on the branch (`SessionManager.getBranch()`).

- **Invisible to the model.** A pi `custom` entry is not part of the LLM context, so the snapshot costs no tokens and cannot be rewritten by a summarizer.
- **Survives compaction.** Compaction appends an entry; it does not remove the branch. The snapshot is still on the branch afterwards.
- **Survives a restart.** The entry is in the session file, so a new process reads it back by opening the same session.
- **Branch-aware.** Reading the last entry on the branch rather than every file entry means an abandoned branch's snapshot is not read.

Full snapshots rather than deltas: replay takes the last one, so an overwritten or lost entry costs nothing. A malformed snapshot throws, naming the entry: reading it as "nothing is pending" is the one answer that starts work.

## How a wait clears

A **manual** wait of either scope clears only through `wait_for({ clear: true })` (one by `id`, or all). No inbound message clears it — a waiting seat answers mail and goes back to waiting. That is the owner's ruling: holding mail would leave the very message that ends the wait unread.

A **derived** wait clears when its source ends: the child finishes; chatd reports the reply that ends a peer wait (`agent-chat:docs/design/chat.md` § Reply-waits).

## What the model sees

- **`wait_for` result.** Every pending wait, with the ids that clear it.
- **Checkpoint tool result.** `describePending`: `1 wait pending: peer — reply from bug-triage → not continuing`, `… → continuing (blocked items: TH167)` when only item waits are pending, and `… → continuing anyway (continue: true overrides the wait)` when the model overrode it. A model that forgot the wait learns the session is holding.
- **Kickoff prompt.** The post-compaction follow-up and a restart's injected context open with the pending waits. A lane wait reads `WAITING ON: <kind> — <reason>` (`ALSO WAITING ON` for each further one), then the rule: start nothing else, answer what arrives. An item wait reads `BLOCKED ITEM <item>: <kind> — <reason>`, then the rule: start nothing that depends on a blocked item, take the next unblocked item from the seat file and queue. When a manual wait is pending, the kickoff adds: if what you waited for has already happened, clear the wait with `wait_for({ clear: true })` and carry on; a derived wait clears itself, so a kickoff with only derived waits omits that line. A restarted seat learns at kickoff what is still pending.
- **`session_start`.** The snapshot is read from the branch and injected before the first turn's model call, as a hidden custom message. Nothing there starts a turn of its own.

The waits are resolved once, at the checkpoint call, so the tool result and the kickoff state the same thing even if a source ends while compaction runs.

## Limits

- A derived peer wait lives in the sending process. A pi restart forgets an unanswered `expectReply`; the durable kind is the manual wait. A chatd restart does not: the extension reconnects once and re-registers it.
- A Claude Code peer's answer is a DM from it, so it ends the wait whether or not it stamps a reply; one that never answers leaves the wait pending until the seat is told to continue or the process restarts.
- `checkpoint_fork` copies the source session's **manual** waits into the new session, as a real `checkpoint-wait` entry on the new branch (ruling 4), scope included, so a store over that branch replays them. Derived waits do not travel: each belongs to a process and a source, and the new session has neither.
