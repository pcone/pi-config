# WO-append-system-split: core and orchestration instructions, trimmed, with a size ceiling

**Ruling** (owner 2026-12-08, `$aWFy8Zx2HP9W6xZbZV4PO2kGVPke42ZH-g9z29mfTgQ`: "Yeah agree on all three", to vps-setup's proposal `(a) split by who needs it, (b) a wording trim pass, (c) a size ceiling`).

**Holding now:** done. Stage 1 split the files; stage 2 trimmed 1.0% (38,347 → 37,955 bytes), not the expected 15–20%, because the files already meet the house style; stage 3 caps each file at its post-trim size plus 10% (`tests/append-size.test.ts`).

**Stage 2 scope** (owner 2026-12-08, `$-RyeMEdwK252tTx-zFe_qBGKU8Bl3wVStRNILC-YkDA`: "Recommended sounds good", to the recommendation to keep the light trim rather than cut each rule's one-line reason and the example lists for about 15% more).

## Why

`APPEND_SYSTEM.md` is 38 KB, about 9.5k tokens, in every pi session and subagent on every turn, and in every Claude Code session through `~/.claude/CLAUDE.md`. Long instruction files lower per-instruction adherence. Most subagents implement or review, and a third of the file is about dispatching work, group discussion and the question registry, which they never do.

## Design

Two files:
- `APPEND_SYSTEM.md`, the core, which every session loads: who rules (minus registry mechanics), documentation, decision records, testing, behavioural constraints, spec authority and stop-reports, scratch locations, PDFs, sessions, the turn-cap rule a subagent sees.
- `APPEND_ORCHESTRATE.md`, which only orchestrating sessions load: the question registry's 3-turn rule and its trace-first framing; peers (answer where tagged, status updates for the owner, group discussion budget); subagent dispatch (waits on the brief, record resolutions, checklist pointer, parallel dispatch, nesting cap, reviewer correlation, spend-pace hold handling); landing mechanics (keep the remote current, first-parent line, land code apart from docs, the structure-trend register).

An orchestrating session is a top-level session (`PI_SUBAGENT_DEPTH` 0, or Claude Code) or a subagent spawned in the `orchestrator` role. Loading:
- top-level pi: an extension appends `APPEND_ORCHESTRATE.md` after the shared append section, the way `extensions/append-system-local.ts` places its fragment. Generalise that shim rather than add a second one.
- `orchestrator` role spawns: `extensions/subagent-async/rpc.ts` passes it as a second `--append-system-prompt` after `APPEND_SYSTEM.md` (decision subagents/025).
- Claude Code: `~/.claude/CLAUDE.md` includes it beside `APPEND_SYSTEM.md`.

A rule lives in exactly one of the two files. A role file under `agents/` keeps pointing at the rule it needs, never restating it.

## Stages

1. **Split (a).** Move sections verbatim, wire the loading, and add tests: a depth-0 session's prompt holds both files; an `implement` spawn holds only the core; an `orchestrator` spawn holds both. Show each red by breaking its wiring. The landing diff shows every moved paragraph unchanged (`git diff --color-moved`).
2. **Trim (b).** A wording pass over both files to the house style (APPEND_SYSTEM § Documentation). It drops no rule and no owner citation. The report lists every rule with its old and new length, and any sentence removed outright, with the reason. Expected 15–20% off. A pass that would change what a rule requires stops as an owner question.
3. **Ceiling (c).** A test fails when either file passes its post-trim size plus 10%, measured in bytes. The numbers live in the test with a comment citing this order. Raising one is a visible commit.

## Acceptance

- Subagents in non-orchestrator roles load only the core.
- No rule lost: a reviewer checks every `**bold rule**` heading in the old file appears in one of the new files.
- Full suites green in pi-config and agent-chat (`bin/test-with-pi-config`).

## Preparatory refactor

`append-system-local.ts` becomes the one place that places fragments after the shared append section; the orchestration fragment is its second source.
