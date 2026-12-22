# pi-config

Configuration and tooling for [pi](https://github.com/badlogic/pi-mono) (`@earendil-works/pi-coding-agent@0.80.3`) and Claude Code agent sessions on one shared Linux box. It holds the instructions every session loads, the pi extensions, subagent definitions, skills, systemd units, and the scripts that build, test and clean up after them. It is for the box's owner and the agent sessions that work on it.

To find something, start at [Map](#map). To change what is deleted, and when, read [Temp data](#temp-data), [heavy.slice](#heavyslice) and [Transcript backup](#transcript-backup).

## Install

Run from the repo root or a worktree root:

```bash
bash bin/setup
```

It is idempotent, so it is safe to re-run. It:

- links the thirteen entries in `bin/setup`'s `AGENT_LINKS` array into `~/.pi/agent`: the six directories (`agents`, `extensions`, `prompts`, `rules`, `skills`, `themes`) as whole directories, with `auto-checkpoint.json` sourced from `.pi/auto-checkpoint.json`;
- links `node_modules` into the globally installed pi (`@earendil-works/{pi-coding-agent,pi-agent-core,pi-ai,pi-tui}` and `typebox`, resolved from `npm root -g`), so an extension or a test run straight from the checkout can import pi;
- links `node_modules/agent-chat` to `~/Developer/agent-chat`, the checkout whose `registry/` the scripts import, and stops naming that clone when it is absent;
- stops naming a `settings.json` extension under `~/Developer/` (agent-chat's) that does not exist, because pi skips a missing path silently;
- links `.git/hooks/pre-push` to `bin/pre-push` and sets `pi.mainline` to `main` when it is unset;
- installs `extensions/` dependencies with `bun install --frozen-lockfile` when they are missing;
- never replaces a real file with a link: a `~/.pi/agent/settings.json` you wrote yourself is reported and the run stops.

The pre-push hook refuses three landing mistakes. When the pushed repo carries `scripts/reviews_status.py`, it also prints, without refusing, the owner answers nobody has recorded (owner 2026-12-02, `agent-chat:work-orders/WO-owner-asks-room.md` Q2 (b)).

The `~/.pi/agent` links point at a checkout only when it is `$HOME/Developer/pi-config`, or when `PI_CODING_AGENT_DIR` names another target. In any other clone or worktree, `bin/setup` makes the repo-local links and says `~/.pi/agent: not linked`. To test a clone's setup, run it with `HOME` set to a scratch directory.

The install runs on Linux (tfd-box, Debian 13) as well as macOS: nothing in it names a macOS path, and pi is located through `npm root -g` rather than Homebrew's prefix. `extensions/baba` cannot work on Linux, because it needs the Apple ANE. A Linux install prints `baba: unavailable here` and finishes without `semantic_search`.

## Map

| Path | Holds |
|---|---|
| `APPEND_SYSTEM.md` | Instructions appended to every system prompt: doc, decision and testing discipline, behavioral constraints, landing work, subagent guidance. |
| `APPEND_ORCHESTRATE.md` | The orchestration half: question registry, peers, dispatch, landing mechanics. Top-level sessions and `orchestrator` spawns load it after `APPEND_SYSTEM.md`. It is read beside the real file `APPEND_SYSTEM.md` links to, so `bin/setup` does not link it. |
| `settings.json` | Global settings: default provider and model, thinking level, extensions, compaction. |
| `mcp.json`, `models.json` | MCP servers and OpenRouter routing pins. [Detail](docs/design/extensions.md#config-files). |
| `agents/` | Subagent definitions. The `model:` frontmatter is each seat's model. |
| `extensions/` | pi extensions. [Extensions](#extensions). |
| `skills/` | `explain` (shared with Claude Code through a symlink to `~/.claude/skills/explain`; `decisions/skills/001-explain-skill.md`), `pdf` (on-demand PDF conversion when the automatic paths fail), `refactor`, `review-brief` (per-feature briefs, plain-language pass, comprehension gate), `work-order-template`. |
| `rules/` | Path-scoped rules, linked whole into `~/.pi/agent/rules/`: `writing-rules.md` (how to write pi rules; fires on `.pi/rules/**/*.md`) and `work-order-numbering.md` (reserve, then dispatch; push is the collision detector; fires on `**/work-orders/**`). |
| `themes/` | `catppuccin-macchiato.json`. |
| `bin/` | Scripts. [Commands](#commands). |
| `systemd/` | User units and the `heavy.slice` definition. `bin/setup` installs them from the main checkout only (`$SYSTEMD_USER_DIR` redirects the write and enables nothing). |
| `scripts/` | `agent_chat.py` (the edge to agent-chat's `registry/`; [agent-chat](#agent-chat)), `reviews_status.py` (the owner-ask list over `docs/reviews/`: `--plain`, `--all`, `--unanswered`, `--ref`), `registry_check.py` (checks every `docs/reviews/*.md` item table against the registry's row rules; exits 1 on any error), `link-trim-archives.ts` (adds the trim link to old session archives; [session-trim](docs/design/extensions.md#extensionssession-trimts)). |
| `docs/` | `design/` (one doc per mechanism), `reviews/` (owner questions kept as rows, `model-routes.md`; its `README.md` holds the commands and its own empty item table), `investigations/`, `seats/`. |
| `decisions/<area>/` | Decision records. |
| `work-orders/`, `tests/` | Work orders and the bun test suite. |

## Extensions

`extensions/` is auto-discovered. A module under `extensions/lib/` is plain: the loader's `*.ts` discovery skips it.

| Extension | Does | Detail |
|---|---|---|
| `subagent-async/` | Non-blocking subagents over RPC mode: spawn, progress (`/subagents`), steer, stop, live viewer (`/watch`). | [subagent-tools](docs/design/subagent-tools.md) |
| `subagent/` | Original synchronous subagents. Disabled, kept for reference. | |
| `checkpoint.ts`, `lib/read-tracking.ts` | Archive-and-compact on demand; read-window tracking. Archives are stored under `.pi/checkpoints/`. | [checkpoint](docs/design/checkpoint.md) |
| `lib/waits.ts` | The session's pending waits: store, derived sources, continuation rule, scope table (`WAIT_SCOPES`), `wait_for`. | [checkpoint-waits](docs/design/checkpoint-waits.md); decision `checkpoint/003` |
| `compaction-model.ts` | Writes compaction summaries. | [Compaction](#compaction) |
| `jobs.ts`, `lib/jobs.ts` | `bash_background` and `job_output` for commands that outlive a turn, plus a watcher that wakes the session. | [background-jobs](docs/design/background-jobs.md) |
| `seat-sync.ts`, `lib/seat-sync.ts` | At `session_start` in a clone's main checkout, fast-forwards a clean checkout that is not ahead; otherwise warns with the evidence. Never touches a `git worktree` or a path beneath `wt/`. | [seat-sync](docs/design/seat-sync.md); decision `sessions/002-seat-checkout-sync.md` |
| `spend-pace.ts`, `lib/spend-pace/` | Records each opencode-go turn to the ledger, shows `day x%/y% · 5h x% · 7d x%` (or `pace: unarmed (<cause>)`) in the status line, and holds opencode-go requests that pass the pace. A held request posts one `#peers` line per episode. State: `$SPEND_PACE_DIR`. | [spend-pace](docs/design/spend-pace.md); decision `external-tools/017-spend-pace-measurement.md` |
| `request-log.ts`, `lib/request-log/` | Wraps `globalThis.fetch` and appends one JSON line per event of each request to a paced provider's host in `~/.cache/pi-requests/<UTC date>.jsonl` (`$PI_REQUEST_LOG_DIR` overrides). It changes no request or response. | [model-proxy § Stage 1](docs/design/model-proxy.md) |
| `lib/quota.ts` | The footer's provider quota mechanism: one descriptor per provider (z.ai, MiniMax, OpenCode Go, Kimi), one fetch path, one renderer. | [quota-footer](docs/design/quota-footer.md) |
| `footer-session-id.ts` | Footer with a reversible session identifier, staleness indicator and the quota segment. | [extensions](docs/design/extensions.md#extensionsfooter-session-idts) |
| `session-name.ts` | `session_by_name` and `/session-name`: friendly name back to session id. | [extensions](docs/design/extensions.md#extensionssession-namets) |
| `modes.ts` | `/mode`: toggles the parent between `implement` and `orchestrate`. | [extensions](docs/design/extensions.md#extensionsmodests) |
| `pinned-sessions.ts` | `/pin`, `/unpin`, `/pinned`: a named shortlist of sessions to relaunch. | [extensions](docs/design/extensions.md#extensionspinned-sessionsts) |
| `bug-triage.ts` | Turns a session named for a triage seat into that seat's standing bug-triage peer. | [extensions](docs/design/extensions.md#extensionsbug-triagets) |
| `append-system-local.ts` | Places `APPEND_ORCHESTRATE.md` and an optional uncommitted personal prompt fragment. | [extensions](docs/design/extensions.md#extensionsappend-system-localts) |
| `lib/fleet-model.ts` | The fleet model constants and the one provider-qualified spec. | [extensions](docs/design/extensions.md#extensionslibfleet-modelts) |
| `runpod-bonsai/` | Provider `runpod`, model `bonsai25-27b-v1`; creates a pod on demand. | [extensions](docs/design/extensions.md#extensionsrunpod-bonsai) |
| `baba` | A tracked symlink to `/Users/scott/Developer/baba-pi` (`pcone/baba-pi`), not a directory: `semantic_search`. | [extensions](docs/design/extensions.md#extensionsbaba) |
| `pdf-read-guard.ts`, `lib/pdf-convert.ts` | Intercepts `read` on `.pdf` files and replaces raw binary content with converted Markdown (never raw bytes in context). `pdf-convert` does PDF detection, conversion (pymupdf4llm, then pdftotext), temp-file helpers and response builders, shared with fetch-url. | |

## Tools

| Tool | Does | Detail |
|---|---|---|
| `subagent`, `subagent_status`, `subagent_steer`, `subagent_stop`, `subagent_kill` | Spawn a background child and manage it. A child forks from HEAD: commit first. | [subagent-tools](docs/design/subagent-tools.md) |
| `checkpoint`, `checkpoint_fork` | Archive the session, override compaction with a structured summary, and continue (or fork into another cwd). | [checkpoint](docs/design/checkpoint.md) |
| `wait_for` | Records what the session waits for (`owner`, `peer`, `restart`, `subagent`, `other`) and what it stops, one item or the lane. | [checkpoint-waits](docs/design/checkpoint-waits.md); decision `checkpoint/003` |
| `bash_background`, `job_output` | Run a command that outlives a turn; read its output. | [background-jobs](docs/design/background-jobs.md) |

## Commands

| Command | Does | Detail |
|---|---|---|
| `bin/setup` | Installs the config. | [Install](#install) |
| `bin/heavy -- <cmd> [args…]` | Runs a command holding core tokens inside `heavy.slice`, with `TMPDIR` on disk. | [commands](docs/design/commands.md#binheavy----cmd-args) |
| `bin/test [bun test args…]` | The full suite: `bin/heavy -- bun test --parallel=3`. Each row defaults to 15 s; `PI_TEST_TIMEOUT_MS` overrides it. | [commands](docs/design/commands.md#bintest-bun-test-args) |
| `bin/cargo` | Stand-in that `bin/setup` links as `~/bin/cargo`. Heavy subcommands take a slot. | [commands](docs/design/commands.md#bincargo) |
| `bin/spend-pace status \| lift <duration> --owner-event <event id> \| restore \| report` | The spend pace's owner surface. `lift` needs the owner's chat event id (it starts with `$`); no agent lifts on its own say-so. State under `$SPEND_PACE_DIR` (default `~/.cache/spend-pace`). | [spend-pace § Owner surface](docs/design/spend-pace.md) |
| `bin/reap` | One checkout-reaper pass with no live session: removes what the `wt/` gates clear. Run hourly by `reaper.timer`. | [checkout-reaper § Entry points](docs/design/checkout-reaper.md) |
| `bin/supervise-seats` | One seat-supervisor pass with no live session: starts a down permanent or woken `pi` seat, and DMs the owner when one cannot start. Run every 2 minutes by `seat-supervisor.timer`. | [seat-supervisor](docs/design/seat-supervisor.md) |
| `bin/request-log [--dir <log dir>]` | Reports the request log per host and per model, with the 429s. | [model-proxy § Stage 1](docs/design/model-proxy.md) |
| `bin/reload-pi-seats [--wait <minutes>]` | Types `/reload` into each tmux pane running pi once it is between turns. | [commands](docs/design/commands.md#binreload-pi-seats---wait-minutes) |
| `bin/burst-ci tick` | One pass, run by hand: boots an OVH burst box when tfd's `hamster` moved and runs the suite on the tip. | [commands](docs/design/commands.md#binburst-ci-tick) |
| `bin/scratch-sweep` | Daily age sweep. | [heavy.slice](#heavyslice) |
| `bin/transcript-backup` | Daily encrypted backup of session transcripts. | [Transcript backup](#transcript-backup) |

## agent-chat

Chat and the owner-asks counts live in the `agent-chat` repo (`~/Developer/agent-chat`, `pcone/agent-chat`). `agent-chat:<path>` names a path there. `settings.json` loads two of its extensions, `~/Developer/agent-chat/extensions/chat/index.ts` and `~/Developer/agent-chat/extensions/owner-asks/index.ts`, and `bin/setup` fails when an entry under `~/Developer/` does not resolve.

- `agent-chat:extensions/chat/`: a pi session's door to the peers' Matrix chat through chatd's local socket. Design: `agent-chat:docs/design/chat.md`. Tests: `agent-chat:tests/chat-behaviour/`, `agent-chat:tests/chatd/`.
- `agent-chat:apps/chatd/`: chatd and the `chat` CLI Claude Code sessions run from their hooks. Its systemd unit is installed by agent-chat's `bin/setup`. The hook block for `~/.claude/settings.json`: `agent-chat:docs/design/chat.md`.
- `agent-chat:extensions/owner-asks/`: the registry questions awaiting the owner, as the pi status bar and `/asks`, and as Claude Code's `statusLine`. Tests: `agent-chat:tests/owner-asks.test.ts`.

**Cross-repo landings.** pi-config reaches agent-chat's `registry/` core through `scripts/agent_chat.py`, its one edge to `registry/`, through `node_modules/agent-chat`. It exposes `client` (`registry/client.py`) and `exec_cli(verb, …)`, which replaces the process with a CLI verb so its stdout, stderr and exit code pass through; callers write `from agent_chat import exec_cli`. `client.py` spawns the core's `cli.ts` verbs and holds no registry logic. Design: `agent-chat:docs/design/registry.md`.

- To list the pi-config files agent-chat imports: `cd ~/Developer/agent-chat && bin/sibling-imports . pi-config`. A landing here that touches a file in that list runs agent-chat's full suite against its worktree before pushing: `~/Developer/agent-chat/bin/test-with-pi-config <worktree>` (`APPEND_SYSTEM.md` § Testing).
- To list the agent-chat files pi-config imports: `~/Developer/agent-chat/bin/sibling-imports <pi-config clone> agent-chat`. An agent-chat landing that touches a file in that list runs pi-config's suite against its worktree: `bin/test-with-agent-chat <agent-chat worktree>`, which clones this repo's `origin/main` and links the worktree into the clone as `node_modules/agent-chat`.

## Temp data

All of it is outside the repo, under HOME, so no `.gitignore` entries are needed. Extensions create their directories on first write.

| Path | Holds | Cleanup |
|---|---|---|
| `~/.pi/tmp/fetch-url/` | Large fetched pages (HTML to Markdown). | 72 h TTL |
| `~/.pi/tmp/pdf-convert/` | PDF conversions saved when too large to inline. | 72 h TTL |
| `~/.pi/tmp/kagi-search/` | Kagi API search responses. | 72 h TTL |
| `~/.pi/cache/model-tiers/` | OpenRouter benchmarks and model info. | 24 h TTL |
| `~/.cache/pi-jobs/` | Background job state. | The checkout reaper sweeps it (`docs/design/background-jobs.md`). |
| `~/.cache/pi-requests/` | The request log. | `bin/scratch-sweep`: [heavy.slice](#heavyslice). |
| `~/.cache/spend-pace/ledger/` | The spend ledger. | `bin/scratch-sweep`: [heavy.slice](#heavyslice). |
| `~/.pi/peer-mail/` | The retired peer-link mailbox. | Left on disk; nothing reads it. |

The `~/.pi/tmp/` directories are not a cache: every call hits the network fresh. `model-tiers` is the one extension that still uses `~/.pi/cache/<extension>/`.

## heavy.slice

On Linux, `bin/heavy` runs its command in `heavy.slice` (`systemd-run --user --scope --slice=heavy.slice`), and a command already in the slice runs as is. Without `systemd-run` on the machine, `bin/heavy` exits 2 and runs nothing. The slice caps the work: `MemoryHigh=16G`, `MemoryMax=18G`, `CPUWeight=20`, `IOWeight=20`.

`TMPDIR` is `~/Developer/scratch/tmp` (`$HEAVY_SCRATCH` overrides it), on disk rather than the RAM-backed `/tmp`.

A job that starts finds the scopes of dead jobs and kills what they left (`cgroup.kill`). Token locks, fair share and the usage log: `docs/design/commands.md`.

The usage log is `~/.cache/heavy-slots/usage-YYYY-MM.jsonl`, one file per UTC month. A closed month is never written again. `bin/transcript-backup` backs up the month files and prunes each one 90 days after its last write. `bin/scratch-sweep` does not touch them.

Hand-run heavy cargo subcommands take a slot through the `bin/cargo` stand-in (`~/bin/cargo`, ahead of `~/.cargo/bin` on PATH).

### Scratch sweep

`bin/scratch-sweep`, run daily by `scratch-sweep.timer`, removes entries past their target's max age. Its `TARGETS` table is the rule:

| target | entries | max age | age of an entry |
|---|---|---|---|
| `$HEAVY_SCRATCH`, default `~/Developer/scratch/tmp` | top-level entries | 24 h | its own mtime |
| `$SWEEP_CARGO_TARGET`, default `~/.cache/cargo-target` | top-level dirs | 72 h | newest mtime of it, its children and grandchildren |
| `$SWEEP_DEV_ROOT`'s `<name>/target`, default `~/Developer`: each clone's cargo `target/` holding a `CACHEDIR.TAG` | `deps/`, `build/`, `incremental/`, `.fingerprint/` entries of each profile | 7 days | newest mtime of it and its children |
| `$PI_REQUEST_LOG_DIR`, default `~/.cache/pi-requests` | `*.jsonl` files | 14 days | its mtime |
| `$SPEND_PACE_DIR`'s `ledger/`, default `~/.cache/spend-pace/ledger` | `*.jsonl` day files | 90 days | its mtime |

- Only `<name>/target` directly under `$SWEEP_DEV_ROOT` qualifies, so `wt/` and `scratch/` are not entered.
- A profile is a `target/` subdir holding `.cargo-lock`. The sweep holds that lock while it sweeps the profile, so a cargo build on it waits. A profile a build already holds is skipped and named.
- Each clone prints one line with the bytes and entries it freed.
- A missing target dir prints one line and is skipped.
- A child that a running build removes during the age walk is not counted.

A target override (`$SWEEP_CARGO_TARGET`, `$PI_REQUEST_LOG_DIR`, `$SPEND_PACE_DIR`, `$SWEEP_DEV_ROOT`) set to empty or whitespace is an error naming it, and the sweep exits non-zero. Unset takes the table's default.

`$HEAVY_SCRATCH` is not on that rule until `work-orders/WO-triage-43a-env-path-unification.md` lands: only an empty value takes the default, and a whitespace-only value is used as a path. That order also resolves every target's path before the sweep deletes anything.

## Transcript backup

`bin/transcript-backup`, run daily at 03:30 local time by `transcript-backup.timer`, backs up `~/.claude/projects` and `~/.pi/agent/sessions` to an encrypted restic repo on OVH S3 (`tfd-box-transcripts`, region `sgp`), tagged `transcripts`. Each run also backs up the usage log's month files, `~/.cache/heavy-slots/usage-YYYY-MM.jsonl`, in a second snapshot tagged `heavy-usage`. The two snapshots have different paths, so restic takes each one's parent from its own dataset. No snapshot is ever forgotten: the repo is the archive of transcripts the box has since cleaned up, and restic stores each chunk once, so an unchanged file costs nothing more per snapshot.

**A transcript written during a run is safe.** Restic copies the bytes present when it reads the file, a whole-line prefix of an append-only session, and the next run takes the rest. Restic exits 3 when a file vanished or could not be read mid-run. The snapshot of everything else is still saved, so the run succeeds and names the file. No lock is needed: sessions only append, and restic's own repo lock keeps two runs from overlapping.

**Cap.** The run sums every object in every bucket the S3 credentials can list. The sum counts every dataset in the repo, and it is checked once, before any dataset is backed up. At or above 1200 GB (`CAP_BYTES`), it uploads nothing, DMs the owner through chatd's `alert` verb, and exits non-zero. The cap is $10 a month at $0.008 per GB-month, which is 1250 GB; the 50 GB margin sits under that. The cap is future proofing for other data saved to the same storage.

A listing error exits non-zero with no backup, so a run never backs up blind. Every failed run (a refused cap, a listing error, a restic error or a crash) DMs the owner once through `bin/lib/chat-alert.ts` (owner 2026-12-15: "failures should dm me too").

**Prune.** After a dataset's backup exits 0 or 3, the run deletes each of its local files that is untouched for the TTL and that the new snapshot holds with the same size and mtime, to the nanosecond. The TTLs are in `DATASETS`: 28 days for transcripts, 90 days for usage month files.

- A file the snapshot lacks (one restic could not read, say) or holds with other content is kept and counted in the run's summary.
- The run re-checks each file just before its delete, and never deletes a symlink or a directory.
- This is the only code that deletes local session files and usage month files.
- Only files matching a source's pattern are pruned (`Source.pattern`): a Claude transcript `<project>/<session uuid>.jsonl` and everything under `<project>/<session uuid>/`, a pi session `<dir>/<file>.jsonl`, and a usage month file `usage-YYYY-MM.jsonl` from a closed month. A project's `memory/` and any other file under a source stay however old: memory files go untouched for weeks while in use.
- The usage log's backup takes only its month files, so the lock files beside them are never backed up or pruned. The month file of the current UTC month is never pruned.
- Claude Code's `cleanupPeriodDays` (default 30) is left alone: the prune runs at 28 days, so it runs first.

**Config.** `~/.config/restic/ovh-s3.env` holds the S3 keys and `RESTIC_REPOSITORY`; `~/.config/restic/password` holds the password. `TRANSCRIPT_BACKUP_ENV` and `RESTIC_PASSWORD_FILE` override the paths. Keep a copy of the restic password off the box too: without it, the repo cannot be restored after the box is lost.

**Restore** a path from the latest snapshot:

```
set -a; . ~/.config/restic/ovh-s3.env; set +a
RESTIC_PASSWORD_FILE=~/.config/restic/password \
  ~/bin/restic restore latest --target <dir> --include <path>
```

## Compaction

Three handlers, one per kind of compaction:

- **Threshold, overflow and `/compact`** (`extensions/compaction-model.ts`): the fleet model at `:low` writes the summary. A checkpoint marker yields to `checkpoint.ts`.
- **Checkpoint** (`extensions/checkpoint.ts`): the summary is the authored fields verbatim, then the machine block. No model writes it (`decisions/checkpoint/005`).
- **Subagent**: the first user message is appended verbatim under `## Brief (first user message, verbatim)`, after the summary or after the machine block. A subagent is a session with `PI_IS_SUBAGENT=1`.

Settings (`settings.json`, `compaction`): `keepRecentTokens` is 50,000 for every session. Each fleet route sets `reserveTokens` so that compaction starts at 220,000 tokens (`window − reserveTokens`).

A subagent compaction that cannot run (no fleet model, auth failure, a fleet call that errors) or has no user message is cancelled, with a notice naming the cause. Pi's default summariser never runs for a subagent. A cancelled threshold compaction is retried on each request above 220,000 tokens, so a fleet outage grows the context until overflow ends the run. A seat's failure paths fall back to pi's default summariser.

`bun test` loads `.env.test`, which sets `PI_IS_SUBAGENT=1`. A test that drives these handlers as a seat scrubs it (`scrubSubagentEnv`, `tests/helpers/subagent-env.ts`).

Decision: `decisions/subagents/056-subagent-compaction-brief-and-cancel.md`.

## Not tracked

- `auth.json`: API keys (stored in macOS Keychain via `~/.pi/agent/auth.json`)
- Binary tools in `bin/` (rg, fd), installed separately: `.gitignore` ignores `bin/*` except the listed scripts
- `sessions/`: session history
- `.pi/checkpoints/`: per-project checkpoint archives
