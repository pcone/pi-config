# WO-astra-tooling: Jerry trials Codex-style tooling (apply_patch, a trimmed tool set)

Status: **ready**. Integrator: rokusho.

## Ask

The owner approved a trial on 2026-12-14 (`$u-4s3sGLTOa4bFXFE_t9r4tMoQS1kO-t5KhOaH_XgKQ`): "Yeah this all sounds good. Probably Jerry though as we were going to avoid using Mira too much right?" He was answering rokusho's harness findings, which recommended trialling `apply_patch` plus a trimmed tool and prompt set and measuring the result over a day.

**Tool surface approved.** That reply approves the new `apply_patch` tool for the trial seat.

## Why

OpenAI tunes its GPT/Codex models on Codex's tool set: one `apply_patch` edit tool, a shell, and few short tool descriptions (findings in `~/Developer/notes/gpt-harness/2026-12-14.md`). Jerry runs pi's tool set instead. Its prompt is ~23k tokens a call, and that is re-read on every call (`~/Developer/notes/gpt-spend/2026-12-14.md`).

## What exists (checked 2026-12-14)

- pi loads an extension file for one session with `-e <path>`, and drops tools with `--exclude-tools <names>` (`pi-coding-agent/dist/cli/args.js:311-320`).
- Files in `extensions/` are auto-discovered by every seat (`~/.pi/agent/extensions` links here), so an opt-in tool must live outside it.
- pi sends tools as JSON function tools. Only codemode sends a grammar tool (`pi-coding-agent/dist/extensions/codemode/tool.js:315`). Nothing in pi or pi-config implements `apply_patch`.
- Jerry is launched in tmux `main:jerry` with `/home/agent/bin/pi --name jerry --model openai/gpt-6.3-astra:high`, cwd `~/Developer/tfd-jerry`.

## Preparatory refactor

None. The tool is a new opt-in file, and the trim is launch flags. No existing code path changes.

## Stages

1. **Measure Jerry's tool set.** From Jerry's session log, list each tool Jerry called, with call counts and failures, and each registered tool with its description length in characters. Write it to `~/Developer/notes/astra-tooling/baseline.md`, with the spend baseline: calls, median context and tokens per hour over Jerry's last full day. rokusho picks the exclude list from it; a tool Jerry never called is the default candidate. Done 2026-12-17: `~/Developer/notes/astra-tooling/baseline.md`.
2. **`apply_patch` extension** at `extensions-optin/apply-patch.ts`.
   - One function tool, `apply_patch { input: string }`, taking Codex's patch format: `*** Begin Patch`, then `*** Add File:` / `*** Delete File:` / `*** Update File:` (with optional `*** Move to:`), `@@` context hunks of ` `/`-`/`+` lines, then `*** End Patch`.
   - Port the format and its context-matching rules from openai/codex `codex-rs/apply-patch`, citing the commit read.
   - A failed hunk fails the whole patch, with a message naming the file and the hunk, and writes nothing.
   - Paths resolve as pi's `edit` resolves them (`resolveToCwd`): a relative path against the session cwd, an absolute path as given. Nothing is refused for lying outside the cwd (owner 2026-12-17, `$jLtYyvWW8xlqQRY-m7gXIahNetndlBZYCgZsVwqRRa0`: "Agree", to option A). Jerry edits its worktrees under `~/Developer/wt/`, and the trial removes `edit` and `write`.
   - Tests: fixtures for each operation, fuzzy context, a failing hunk that leaves every file unchanged, and an absolute path outside the cwd that is written.
3. **Trial launch.** At a quiet point in Jerry's work, after telling Jerry, restart Jerry with `-e ~/Developer/pi-config/extensions-optin/apply-patch.ts --exclude-tools edit,write,<stage-1 list>`. The restart resumes Jerry's session (`--session-id`). Record the launch line in `docs/integrators.md`.
4. **Measure for one day** and compare with the baseline: tokens per hour, calls per task, failed edits (apply_patch errors, then retries). Report to the owner, recommending keep, revert, or extend to Mira.

Prompt trimming (tfd `AGENTS.md`, the appended instructions) is out of scope here. It touches every seat, so it is carried by a separate order once stage 4 shows whether the tool trim moved spend.

## Acceptance

- Stage 2 rows each go red when their mechanism is reverted.
- No other seat loads `apply_patch`: `rg -l apply-patch ~/.pi/agent/extensions/` is empty.
- Never start, script or drive a `claude` process.
