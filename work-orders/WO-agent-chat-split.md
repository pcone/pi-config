# WO: move chat and the shared question tools into their own repo

Slug-only until dispatch (`rules/work-order-numbering.md`). Runs before the owner asks plan (`WO-chat-rooms.md` § Owner asks plan), so that plan's shared script moves once.

## Ruling (owner, 2026-11-30, in the terminal)

Asked where the shared question-list script should live (pi-config or tfd), the owner answered: "can we put the chat stuff in a separate repo? only necessary project specific hooks etc should be in pi-config or tfd".

Then four questions, each offered with a recommendation and each answered with it:
- **Scope:** "Chat + shared question tools". chatd, the pi chat extension, their tests, design doc and work orders, the shared question-list script, and the status-bar question count. pi-config and tfd keep their question folders and the hooks that load the shared code.
- **Repo:** "Private GitHub, pcone/agent-chat", cloned at `~/Developer/agent-chat`.
- **History:** "Keep history". The moved paths keep their commits.
- **Order:** "Split first". The owner asks plan is built in the new repo afterwards.

## Facts from the spike (2026-11-30, pi-config `ede491a`, tfd-charlie checkout)

- **Chat in pi-config:**
  - `apps/chatd/`, including `chatd.service`.
  - `extensions/chat/` (with `model-error-mail.ts`).
  - `extensions/owner-asks/`.
  - `docs/design/chat.md`, `docs/design/model-error-mail.md`.
  - `tests/chatd/`, `tests/chat-behaviour/`, `tests/chat-smoke.ts`, and test helpers `chatd.ts`, `chatd-entry.ts` and `tuwunel.ts`.
  - The chat work orders, decision `external-tools/015`, and `bin/setup`'s Tuwunel and chatd sections.
- **Coupling the split must resolve:**
  - `extensions/chat/index.ts` imports `extensions/lib/waits.ts` (checkpoint waits) and `extensions/subagent-async/rpc.ts` (`subagentDepth`).
  - `extensions/owner-asks/lib.ts` imports `extensions/lib/git-fetch.ts` and `git-run.ts`.
  - pi-config tests outside the chat folders exercise chat, for example `tests/subagent-owner-asks-gate.test.ts` and the chat rows in `tests/checkpoint-waits.test.ts`.
  - `settings.json` loads `extensions/chat/index.ts`.
- **Outside the repo:** the Claude hooks in `~/.claude/settings.json` call `pi-config/apps/chatd/cli.ts`. Sessions never edit that file, so the owner changes the paths. The installed `chatd.service` unit runs from the pi-config checkout.
- **tfd's question tools:** `scripts/reviews_status.py` (199 lines), `reviews_table.py` (549) and `carriers.py`. tfd's `docs_validate.py` builds on `reviews_table` (`parse_items`, the state sets). `carriers.py` resolves tfd's carrier links (work orders, the structure-trend register).

## Plan

Planning pass, 2026-11-30, at pi-config `3dd6dfa` and tfd-charlie `50a7f394c`. Nothing here is an owner ruling beyond § Ruling. The choices this plan makes on its own are marked, and the owner questions are in § Owner questions. Stages S0–S5 assume the Q1 recommendation.

### What the spike missed

`M` is the moved set (§ File map). The commands run from the pi-config root.

- **Outward imports: 43 in 34 files, into 8 pi-config modules.** `rg -c 'from "[./]+((extensions/)?lib/(waits|subagent-state|git-fetch|git-run|fleet-model)|subagent-async/rpc|(helpers/)?(subagent-env|session-teardown))\.ts"' $M`, cross-checked by a resolver script that classifies every relative specifier. Counts: `tests/helpers/subagent-env.ts` 27, `extensions/lib/waits.ts` 9, `extensions/lib/subagent-state.ts` 2 (`apps/chatd/{daemon,finish}.ts`: `defaultOwnerProbe`, which the spike missed), and one each for `subagent-async/rpc.ts`, `git-fetch.ts`, `git-run.ts`, `fleet-model.ts` (`tests/chat-smoke.ts`) and `tests/helpers/session-teardown.ts` (`live-session.ts`).
- **Inward imports: 5 in 3 files.** `tests/checkpoint-waits.test.ts:22,33,34` (row 9, `describe "derived: chat mail"`, lines 498–593), `tests/seat-sync.test.ts:30` (the row "joins owner-asks' background fetch", `:513`) and `tests/setup-install.test.ts:20`. The last one has 6 rows on Tuwunel and `chatd.service` (`:397–461`), and `:161` copies `apps/chatd/chatd.service` into its fixture.
- **Not imports.** `tests/preload-subagent-roots.ts:52` points every test at a dead `CHATD_SOCKET`. `extensions/lib/owner-row.ts:255,309` runs the repo's `scripts/reviews_status.py --all --plain`, so pi-config consumes the registry CLI too. `extensions/subagent-async/rpc.ts:287` sets `PI_PEER_NAME`. `extensions/bug-triage.ts:87` guards it. `APPEND_SYSTEM.md:186` and `README.md:40–43` describe chat. `docs/design/{checkpoint-waits,seat-sync}.md`, `decisions/sessions/002` and `docs/TODO.md` § Chat deferrals mention it. 56 files mention chat paths in all (`rg -l "apps/chatd|extensions/chat|owner-asks|chatd|tuwunel|chat-behaviour|chat-smoke"` outside `M`, excluding `node_modules`). Most of the rest are history records.
- **pi loading.**
  - `owner-asks` is not in `settings.json`. pi auto-discovers it as `~/.pi/agent/extensions/owner-asks/index.ts` (pi `docs/extensions.md` § Extension Locations).
  - A configured extension path that does not exist is skipped silently (`dist/core/package-manager.js` `collectFilesFromPaths`: `if (!existsSync(p)) continue`). `~/.pi/local-extensions/session-icon.ts` is skipped that way on this box today.
  - Duplicates are removed by path string, not realpath. So pi-config's `extensions/chat/` alongside a settings entry for agent-chat's copy would load chat twice.
  - Each extension gets its own jiti graph (`moduleCache: false`). Probe: two extensions that import one module see two instances (`evals 2 same map false`).
- **tfd.** `reviews_table.py` is more than the registry parser. Its git runner, run memo and `text_at`/`files_at` (lines 34–265) serve about 25 tfd scripts (`rg 'reviews_table\.' scripts tests`). `item_block`, `current_errors` and `duplicate_errors` need `md_sections` (9 tfd importers). `reviews_status.py` needs `carriers` only for `--unscheduled`.
- **Tools.** No `git filter-repo` and no `git subtree` on this box (git 2.56.1). `uv` is installed.

### Shape: agent-chat imports pi-config, never the reverse (Q1)

agent-chat is a plugin of the pi-config host. Its code reaches pi-config's generic modules through `agent-chat/node_modules/pi-config -> ~/Developer/pi-config`, as `pi-config/extensions/lib/waits.ts`. pi-config imports nothing from agent-chat. pi-config loads it only by path: one `settings.json` entry each for `chat` and `owner-asks`. The Claude hooks and tfd's hook script also call agent-chat by path. Repo dependencies stay acyclic: pi-config ← agent-chat ← tfd's hook (python, by path).

Probes, both green: `bun test` and pi's `loadExtensions` resolve `pi-config/extensions/lib/waits.ts` through a symlinked `node_modules/pi-config` with no `package.json`. `bun test` does not walk into `node_modules/pi-config`. The probe used pi's unbundled loader, so S5 re-checks with the real `pi` binary.

Three alternatives were rejected. They are put to the owner in Q1:
- **F1, agent-chat self-contained.** agent-chat would have to own `git-run`, `git-fetch`, the process probe, `session-teardown` and the setup link helpers, which pi-config's checkpoint, seat-sync and subagent recovery also use. That moves non-chat code, outside the ruling's scope list. pi-config's core would then depend on the chat repo.
- **F2, injecting ports.** chatd is a systemd daemon, and agent-chat's tests need a real probe and real git. Either the tests would import pi-config, which is a cycle, or a copy would be needed.
- **F3, a third shared repo.** The owner did not ask for one.

The plugin interface is whatever agent-chat imports. One derived list, not a hand-kept one: `rg -o --no-filename 'pi-config/[^"]+' ~/Developer/agent-chat --glob '!node_modules' | sort -u`. Both READMEs carry that command.

### File map

**Moves, with history: 80 files at the tip.** These are the S1 paths file.

```
apps/chatd/                      (20, chatd.service included)
extensions/chat/                 (2)
extensions/owner-asks/           (3)
tests/chatd/                     (22)
tests/chat-behaviour/            (12)
tests/chat-smoke.ts  tests/owner-asks.test.ts  tests/tuwunel-harness.test.ts
tests/helpers/chatd.ts  tests/helpers/chatd-entry.ts  tests/helpers/tuwunel.ts
docs/design/chat.md  docs/design/model-error-mail.md
decisions/external-tools/005-owner-asks-statusline.md
decisions/external-tools/011-fable-sweep-footer-count.md
decisions/external-tools/015-matrix-chat-for-peers.md
work-orders/WO-2026-107-chatd-cutover.md  WO-2026-108-chat-typing.md
work-orders/WO-chat-{clean-restarts,discussion,discussion-chain,rooms,test-runtime}.md
work-orders/WO-{matrix-bridge,peers-membership,seat-names}.md
```

The layout is unchanged, so imports inside the moved set stay valid.

**Rehomed by hand in S2.** Their history stays in pi-config.
- Row 9 of `checkpoint-waits.test.ts` goes to `tests/chat-behaviour/checkpoint-mail.test.ts`.
- The 6 Tuwunel and chatd rows of `setup-install.test.ts` go to agent-chat's `tests/setup-install.test.ts`.
- The Tuwunel and chatd sections of `bin/setup` go to agent-chat's `bin/setup`.
- `docs/TODO.md` § Chat deferrals goes to agent-chat's `docs/TODO.md`.
- README lines 40–41 and 43 go to agent-chat's README.

**Stays in pi-config as a hook.**
- The `settings.json` entries.
- `PI_PEER_NAME` in `rpc.ts:287`, and the `bug-triage.ts` guard.
- The `CHATD_SOCKET` line in the preload: pi-config's own test sessions load chat.
- `owner-row.ts`, a consumer of the registry CLI.
- The pointer lines in `APPEND_SYSTEM.md`, the README, `checkpoint-waits.md` and `seat-sync.md`.

**Stays as history** (planner's call: decision records are history, so only the live chat decisions move):
- Decisions 003, 007, 008 (it also rules the Kimi footer), 012, 013 (it governs pi-config too) and 014.
- The peer-link era: `extensions/peer-link/` and `WO-2026-063`/`065`, already deleted or landed.
- `decisions/sessions/002`/`005`.
- `docs/investigations/structure-trend.md` snapshots.
- Old work orders that cite chat paths.

`decisions/external-tools/README.md` marks the rows for 005, 011 and 015 "moved to agent-chat". Their numbers are not reused. agent-chat's `decisions/README.md` lists pi-config's 003, 007, 008 and 012–014 as prior history.

**Stays.** `tests/subagent-owner-asks-gate.test.ts` belongs to the subagent R4 gate, not the extension.

### Cutting the coupling

| Coupling | Owner | How the other side reaches it |
|---|---|---|
| `registerWaitSource`, `pendingWaits`, `_testClearWaitSources`, `Wait` (`extensions/lib/waits.ts`) | pi-config (checkpoint waits) | `pi-config/extensions/lib/waits.ts`. The registry already lives on `globalThis` (`__pi_wait_sources_v1__`), which is what makes it work across pi's per-extension graphs. |
| `subagentDepth` (`subagent-async/rpc.ts`) | pi-config (decision 028) | `pi-config/extensions/subagent-async/rpc.ts` |
| `defaultOwnerProbe`, `OwnerProbe` (`lib/subagent-state.ts`) | pi-config | `pi-config/extensions/lib/subagent-state.ts`. chatd loads it at start, from the pi-config main checkout. |
| `fetchCheckout`, `runGit` (`lib/git-{fetch,run}.ts`) | pi-config (seat-sync, checkpoint-meta and the reaper use them too) | `pi-config/extensions/lib/git-*.ts` |
| `FLEET_MODEL`/`FLEET_PROVIDER` | pi-config | `pi-config/extensions/lib/fleet-model.ts` |
| Test helpers `subagent-env`, `session-teardown`, the preload | pi-config | `pi-config/tests/helpers/*.ts`, plus `bunfig.toml` `preload = ["./node_modules/pi-config/tests/preload-subagent-roots.ts"]` |
| `link_at`/`fail` (setup) | pi-config | S0 extracts them to `bin/lib/install.sh`. agent-chat's `bin/setup` sources `$HOME/Developer/pi-config/bin/lib/install.sh`. |
| Setup test shims (`gh`, `systemctl`, `uname`, `bun`) | pi-config | S0 extracts them to `tests/helpers/setup-shims.ts` |
| Row 9's checkpoint harness | pi-config | S0 extracts it to `tests/helpers/checkpoint-harness.ts`. The moved row also imports `pi-config/extensions/checkpoint.ts`. |
| The seat-sync join row (`seat-sync.test.ts:513`) | pi-config | S0 replaces its producer `ownerAsks(root, cache)` with `fetchCheckout(root, { background: true })`, the call `owner-asks` makes. The assertions do not change. |
| `bin/pre-push` | pi-config | agent-chat's setup links its hook to `$HOME/Developer/pi-config/bin/pre-push` and sets `pi.mainline=main` |
| Registry CLI (`scripts/reviews_status.py --plain [--ref]`, `--all --plain`) | agent-chat `registry/` (S6) | Each registry repo keeps `scripts/reviews_status.py` as its hook. `owner-asks` and `owner-row.ts` find it by that path, as they do today. |

agent-chat's own `.env.test` is not needed. Every moved test file whose rows depend on `PI_SUBAGENT_*` scrubs them (22 of 28; the other 6 are unit files that pass env explicitly).

### How each runtime loads it

- **pi.** S5 changes `settings.json` in one commit. `extensions/chat/index.ts` becomes `~/Developer/agent-chat/extensions/chat/index.ts`, `~/Developer/agent-chat/extensions/owner-asks/index.ts` is added, and both pi-config directories are deleted. The same commit avoids loading anything twice. pi resolves `~` and absolute paths (pi `docs/settings.md` § Resources; `utils/paths.js` `expandTilde`), and `session-icon.ts` already uses one. A missing path is skipped silently, so pi-config's `bin/setup` gains one check in S3: every `extensions` entry under `~/Developer/` must resolve, else the run fails naming it. The check derives from `settings.json`, so it lists no repo.
- **chatd.** agent-chat's `bin/setup` writes the unit with `@REPO@ = ~/Developer/agent-chat`. The unit name and `SYSTEMD_USER_DIR` stay as they are. pi-config's chatd and Tuwunel sections leave in S3, before the switch, so a later pi-config `bin/setup` run cannot point the unit back.
- **Claude Code.** The owner edits `~/.claude/settings.json` (§ Owner actions). `cli.ts` prints its own `argv[1]` in the commands it suggests, so new sessions pick up the new path without a code change.
- **Tests.** Each repo's `bun test` runs its own rows only.
  - agent-chat's `node_modules` holds three links its setup makes: `pi-config`, plus `@earendil-works` and `typebox` pointing into pi-config's `node_modules`. pi-config's `bin/setup` stays the one resolver of the global pi install.
  - Tuwunel comes from the same cache, `~/.cache/pi-config/tuwunel/v2.1.0`. The path is kept, so the move forces no refetch, and agent-chat's setup fetches it. The registry rows (S6) run as `python3 -m unittest discover -s registry/tests`.
  - agent-chat's README names both runners as the full suite.

### History

1. Install the tool: `uv tool install git-filter-repo==2.47.0`. `filter-branch` was rejected: deprecated and slow, with no advantage here.
2. Take a fresh clone at the cut tip `T`: `git clone --no-local --single-branch -b main ~/Developer/pi-config ~/Developer/notes/agent-chat-split/filter`.
3. Filter it: `git filter-repo --paths-from-file ~/Developer/notes/agent-chat-split/paths.txt`, with the 80 paths above.
4. Check it:
   - `diff <(git -C ~/Developer/pi-config ls-tree -r T -- $(cat paths.txt)) <(git -C …/filter ls-tree -r HEAD)` prints nothing (the same blobs).
   - `git -C …/filter rev-list --count HEAD` equals `git -C ~/Developer/pi-config rev-list --count T -- $(cat paths.txt)`.
   - `git -C …/filter log --follow --oneline docs/design/chat.md` matches pi-config's.
5. Push to `pcone/agent-chat` `main`, then clone it to `~/Developer/agent-chat`.

Commit messages keep their pi-config shas. agent-chat's README says so and names `T`.

tfd's history arrives the same way in S6, from a fresh tfd clone: `--path scripts/reviews_status.py --path scripts/reviews_table.py --path-rename scripts/:registry/`. It joins as a `--no-ff` merge with `--allow-unrelated-histories`, and that merge is the landing on the first-parent line.

### tfd side

**Generic, moving to agent-chat `registry/`.**
- `registry_format.py`: the vocabulary (`QUESTION_STATES`, `IMPL_STATES`, `PRIORITIES`, `TABLE_COLUMNS`, `NO_VALUE`, `PRIORITY_NONE`, `DATE_RE`, `REVIEWS_DIR`) and the pure table parser (`split_row`, `_is_separator`, `find_table_header`, `parse_items`, `priority_error`). None of these touches git or `md_sections`.
- `ask_list.py`: `reviews_status.py`'s default, `--unanswered`, `--all`, `--plain` and `--ref` views, over a reader of two calls, `files(ref)` and `text(path, ref)`.

The names differ from tfd's on purpose, because a shared `sys.path` would make `reviews_table` ambiguous.

**tfd-specific, staying.**
- The git runner, memo and pin layer (`_git`, `pin_scope`, `text_at`, `files_at`; the gh #477 environment strip and `SPAWN_COUNT` live here).
- `md_sections` and the registry rules that need it: `item_block`, `current_errors`, `duplicate_errors`, `parsed`, `anchor_row`, `live_rows`.
- `carriers.py`, which resolves tfd's work orders, register and plans.
- `--unscheduled`.

`reviews_table.py` imports the format names from `~/Developer/agent-chat/registry`, and fails naming that path if it is missing. Its 25 callers, `docs_validate.py` among them, keep `reviews_table.X` unchanged. `scripts/reviews_status.py` becomes tfd's hook: tfd's reader, `ask_list`, and `--unscheduled`.

**pi-config's reader is not built here.** pi-config has no registry yet. Its reader belongs to `WO-chat-rooms.md` § Owner asks plan item 1, which must not add a second git runner with its own copy of the environment strip. That order resolves this shape.

**Who lands it.** A tfd session lands S6 (in agent-chat) and S7 (in tfd).

### Cut-over order

Chat stays identical code from `T` until S5. agent-chat changes only import specifiers, test placement, setup and docs. Any mix of old-path and new-path processes therefore speaks one protocol, and the freeze is what guarantees it. From `T` to S5, the moved paths change in pi-config only through S5's deletion. S5 checks `git diff --quiet T origin/main -- $(cat paths.txt)` first, and ports any commit it finds into agent-chat before deleting.

1. S0 lands in pi-config, then `T` is taken.
2. S1: the repo is created and cloned.
3. S2: agent-chat is green.
4. S3: pi-config's setup sections leave.
5. S4: chatd switches.
   1. Run `bash ~/Developer/agent-chat/bin/setup`, which writes and enables the unit.
   2. Run `systemctl --user restart chatd`.
   3. Check: `systemctl --user show -p ExecStart chatd` names agent-chat. `journalctl --user -u chatd -n 20` shows a clean start, and `#ops` has the start line. In a live pi session, `chat_who` answers after the reconnect window (at most 30 s).
   4. Rollback, valid until S5: `sed -i 's#/Developer/agent-chat/#/Developer/pi-config/#' ~/.config/systemd/user/chatd.service && systemctl --user daemon-reload && systemctl --user restart chatd`.
6. The owner edits the Claude settings (§ Owner actions), then restarts every Claude Code session, because Claude Code reads hooks at session start. Gate: the owner confirms, and `ps -eo pid,lstart,args | rg 'Developer/pi-config/(apps/chatd|extensions/owner-asks)'` prints nothing.
7. S5: pi-config deletes and switches. Each pi session picks up agent-chat's extension at its next start or `/reload`. Until then it runs the identical code already in memory: chat and owner-asks make no dynamic import (`rg 'import\(' $M` → 0).
8. The freeze lifts. The first change that alters behaviour deploys like any chat change today: restart chatd, then restart pi sessions.
9. S6 and S7 can run any time after S1. The owner asks plan follows S5 and S7.

### Preparatory refactor

These are the S0 items. Each is behaviour-preserving, and its pinning rows pass unchanged unless stated.
- `bin/setup` sources `bin/lib/install.sh` (`fail`, `link_at`). Pinned by `tests/setup-install.test.ts`, all rows.
- `tests/helpers/setup-shims.ts` is extracted from `setup-install.test.ts` (skeleton shims, `run`). Its rows are unchanged.
- `tests/helpers/checkpoint-harness.ts` is extracted from `checkpoint-waits.test.ts`, holding what row 9 uses. Its rows are unchanged.
- **New characterization row** in `tests/owner-asks.test.ts`: `ownerAsks` starts one background `git fetch --quiet` and starts none again within `FETCH_INTERVAL_MS`. Today only the seat-sync join row pins this, through `ownerAsks`. Red under each of two mutations: drop the `fetchIfStale` call, or set the interval to 0.
- The seat-sync join row changes producer (table above). Its assertions are unchanged. Red when `fetchCheckout` stops joining: register the promise after `spawnBackground` resolves.

S0 changes no production code.

### Stages

Each stage is one landing. Every claimed count is re-run at the landed tip.

**S0 — pi-config, preparatory refactor** (one landing, characterization first).
- Acceptance: the five items above, the mutations shown red row-by-row, and the full pi-config suite green.

**S1 — history cut** (a session with the owner's go-ahead for repo creation).
- Acceptance: the § History checks, and `T` recorded in this order.

**S2 — agent-chat, first landing.**
- Rewrite the 43 outward imports to `pi-config/…`. After the rewrite, `rg -c '<the outward pattern>' .` → 0, and the plugin-interface `rg` lists exactly the 8 modules plus the S0 helpers, `extensions/checkpoint.ts` and the preload.
- Add `bunfig.toml`, `.gitignore` (`node_modules`), `bin/setup` and `tests/setup-install.test.ts`. The 6 moved rows stay unchanged apart from imports. New rows cover the three `node_modules` links and the pre-push link, each red when its `link_at` line is deleted.
- Rehome row 9.
- Update the README (with the `T` note and both runners), `docs/design/chat.md` (§ The `chat` CLI and § Hook setup now name agent-chat; the Code line is unchanged), `docs/TODO.md`, `decisions/README.md`, and a first `docs/investigations/structure-trend.md` entry. That entry records `apps/chatd/daemon.ts` at 1,504 lines, over the 1,000-line floor. It is not a strike, since the move adds nothing.
- Acceptance:
  - `bun test` green. The row count over the moved test files equals the count at `T` (405 by `rg -c '^\s*(it|test)(\.skipIf\([^)]*\))?\('`) plus row 9, the 6 rehomed rows and the new link rows.
  - No `chatd.service` is installed: the setup rows use `SYSTEMD_USER_DIR`.
  - Removing `node_modules/pi-config` turns the suite red.

**S3 — pi-config: the setup sections leave.**
- Delete the Tuwunel and chatd sections of `bin/setup` and their 6 rows. Add the `~/Developer/` settings-entry check, with a row that fails on a fixture entry pointing at nothing.
- Acceptance: `rg -n 'tuwunel|chatd' bin/setup` → 0, and the full suite green.

**S4 — chatd switch** (operations, run by the session that has the owner's go-ahead; no repo change).
- Acceptance: the step 5 checks of § Cut-over order.

**S5 — pi-config: delete and switch** (after the step 6 gate).
- Run the freeze check first.
- Delete the 80 paths, `tests/helpers/tuwunel.ts` usage included. Remove row 9 and the `checkpoint-waits.test.ts` imports.
- Switch `settings.json`.
- Update the pointer lines: `APPEND_SYSTEM.md:186` ("`docs/design/chat.md` in agent-chat"; update `APPEND_SYSTEM.md.sec` if it tracks sizes), README lines 40–43, `checkpoint-waits.md`, `seat-sync.md` and `decisions/external-tools/README.md`. Add a structure-trend snapshot (pi-config shrinks by 80 files) and this order's landed note.
- Acceptance:
  - `rg -n 'apps/chatd|extensions/(chat|owner-asks)/|helpers/(chatd|tuwunel)' --glob '!decisions/**' --glob '!work-orders/**' --glob '!docs/investigations/**' .` lists only the pointer lines and the two `settings.json` entries.
  - The full pi-config suite is green.
  - After the main checkout fast-forwards, a newly started `pi` lists the `chat_*` tools, `chat_who` answers, and the owner-asks count shows in a tfd cwd.
  - A Claude session's `bun ~/Developer/agent-chat/apps/chatd/cli.ts who --from <name>` answers.

**S6 — agent-chat: the registry import** (a tfd session).
- Run the tfd history import. Trim to `registry_format.py` and `ask_list.py`. Move the tfd rows whose only subject is the moved functions into `registry/tests/`, each still red under a mutation of the function it pins.
- Acceptance: the `--plain`, `--all --plain` and `--unanswered --plain` output of `ask_list` over tfd's registry at one sha is byte-identical to tfd's `scripts/reviews_status.py` (`diff`).

**S7 — tfd: delegate to agent-chat** (a tfd session).
- `reviews_table.py` imports the format. `scripts/reviews_status.py` becomes the hook. Fix the forward-doc pointer `docs/index.md:61`. Registry rows such as `process-controls.md:3336` are history and stay.
- Acceptance:
  - `rg -n '^def (parse_items|split_row|find_table_header|_is_separator|priority_error)\b|^(TABLE_COLUMNS|QUESTION_STATES|IMPL_STATES) =' scripts/` → 0.
  - Byte-identical output for all four views (with `--unscheduled`) and `--ref origin/hamster`, before and after.
  - The full tfd suite and `docs_validate.py` green.
  - The owner-asks count is unchanged in a tfd cwd.

### Owner actions

- **Repo.** Create the private `pcone/agent-chat`, or approve a session running `gh repo create pcone/agent-chat --private`.
- **Claude Code**, at cut-over step 6. In `~/.claude/settings.json`, replace `~/Developer/pi-config/apps/chatd/cli.ts` with `~/Developer/agent-chat/apps/chatd/cli.ts` in five places: the four hook commands and `"Bash(bun ~/Developer/agent-chat/apps/chatd/cli.ts watch:*)"`. Also set `"statusLine": { "type": "command", "command": "bun ~/Developer/agent-chat/extensions/owner-asks/external.ts statusline" }`. One command does all of it: `sed -i.bak 's#~/Developer/pi-config/apps/chatd/#~/Developer/agent-chat/apps/chatd/#g; s#~/Developer/pi-config/extensions/owner-asks/#~/Developer/agent-chat/extensions/owner-asks/#g' ~/.claude/settings.json`. Apply the same path change to `~/.claude/commands/asks.md` where it exists (not on this box).
- **The macOS box.** Clone `~/Developer/agent-chat` there and run both setups before pulling S5's pi-config. S3's check refuses otherwise.

### Owner questions

**Answered (owner, 2026-11-30, in the terminal).** Each was offered with a recommendation, and each answer took it:
- Q1: "Chat uses pi-config". agent-chat imports pi-config's general helpers, and pi-config imports nothing from agent-chat.
- Q2: "Run the other repo's tests". A landing that touches a file another repo imports also runs that repo's full suite before pushing. Recorded in `APPEND_SYSTEM.md` § Testing.
- Q3: "Only the live chat ones". Decisions 005, 011 and 015 move. The rest stay as history.
- Q4, after the plan review (owner 2026-11-30, in the terminal). The question: pi-config's own registry hook needs the shared registry code, which lives in agent-chat, and Q1 had said pi-config imports nothing from agent-chat. Offered: pi-config's hook calls agent-chat (recommended), or keep the registry code in pi-config. He answered: "it's okay for pi-config to start importing agent-chat as an extension or similar". Q1 now holds for pi-config's general helpers. pi-config may load or call agent-chat as an extension, and its project hooks may call agent-chat's shared code.


- **Q1. Dependency direction.** It decides what "project-specific hooks" means in code, and S0–S2 change if the answer changes.
  - (a) agent-chat imports pi-config's generic modules, and pi-config imports nothing from agent-chat. This is the plan above.
  - (b) agent-chat is self-contained. pi-config's git, process-probe, test and setup helpers move into it, and pi-config imports them.
  - (c) A third shared repo holds those helpers.
  - Recommend (a). It keeps the ruling's scope, moves only chat, and leaves pi-config's core free of any chat dependency.
- **Q2. Cross-repo green.** Every repo runs against its siblings' live checkouts. A pi-config change to a module agent-chat imports can break chatd at its next restart, or break agent-chat's suite, and neither repo's push would catch it. The same goes for agent-chat's `registry/` and tfd's validator.
  - (a) A process rule: a landing that touches a file on the other repo's derived import list (the plugin-interface `rg`, or for tfd, `rg -n 'agent-chat/registry' scripts`) also runs that repo's suite before pushing.
  - (b) Pin versions with a submodule or lockfile. This puts chatd and the extension on different versions: the skew this order exists to avoid.
  - (c) No rule.
  - Recommend (a). It adds a line to APPEND_SYSTEM § Testing, so it needs the owner's ruling.
- **Q3. Decision records.** The ruling names the design doc and work orders, not decisions. The planner moves the three live chat decisions (005, 011, 015) so their supersession notes keep landing beside the code, and keeps the rest as history. Alternatives: move none, so future 015 notes land in pi-config, or move every chat-era decision. Recommend moving the three.

### Left open

- **Pre-existing bug, for `#bug-triage`.** This planner may not touch the chatd socket, so the dispatcher posts it. `extensions/lib/git-fetch.ts:1–10` and `decisions/sessions/002` say seat-sync joins owner-asks' fetch in a pi session. pi loads each extension in its own module graph, so their `inFlight` maps differ and both fetch. The one row pinning the join (`seat-sync.test.ts:513`) runs both in one bun graph. The repro is the loader probe in § What the spike missed. The split neither fixes nor worsens it, since `git-fetch` stays one module.
- **Debt.** `owner-asks/lib.ts` carries tfd-specific readers: the `fable-sweeps.md` marker and `wo_record.py`. It also reads `PI_SUBAGENT_DEPTH` by truthiness, not through `subagentDepth`. Both are carried by `WO-chat-rooms.md` § Owner asks plan item 6, which rewrites the status bar's repo scan.
- Work-order ids are per repo after the split. A cross-repo cite names the repo (`agent-chat WO-2026-107`).
