# Extensions and config files

Reference for the config files and for the extensions that have no design doc of their own. `README.md` § Extensions lists every extension and links the ones that do have one.

## Config files

### `mcp.json`

pi reads MCP servers from `~/.pi/agent/mcp.json` (decision `external-tools/016`). It holds one entry, `chrome-devtools`: a headless Chrome in `npx chrome-devtools-mcp@1.14.0`.

- The version is pinned, so a spawn neither re-resolves `@latest` nor changes its 33 tools under a running session.
- Exposure is pi's default `codemode`. The tools are not declared to the model; it reaches them from `codemode` scripts (`searchTools`, `describeNamespace("mcp__chrome-devtools")`).
- Each pi process, subagents included, holds one idle server (~24 MB measured).
- baba is absent on purpose: `extensions/baba` already gives pi `semantic_search`, and a second baba client would duplicate the daemon protocol that `external-tools/009` keeps single.

### `models.json`

Custom provider overrides. Three OpenRouter routing pins:

| Slug | Routes to | Fallbacks |
|---|---|---|
| `deepseek/deepseek-v4.1-flash-1017` | DeepSeek (the -1017 checkpoint, reachable for manual main-session use; decisions 022/035) | none (`allow_fallbacks: false`) |
| `z-ai/glm-5.3-flash` | Z.AI | none |
| `xiaomi/mimo-v2.6-pro` | Xiaomi first (the owner's main-session seat, decision 042) | allowed; no fp4 endpoint exists on that slug, so a fallback cannot land on a re-quantization |

The two no-fallback pins are fidelity guards (decision 022), not price guards. Their slugs are served by resellers starting at fp4 or unknown quantizations, which are not the measured model. `z-ai/glm-5.3-flash` has 34 endpoints from $0.0113/M, and the pinned first-party rate is $0.15/$0.50/$0.03 per M (decisions 022/041).

### Seat models

Each agent's model and thinking level are the `model:` frontmatter of `agents/<agent>.md`. The routing decisions: 022 (single model, OpenRouter pins), 031 and 047 (orchestrator tracks its caller), 036 (fleet on the OpenCode Go plan quota), 037 (oracle), 041 (reviewers). The fleet constants (`FLEET_PROVIDER`, `FLEET_MODEL`, `FLEET_MODEL_SPEC`) are in `extensions/lib/fleet-model.ts`.

## Extensions

### `extensions/baba`

A tracked symlink, not a directory: mode `120000` pointing at `/Users/scott/Developer/baba-pi` (`pcone/baba-pi`). The extension's source, its CLI, its MCP server and their bun tests live in that repo. Nothing under this path is editable here, and a path like `extensions/baba/src/index.ts` names another repo's tree.

One client, `baba-pi/src/client.ts`, serves three entry points:

- the pi extension (`semantic_search`);
- `bin/baba-search.ts`, one query from a shell;
- `bin/baba-mcp.ts`, a stdio MCP server registered user-scope in Claude Code (decision `external-tools/009`).

### `extensions/runpod-bonsai/`

Provider `runpod`, model `bonsai25-27b-v1` ("Bonsai 2.5 27B (Runpod)"). It is selectable with `/model`, is no seat's default, and is the one model `implement` accepts as a per-spawn `model` override (decision `subagents/054`).

- A request with no pod running creates one: RTX 4090, $0.89/hr, ~1–2 min to serve.
- Concurrent sessions share one pod. `boot.sh` terminates it after 30 idle minutes.
- Keys come from the Keychain items `runpod-api-key` and `bonsai-llama-api-key` (decision `providers/001`).

### `extensions/lib/fleet-model.ts`

`FLEET_PROVIDER = "opencode-go"`, `FLEET_MODEL = "deepseek-v4.1-flash"`, and the provider-qualified spec ``FLEET_MODEL_SPEC = `${FLEET_PROVIDER}/${FLEET_MODEL}` ``. Two consumers pass the spec: `subagent-async`, as the `--model` for spawns whose agent has no `model:` frontmatter (fallback and resume arms), and compaction. A bare id would resolve against whatever provider the session defaults to and put traffic on unpinned routes (owner ruling 2026-10-22).

Long-lived sessions hold extension code in memory. A change here reaches a running session only on restart or `/reload`; sessions spawned before the edit still run the old model.

### `extensions/footer-session-id.ts`

Replaces the footer with one that adds a themed, reversible identifier for the current session (for example `arcane-phoenix-archmage`) on the right.

- The phrase is bijective with the first 4 hex chars of the session UUID: look up the words in the lists to recover the prefix.
- The full UUID is shown greyed out to the left of the words, the only place the raw id appears in the footer. It is dropped first on narrow terminals.
- Each session gets a per-session hue, derived from the same bits, and a staleness indicator (`●◐◌○`) that tracks time since the most recent entry. The words fade along the same axis.
- Row 3's right side carries the provider quota segment (decisions `external-tools/006`, `008`). Mechanism: `docs/design/quota-footer.md`.

### `extensions/session-name.ts`

Reverse lookup from a friendly name to a full session id: the `session_by_name` tool and `/session-name <name>`.

- The words encode only 18 of the UUID's 128 bits, so the name is a fingerprint, not an identity.
- When several sessions collide on one name and exactly one was active within the last 7 days (last activity is file mtime), that one is assumed correct. Otherwise the collision is surfaced: a list picker in the TUI, the candidates as text elsewhere.
- Non-UUID ids (subagents, reviewers) all map to the sentinel `wandering-???-seeker` and resolve back through it.

### `extensions/modes.ts`

Toggles the parent session between `implement` (the default: the parent does the work) and `orchestrate` (the parent conducts through subagents). In `orchestrate` mode the parent may dispatch `orchestrator` subagents for large parallelizable chunks: one nesting level only, harness-capped at `PI_SUBAGENT_DEPTH` 2.

- State is per project, in `<cwd>/.pi/mode.json`.
- `/mode` toggles; `/mode <implement|orchestrate>` sets explicitly. The footer shows the current mode.

### `extensions/pinned-sessions.ts`

A curated, named shortlist of sessions to keep track of and relaunch, out of the noise of one-off sessions.

- The global registry is `~/.pi/pinned-sessions.json`, keyed by session-file path. Each entry remembers its project, so a pin resumes across projects after a reboot. Dead session files are skipped. A startup-summary line is included.
- `/pin [name]` pins the current session. The name falls back to the session display name, then the first user-message excerpt; when given, it also sets the display name.
- `/unpin [query]` unpins the current session or a named match (tab-completes names).
- `/pinned` opens a list picker that resumes the selection.

### `extensions/append-system-local.ts`

Places `APPEND_ORCHESTRATE.md` (top-level sessions only: `PI_SUBAGENT_DEPTH` 0 or unset), then a second system-prompt fragment from `~/.pi/agent/APPEND_SYSTEM.local.md`, directly after `APPEND_SYSTEM.md`. That file is real, **not** symlinked into this repo, so it is never committed. It is optional and missing-file-safe, for personal nudges to try without touching shared config. It is cached by mtime, so an edit applies on the next agent run with no restart.

### `extensions/bug-triage.ts`

Turns a session named for a triage seat (`bug-triage-tfd`, `bug-triage-tools`; `extensions/lib/triage-seats.ts`) into that seat's standing bug-triage peer: a long-running intake queue for bugs in `main`. Ownership transfers; it is not delegation, and each session still fixes its own WIP regressions. Why a peer and not a fourth mode: `decisions/bug-triage/001-bug-triage-peer.md`. Test: `tests/bug-triage.test.ts`.

- It injects `agents/bug-triage.md` and the seat's section into the system prompt, plus a one-shot kick-off. Non-triage sessions run no-op handlers (a name compare).
- The peer runs in its own clone (one clone per session) and bisects, checks out commits and builds freely. Trivial fixes clear the review gate, then merge to the mainline and push to `origin`.
- Reporters hand off to the triage room for the bug's repo (`APPEND_SYSTEM.md`). The peer files a `gh issue` and a failing pin. It pings back only if the finding affects the caller's in-flight work, and hands back if the bug reproduces only on the caller's branch.
- Launch: `pi --name bug-triage-tfd` (or `bug-triage-tools`) in a second terminal, then `/pin <seat>`.

### `extensions/session-trim.ts`

Moves a session's pre-compaction prefix into `<session>.history<N>` beside it, on `/trim` and after a compaction once the file passes 8 MB. Ruling and reasons: `decisions/sessions/001-pre-compaction-archive.md`. Test: `tests/session-trim.test.ts`.

**Archive format.** One JSON entry per line, the dropped entries in file order, then one link record:

```json
{"type":"custom","customType":"session-trim-link","id":"trim-link:<child>","parentId":"<id on the line above>","timestamp":"<ISO 8601>","data":{"child":"<first kept entry>","parent":"<its parentId before the cut>","source":"trim"}}
```

- The cut overwrites the first kept entry's `parentId`, so `data.parent` is the only copy of it.
- `data.parent` is `null` when that entry had no parent. A `null` parent is a root; an archive with no record has lost the link.
- `source` is `trim`, or `backfill` for a record the migration script added. A backfill record also has `data.confirmed`.
- The `session-trim` marker's `droppedEntries` and `droppedBytes` count the dropped lines, not the record.
- `<N>` is one past the highest number beside the session, so number order is time order for the archives this writer numbers. `trimLink` is the one builder of the record.

**Write order.** (1) publish the archive whole, linking its temp name into place; (2) replace the live file; (3) append the marker. A crash between 1 and 2 leaves the live file whole. A filesystem without hard links fails every trim at step 1.

**Archives without a record.** `scripts/link-trim-archives.ts` adds the line to archives written before session-trim recorded it. With no flag it is a dry run; `--write` prints the dry run's summary and then appends; `--undo` cuts the added lines off again; `--root` defaults to `~/.pi/agent/sessions`. The person approving the dry run's output decides whether `--write` runs. Test: `tests/link-trim-archives.test.ts`.

- The child of an archive is the first entry in a later file that no archive up to it holds. Its parent is the archive's last entry.
- The link is **confirmed** when a later archive repeats this one and then the child under that parent. Otherwise it is **inferred**, and the script adds it only when the history up to the cut has one start, no parent two entries name, and a chain from the last entry that holds every entry or ends at a parent that is in no file. A wrong inferred link on a chain that holds every entry keeps rewound replies and loses no turn.
- The limit: where the chain ends at a parent that is in no file, a wrong link can also leave out another segment of the history. That session reads as incomplete. The dry run marks each such link and lists it for a look.
- It refuses an archive when a later file shows another parent for the child, when it cannot tie the archive to one trim marker by name, entry count and length, or when the trim is out of order with its neighbours' or followed by a missing archive.
- A refused archive has no record, so a reader takes nothing from it or from the archives before it.
- It appends to the existing file and keeps the inode, mode and existing bytes; the modification time changes. It writes nothing when any archive of the session has changed since it was read, and cuts a failed append back off. If a file cannot be cut back, or the disk does not confirm the cut, it stops writing.
- `--undo` checks only the file it cuts: what it removes depends on that file alone, while an added link depends on the newer archives too. It names a file it cannot undo, a half-written added line among them, and goes on.
- A dry run reports an added link that a later trim shows to be wrong.
- A process that has not reloaded since session-trim began writing records still writes archives without one. Run the script again for those. The exception: an old writer takes the first free number, so after a deletion it can number a newer trim below an older one, and the script refuses that archive on every run.
- Do not run two at once: one can cut off the other's line.
