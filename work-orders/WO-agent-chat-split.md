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

Planning pass, 2026-11-30, at pi-config `3dd6dfa`, revised after the plan review at `48439aa`, against tfd-charlie `50a7f394c`. The owner's answers (Q1–Q4) are in § Owner questions. Every other choice here is the planner's, and is marked as such where it is not obvious.

**Citations.** A doc that moves to agent-chat and cites a file that stays in pi-config writes `pi-config:<path>`, for example `pi-config:extensions/lib/waits.ts`. pi-config cites moved files as `agent-chat:<path>`. A cross-repo work-order or decision cite names the repo: `agent-chat WO-2026-107`. Work-order ids are per repo.

### What the spike missed

`M` is the moved set (§ File map). The commands run from the pi-config root.

- **Outward imports: 43 in 34 files, into 8 pi-config modules.** Found with `rg -c 'from "[./]+((extensions/)?lib/(waits|subagent-state|git-fetch|git-run|fleet-model)|subagent-async/rpc|(helpers/)?(subagent-env|session-teardown))\.ts"' $M`, and cross-checked by a resolver that classifies every relative specifier (S2 ships it as `bin/sibling-imports`). Counts:
  - `tests/helpers/subagent-env.ts`: 27.
  - `extensions/lib/waits.ts`: 9.
  - `extensions/lib/subagent-state.ts`: 2, from `apps/chatd/{daemon,finish}.ts` (`defaultOwnerProbe`). The spike missed these.
  - One each for `subagent-async/rpc.ts`, `git-fetch.ts`, `git-run.ts`, `fleet-model.ts` (from `tests/chat-smoke.ts`) and `tests/helpers/session-teardown.ts` (from `live-session.ts`).
  - `rpc.ts` imports `./index.ts`, so chat's closure today includes the whole subagent harness. S0 cuts that.
- **Path reads of files that stay: 1.**
  - Scan: `rg -n "import\.meta\.(dir|url|path)|__dirname|process\.cwd\(\)" $M`, then each hit resolved, plus `rg` for string literals naming `extensions|apps|tests|docs|bin|agents|skills|rules|settings.json|APPEND_SYSTEM|.env.test|bunfig` outside imports.
  - Result: only `tests/chatd/discussion.test.ts:831–843` ("APPEND_SYSTEM § Peers carries the broadcast rules") reads pi-config's `APPEND_SYSTEM.md`. That row stays in pi-config (§ File map).
  - Every other hit resolves inside `M`.
- **Inward imports: 5 in 3 files.**
  - `tests/checkpoint-waits.test.ts:22,33,34`: row 9, `describe "derived: chat mail"`, lines 498–593.
  - `tests/seat-sync.test.ts:30`: the row "joins owner-asks' background fetch", at `:513`.
  - `tests/setup-install.test.ts:20`: 6 rows on Tuwunel and `chatd.service` (`:397–461`). Its line `:161` also copies `apps/chatd/chatd.service` into its fixture.
- **Not imports.**
  - `tests/preload-subagent-roots.ts:52` points every test at a dead `CHATD_SOCKET`.
  - `extensions/lib/owner-row.ts:255,309` runs the repo's `scripts/reviews_status.py --all --plain`, and its comment at `:5` names `extensions/owner-asks/lib.ts`.
  - `extensions/subagent-async/rpc.ts:287` sets `PI_PEER_NAME`. `extensions/bug-triage.ts:87` guards it.
  - `bin/setup:31` uses `bun apps/chatd/cli.ts` as its example.
  - `APPEND_SYSTEM.md:7` cites decision external-tools/015. `APPEND_SYSTEM.md:188` names `docs/design/chat.md` in pi-config. `README.md:40–43` describes chat.
  - `docs/design/{checkpoint-waits,seat-sync}.md`, `decisions/sessions/002` and `docs/TODO.md` § Chat deferrals mention it.
  - Re-run at `48439aa`: 56 files mention chat paths, by `rg -l "apps/chatd|extensions/chat|owner-asks|chatd|tuwunel|chat-behaviour|chat-smoke" --glob '!node_modules' --glob '!apps/chatd/**' --glob '!extensions/chat/**' --glob '!extensions/owner-asks/**' --glob '!tests/chatd/**' --glob '!tests/chat-behaviour/**' .`. Most are history records.
- **`.gitignore:2` is `bin/*`**, with named exceptions. A new `bin/lib/` is ignored unless S0 adds `!bin/lib` and `!bin/lib/*`.
- **How pi loads extensions.**
  - `owner-asks` is not in `settings.json`. pi auto-discovers it as `~/.pi/agent/extensions/owner-asks/index.ts` (pi `docs/extensions.md` § Extension Locations).
  - A configured path that does not exist is skipped silently (`dist/core/package-manager.js` `collectFilesFromPaths`). On this box, `~/.pi/local-extensions/session-icon.ts` is skipped that way today.
  - Duplicates are removed by path string, not by realpath.
  - Each extension gets its own jiti graph (`moduleCache: false`). Probe: two extensions that import one module see two instances (`evals 2 same map false`).
  - The real `pi` binary reports extension load errors and registered commands over RPC. Probe: `printf '{"id":"1","type":"get_commands"}\n' | PI_CODING_AGENT_DIR=<tmp> CHATD_SOCKET=<dead> pi --mode rpc --no-session` listed `chat-send`, `chat-autoreply` and `asks`. The one `extension_error` was `chat init failed: chatd is not reachable`.
- **tfd.**
  - `reviews_table.py` is more than the registry parser. Its git runner, run memo and `text_at`/`files_at` (lines 34–265) serve about 25 tfd scripts (`rg 'reviews_table\.' scripts tests`).
  - `item_block`, `current_errors` and `duplicate_errors` need `md_sections`, which has 9 tfd importers.
  - `reviews_status.py` needs `carriers` only for `--unscheduled`.
  - `tests/test_review_tooling.py:989` (`test_git_runs_as_a_program_in_one_place`) asserts `reviews_status` spawns no git.
  - `scripts/test_row_census.py` stops on more than 20 moved rows by default.
  - tfd clones on this box: `~/Developer/tfd-{charlie,delta,sigma,theta,triage}`, plus worktrees under `~/Developer/wt/tfd-*`. They all reach agent-chat through the one fixed path `~/Developer/agent-chat`. A second pi-config clone, `~/Developer/pi-config-triage`, exists too. agent-chat links only `~/Developer/pi-config`.
- **Tools.** Neither `git filter-repo` nor `git subtree` is installed (git 2.56.1). `uv` is installed.

### Dependencies between the repos (Q1, Q4)

The owner's rulings:
- **Q1.** pi-config's general helpers stay in pi-config, and agent-chat imports them.
- **Q4.** pi-config may load or call agent-chat as an extension, and its project hooks may call agent-chat's shared code.

How each repo reaches the other:

- **agent-chat → pi-config, by import.** agent-chat's TS reaches pi-config's helpers through `agent-chat/node_modules/pi-config -> ~/Developer/pi-config`, as `pi-config/extensions/lib/waits.ts`.
  - After S0, the production closure is `extensions/lib/{waits,subagent-depth,subagent-state,env-path,git-fetch,git-run}.ts`.
  - The tests add `fleet-model.ts`, `tests/helpers/{subagent-env,session-teardown,setup-shims,checkpoint-harness,hermeticity}.ts`, `tests/preload-subagent-roots.ts` and `extensions/checkpoint.ts`.
  - Probes, both green: `bun test` and pi's `loadExtensions` resolve these through a symlinked `node_modules/pi-config` that has no `package.json`. `bun test` does not walk into `node_modules/pi-config`.
- **pi-config → agent-chat, by hook.** These are the pi-config hooks that call agent-chat:
  - Two `settings.json` entries, so pi loads agent-chat's `chat` and `owner-asks`.
  - pi-config's `scripts/reviews_status.py`, built by the owner asks plan, calls agent-chat's `registry/` (Q4).
  - `extensions/lib/owner-row.ts` runs the repo's `scripts/reviews_status.py` as a subprocess.
  - `bin/setup`'s settings-entry check (S3).
- **tfd → agent-chat, by hook.** `scripts/reviews_table.py` and `scripts/reviews_status.py` import `~/Developer/agent-chat/registry` (S7).
- **The Claude Code hooks** call agent-chat's `cli.ts` and `external.ts` by path.

**Acyclic per module graph, not per repo.** The repos now depend on each other both ways: agent-chat's TS on pi-config's helpers, and pi-config's registry hook on agent-chat's `registry/`. No module graph closes the loop, because `registry/` imports nothing from pi-config. S6 pins that with a row: `bin/sibling-imports` run from `registry/` lists no `pi-config` file. Each side's breakage is caught by Q2's rule, run as § Cross-repo test runs.

Rejected (Q1): moving pi-config's general helpers into agent-chat, injecting them as ports, or a third repo.

### File map

**Moves, with history: 80 files at the tip.**
- `paths.txt` is generated at `T` by `git ls-files -- apps/chatd extensions/chat extensions/owner-asks tests/chatd tests/chat-behaviour tests/chat-smoke.ts tests/owner-asks.test.ts tests/tuwunel-harness.test.ts tests/helpers/chatd.ts tests/helpers/chatd-entry.ts tests/helpers/tuwunel.ts docs/design/chat.md docs/design/model-error-mail.md decisions/external-tools/005-owner-asks-statusline.md decisions/external-tools/011-fable-sweep-footer-count.md decisions/external-tools/015-matrix-chat-for-peers.md work-orders/WO-2026-107-chatd-cutover.md work-orders/WO-2026-108-chat-typing.md work-orders/WO-chat-clean-restarts.md work-orders/WO-chat-discussion.md work-orders/WO-chat-discussion-chain.md work-orders/WO-chat-rooms.md work-orders/WO-chat-test-runtime.md work-orders/WO-matrix-bridge.md work-orders/WO-peers-membership.md work-orders/WO-seat-names.md > paths.txt`.
- Check: `wc -l paths.txt` is 80, with `apps/chatd` 20, `extensions/chat` 2, `extensions/owner-asks` 3, `tests/chatd` 22 and `tests/chat-behaviour` 12.
- The layout is unchanged, so imports inside the moved set stay valid.

**Rehomed by hand in S2.** Their history stays in pi-config.
- Row 9 of `checkpoint-waits.test.ts` goes to `tests/chat-behaviour/checkpoint-mail.test.ts`.
- The 6 Tuwunel and chatd rows of `setup-install.test.ts` go to agent-chat's `tests/setup-install.test.ts`.
- The Tuwunel and chatd sections of `bin/setup` go to agent-chat's `bin/setup`.
- `docs/TODO.md` § Chat deferrals goes to agent-chat's `docs/TODO.md`.
- README lines 40–41 and 43 go to agent-chat's README.

**Stays in pi-config.**
- The etiquette row (`discussion.test.ts:831–843`). It is a doc test of pi-config's `APPEND_SYSTEM.md`, so S0 moves it to `tests/append-system-peers.test.ts`. It needs no chatd.
- The hooks: the `settings.json` entries, `PI_PEER_NAME` in `rpc.ts:287`, the `bug-triage.ts` guard, the `CHATD_SOCKET` line in the preload, and `owner-row.ts`.
- The pointer lines in `APPEND_SYSTEM.md:7,188`, the README, `checkpoint-waits.md`, `seat-sync.md` and `owner-row.ts:5`.
- `tests/subagent-owner-asks-gate.test.ts`. It belongs to the subagent R4 gate, not the extension.

**Stays as history** (Q3).
- Decisions 003, 007, 008, 012, 013 and 014.
- `decisions/sessions/002` and `005`.
- The peer-link era (`extensions/peer-link/`, `WO-2026-063`/`065`).
- The `structure-trend.md` snapshots.
- Old work orders that cite chat paths.

`decisions/external-tools/README.md` marks 005, 011 and 015 "moved to agent-chat", and their numbers are not reused. agent-chat's `decisions/README.md` lists pi-config's 003, 007, 008 and 012–014 as prior history.

### Cutting the coupling

| Coupling | Owner | How the other side reaches it |
|---|---|---|
| `registerWaitSource`, `pendingWaits`, `_testClearWaitSources`, `Wait` (`extensions/lib/waits.ts`) | pi-config (checkpoint waits) | `pi-config/extensions/lib/waits.ts`. The registry lives on `globalThis` (`__pi_wait_sources_v1__`), which is what makes it work across pi's per-extension graphs. A pi-config stand-in row pins the contract once row 9 leaves (S0). |
| `subagentDepth`, `nextSubagentDepth`, `MAX_ORCHESTRATOR_NESTING_DEPTH` | pi-config (decision 028) | S0 moves them from `subagent-async/rpc.ts` to `extensions/lib/subagent-depth.ts`. `rpc.ts` imports them from there. `index.ts:245–257` keeps re-exporting them, now from `../lib/subagent-depth.ts`, because the surface test pins those names on `index.ts`. Chat imports `pi-config/extensions/lib/subagent-depth.ts`. |
| `defaultOwnerProbe`, `OwnerProbe` (`lib/subagent-state.ts`, plus `env-path.ts`) | pi-config | `pi-config/extensions/lib/subagent-state.ts`. chatd loads it at start, from the pi-config main checkout. |
| `fetchCheckout`, `runGit` | pi-config (seat-sync, checkpoint-meta and the reaper use them too) | `pi-config/extensions/lib/git-*.ts` |
| `FLEET_MODEL`/`FLEET_PROVIDER` | pi-config | `pi-config/extensions/lib/fleet-model.ts` (smoke only) |
| `subagent-env`, `session-teardown`, the preload | pi-config | `pi-config/tests/helpers/*.ts`. `bunfig.toml` holds `preload = ["./node_modules/pi-config/tests/preload-subagent-roots.ts"]`. |
| The gate env (`.env.test`) and the hermeticity rows | pi-config | S0 generalises `tests/subagent-boundary-hermeticity.test.ts` into `tests/helpers/hermeticity.ts`, which takes the roots to scan. pi-config's test calls it on `tests/`. agent-chat's `tests/hermeticity.test.ts` calls it on its own `tests/`. agent-chat's setup links an untracked `.env.test -> $HOME/Developer/pi-config/.env.test`, gitignored, so `bun test` injects the same three vars without a copy. Row 1 ("this run carries the injected gate env") fails if the link is missing. agent-chat's billed rows (`live.test.ts` and the `connectLive` rows) scrub as today, and row 3 pins that. |
| `link_at`/`fail` | pi-config | S0 extracts them to `bin/lib/install.sh`. agent-chat's `bin/setup` sources `$HOME/Developer/pi-config/bin/lib/install.sh`. |
| Setup test shims (`gh`, `systemctl`, `uname`, `bun`, `run`) | pi-config | S0 extracts them to `tests/helpers/setup-shims.ts`. |
| Row 9's checkpoint harness | pi-config | S0 extracts it to `tests/helpers/checkpoint-harness.ts`. The moved row also imports `pi-config/extensions/checkpoint.ts`. |
| The seat-sync join row (`seat-sync.test.ts:513`) | pi-config | S0 replaces its producer `ownerAsks(root, cache)` with `fetchCheckout(root, { background: true })`, the call `owner-asks` makes. The assertions do not change. |
| `bin/pre-push` | pi-config | agent-chat's setup links its hook to `$HOME/Developer/pi-config/bin/pre-push` and sets `pi.mainline=main`. |
| The registry format and ask-list (`registry/`) | agent-chat (Q4) | tfd's `reviews_table.py`/`reviews_status.py` and pi-config's future `scripts/reviews_status.py` import it from `~/Developer/agent-chat/registry`. `owner-asks` and `owner-row.ts` keep finding the repo's `scripts/reviews_status.py` by that path. |

**The sibling-import command.** S2 ships `bin/sibling-imports <root> <sibling>` in agent-chat. It is the classifying resolver behind the counts above, made transitive. It follows relative and `<sibling>/…` specifiers in TS, and `sys.path` imports of `~/Developer/agent-chat/registry` in python. It prints the sibling files in the import closure, one per line. Both READMEs give the command for their direction:
- agent-chat's README: `bin/sibling-imports . pi-config`.
- pi-config's README: `~/Developer/agent-chat/bin/sibling-imports ~/Developer/pi-config agent-chat`.

It replaces the plain `rg`, which saw direct imports only.

### How each runtime loads it

- **pi.**
  - S5 changes `settings.json` in one commit. The entry `extensions/chat/index.ts` becomes `~/Developer/agent-chat/extensions/chat/index.ts`, and `~/Developer/agent-chat/extensions/owner-asks/index.ts` is added. Both pi-config directories are deleted in the same commit, so nothing loads twice.
  - pi resolves `~` and absolute paths (pi `docs/settings.md` § Resources).
  - A missing path is skipped silently, so S3 adds one check to `bin/setup`: every `settings.json` `extensions` entry under `~/Developer/` must resolve, else the run fails naming it.
- **chatd.**
  - agent-chat's `bin/setup` writes and enables `chatd.service` only from agent-chat's main checkout. The test is `[ "$(git rev-parse --path-format=absolute --git-common-dir)" = "$(git rev-parse --show-toplevel)/.git" ]`. A worktree run installs links only, and says so.
  - The unit name and `SYSTEMD_USER_DIR` are unchanged.
  - pi-config's chatd and Tuwunel sections leave in S3, so no pi-config `bin/setup` run can point the unit back.
- **Claude Code.** The owner edits `~/.claude/settings.json` (§ Owner actions). `cli.ts` prints its own `argv[1]` in the commands it suggests, so new sessions pick up the new path.
- **Tests.**
  - Each repo's `bun test` runs its own rows only.
  - agent-chat's setup makes four untracked links: `node_modules/pi-config`, `node_modules/@earendil-works` and `node_modules/typebox` into pi-config's `node_modules`, and `.env.test`. pi-config's `bin/setup` stays the one resolver of the global pi install.
  - Tuwunel comes from the same cache as today, `~/.cache/pi-config/tuwunel/v2.1.0`. agent-chat's setup fetches it.
  - The registry rows run as `python3 -m unittest discover -s registry/tests`. agent-chat's README names both runners as the full suite.

### Cross-repo test runs (Q2)

Q2 says "on the landing tip". The shared links cannot serve that: `~/Developer/agent-chat/node_modules/pi-config` and `~/Developer/pi-config` are live, through the statusLine, the extensions and chatd. **Never repoint the shared link.** S2 ships two commands instead, and both READMEs document them.

- **`bin/test-with-pi-config <pi-config dir>`** (agent-chat). For a pi-config landing whose diff touches a file `bin/sibling-imports . pi-config` lists:
  1. Clone agent-chat's `origin/main` into `~/Developer/notes/cross-test/agent-chat-<sha>`.
  2. Make the four links point into the given pi-config dir (the landing's worktree).
  3. Run both runners.
  4. Remove the clone on success.
- **`bin/test-with-agent-chat <agent-chat dir>`** (pi-config, sourcing `bin/lib/install.sh`). The reverse, for an agent-chat landing whose diff touches a file pi-config's closure lists. It clones pi-config's `origin/main` into scratch, links `node_modules/agent-chat` (the registry hook's import) at the given dir, runs `bun test`, and removes the clone.
- **Cost.** A clone, the links, then the other repo's suite. pi-config's full suite was 281 s (`WO-chat-test-runtime.md` step 1), and the chat files' share was at least 37 s of that. S2 records agent-chat's measured wall time and process spawns in its README.

S2 also changes "the `rg`" to "the command" in `APPEND_SYSTEM.md:73` (Q5).

### History

1. Install the tool: `uv tool install git-filter-repo==2.47.0`. `filter-branch` was rejected: deprecated and slow, with no advantage here.
2. `T` is pi-config's pushed `origin/main` after S0. Clone it fresh: `git clone --single-branch -b main https://github.com/pcone/pi-config.git ~/Developer/notes/agent-chat-split/filter`, then `git -C …/filter rev-parse HEAD` equals `T`. Generate `paths.txt` in that clone (§ File map).
3. `git filter-repo --paths-from-file paths.txt --preserve-commit-hashes`. The flag keeps commit messages citing pi-config shas: those commits exist in pi-config, and rewriting only the moved ones would mix the two repos' shas.
4. Keep `.git/filter-repo/commit-map`. S2 commits it at `docs/history/pi-config-commit-map` and keeps a copy in `~/Developer/notes/agent-chat-split/`.
5. Check:
   - `diff <(git -C ~/Developer/pi-config ls-tree -r T -- $(cat paths.txt)) <(git -C …/filter ls-tree -r HEAD)` prints nothing (the same blobs).
   - `diff <(git -C ~/Developer/pi-config log --format=%s T -- $(cat paths.txt)) <(git -C …/filter log --format=%s)` prints nothing. Any difference is a prompt to inspect: filter-repo prunes merges that become empty or degenerate, so a `--no-ff` landing merge may drop out. Each missing subject is checked to be a merge whose side commits are present.
   - `git -C …/filter log --follow --format=%s docs/design/chat.md` matches pi-config's.
6. Push to `pcone/agent-chat` `main`, then clone it to `~/Developer/agent-chat`.

**tfd's history** arrives the same way in S6, from a fresh clone of tfd's pushed mainline: `--path scripts/reviews_status.py --path scripts/reviews_table.py --path-rename scripts/:registry/ --preserve-commit-hashes`, keeping that commit map too. It joins as a `--no-ff` merge with `--allow-unrelated-histories`, and that merge is the landing on the first-parent line.

### tfd side

**Generic, moving to agent-chat `registry/`.**
- `registry_format.py`:
  - The vocabulary: `QUESTION_STATES`, `IMPL_STATES`, `PRIORITIES`, `TABLE_COLUMNS`, `NO_VALUE`, `PRIORITY_NONE`, `DATE_RE`, `REVIEWS_DIR`.
  - The pure table parser: `split_row`, `_is_separator`, `find_table_header`, `parse_items`, `priority_error`.
  - None of these touches git or `md_sections`.
- `ask_list.py`: the default, `--unanswered`, `--all`, `--plain` and `--ref` views.
  - It reads through a reader of two calls, `files(ref)` and `text(path, ref)`. It never spawns git: the host's reader does, under the host's one runner. tfd's row at `:989` gains `ask_list` in its module tuple.
  - It has one extension point: `main(argv, reader, views=())`. Each extra view is a `(flag, help, run(args, reviews) -> int)` triple that `ask_list` adds to its own parser. tfd passes `--unscheduled` this way, with no second argparse.

The file names differ from tfd's on purpose: on a shared `sys.path`, `reviews_table` would be ambiguous.

**tfd-specific, staying.**
- The git runner, memo and pin layer (`_git`, `pin_scope`, `text_at`, `files_at`). The gh #477 environment strip and `SPAWN_COUNT` live here too.
- `md_sections`, and the registry rules that need it: `item_block`, `current_errors`, `duplicate_errors`, `parsed`, `anchor_row`, `live_rows`.
- `carriers.py`.
- The `--unscheduled` view.

`reviews_table.py` imports the format names from `~/Developer/agent-chat/registry`, and fails naming that path if it is missing. Its 25 callers keep `reviews_table.X` unchanged. `scripts/reviews_status.py` becomes tfd's hook: tfd's reader, the `--unscheduled` view, and a call to `ask_list.main`.

**tfd's validator verdict depends on the agent-chat checkout.** `docs_validate.py` and the pre-push path read the format from `~/Developer/agent-chat` as it stands. Q2's rule covers an agent-chat change to `registry/`: the landing runs tfd's suite through a scratch tfd clone, as in § Cross-repo test runs.

**pi-config's reader** belongs to `WO-chat-rooms.md` § Owner asks plan item 1. That order also decides where its git reads run, without adding a second runner with its own copy of the environment strip.

**Who lands it.** A tfd session lands S6 in agent-chat, then S7 in tfd.

### Cut-over order

**Freeze.** Chat code stays identical from `T` until S5. agent-chat changes only import specifiers, test placement, setup and docs, so any mix of old-path and new-path processes speaks one protocol. From `T`, every path in `paths.txt` is frozen in pi-config, the 10 moved work orders included. They change only through S5's deletion. The check is `git diff --quiet T origin/main -- $(cat paths.txt)`. It runs at S4 and again at S5, and any commit it finds is ported into agent-chat first.

**Propagation.** A pi-config push reaches the live config without a pull. seat-sync fast-forwards `~/Developer/pi-config` at the next session start there (`docs/design/seat-sync.md`), on every box. So everything S5 depends on must be in place on every box before S5 is pushed.

1. S0 lands in pi-config. `T` is taken.
2. S1: the repo is created and cloned.
3. S2: agent-chat is green.
4. S3: pi-config's setup sections leave.
5. S4: chatd switches.
   1. Run the freeze check.
   2. Run `bash ~/Developer/agent-chat/bin/setup` from the main checkout. It writes and enables the unit.
   3. Run `systemctl --user restart chatd`.
   4. Check: `systemctl --user show -p ExecStart chatd` names agent-chat, `journalctl --user -u chatd -n 20` shows a clean start, and `#ops` has the start line. In a live pi session, `chat_who` answers within the reconnect window (at most 30 s).
   5. Rollback, valid until S5: `sed -i 's#/Developer/agent-chat/#/Developer/pi-config/#' ~/.config/systemd/user/chatd.service && systemctl --user daemon-reload && systemctl --user restart chatd`.
6. **Gate before S5,** on every box that runs sessions, the macOS box included:
   - `~/Developer/agent-chat` is cloned.
   - Both setups have run: pi-config's, then agent-chat's.
   - The owner has edited the Claude settings (§ Owner actions) and restarted every Claude Code session. Claude Code reads hooks at session start.
   - The owner confirms each box.
   - `ps -eo pid,lstart,args | rg 'Developer/pi-config/(apps/chatd|extensions/owner-asks)'` prints nothing on each box.
   - S5 is not pushed before then.
7. S5: pi-config deletes and switches.
   - It passes the pre-push gate in S5 first.
   - Each pi session picks up agent-chat's extension at its next start or `/reload`. Until then it runs the identical code already in memory: chat and owner-asks make no dynamic import (`rg 'import\(' $M` → 0).
8. The freeze lifts. The first behaviour change deploys like any chat change today: restart chatd, then restart pi sessions.
9. S6 can run any time after S1. S7 follows S6 and the gate's clone-and-setup step on every box with a tfd clone. The owner asks plan follows S5 and S7.

### Preparatory refactor

These are the S0 items, all in pi-config. Each is behaviour-preserving, and its pinning rows pass unchanged unless stated. S0 touches the installer (`bin/setup`, `bin/lib/install.sh`, `.gitignore`), one production module (`subagent-depth` extraction), and tests.

1. **`.gitignore`** gains `!bin/lib` and `!bin/lib/*`. `bin/setup` sources `bin/lib/install.sh` (`fail`, `link_at`), and the `setup-install` skeleton copies `bin/lib/install.sh` beside `bin/setup`. Pinned by `tests/setup-install.test.ts`, all rows.
2. **`extensions/lib/subagent-depth.ts`** takes `subagentDepth`, `nextSubagentDepth` and `MAX_ORCHESTRATOR_NESTING_DEPTH` from `rpc.ts`. `rpc.ts` and chat import it from there, and `index.ts` re-exports it for its pinned surface. Pinned by `tests/subagent-nesting.test.ts` and `tests/subagent-async-surface.test.ts`, both unchanged: they import the names from `index.ts`.
3. **`tests/helpers/setup-shims.ts`**, extracted from `setup-install.test.ts`. Its rows are unchanged.
4. **`tests/helpers/checkpoint-harness.ts`**, extracted from `checkpoint-waits.test.ts`. It holds what row 9 uses. Its rows are unchanged.
5. **`tests/helpers/hermeticity.ts`**, extracted from `subagent-boundary-hermeticity.test.ts`, with the roots it scans as a parameter. pi-config's file calls it on `tests/`. Its 5 rows are unchanged.
6. **The etiquette row** moves to `tests/append-system-peers.test.ts`, unchanged apart from its path to `APPEND_SYSTEM.md`.
7. **New characterization row** in `tests/owner-asks.test.ts`: `ownerAsks` starts one background `git fetch --quiet`, and starts none again within `FETCH_INTERVAL_MS`. Red under each of two mutations: drop the `fetchIfStale` call, or set the interval to 0.
8. **The seat-sync join row** changes producer (table above). Its assertions are unchanged. Red when `fetchCheckout` stops joining: register the promise after `spawnBackground` resolves.
9. **New stand-in row** in `checkpoint-waits.test.ts`: a stand-in source registered through `registerWaitSource`, of kind `peer`, stops an unset `continue` and is named in the kickoff. This is the contract chat relies on. Red when `pendingWaits` skips `sources`.

### Stages

Each stage is one landing. Every claimed count is re-run at the landed tip.

**S0 — pi-config, preparatory refactor** (one landing, characterization first).
- Acceptance:
  - The nine items above.
  - Their mutations shown red, each row run alone.
  - In a fresh clone of the pushed tip, `git ls-files bin/lib/install.sh` prints the path, and `bash bin/setup` there succeeds with `GLOBAL_MODULES` pointed at a fixture.
  - The full suite green.

**S1 — history cut** (a session with the owner's go-ahead for repo creation).
- Acceptance: the § History checks, and `T` recorded in this order.

**S2 — agent-chat, first landing.**
- Rewrite the 43 outward imports to `pi-config/…`, with chat's depth import going to `subagent-depth.ts`. After the rewrite:
  - `rg -c '<the outward pattern>' .` → 0.
  - `bin/sibling-imports . pi-config` prints exactly the closure in § Dependencies between the repos.
- Add `bunfig.toml`, `.gitignore` (`node_modules`, `.env.test`), `bin/setup`, `bin/sibling-imports`, `bin/test-with-pi-config`, `tests/setup-install.test.ts` and `tests/hermeticity.test.ts`. In the setup test:
  - The 6 moved rows are unchanged apart from imports.
  - New rows cover the four links and the pre-push link, each red when its `link_at` line is deleted.
  - A new row checks that a worktree run writes no unit and enables nothing: red when the main-checkout test is removed.
- Rehome row 9.
- Docs:
  - README: the `T` note, both runners, the sibling-import and cross-test commands with their cost, and the run rules.
  - `docs/design/chat.md`: § The `chat` CLI and § Hook setup name agent-chat, and cites to staying files use `pi-config:`.
  - `docs/TODO.md`, `decisions/README.md` and `docs/history/pi-config-commit-map`.
  - A first `docs/investigations/structure-trend.md` entry. It records `apps/chatd/daemon.ts` at 1,504 lines, over the 1,000-line floor, and is not a strike: the move adds nothing.
- pi-config gets a twin: `bin/test-with-agent-chat`, its README lines, and the `APPEND_SYSTEM.md:73` wording (Q5). This is its own small landing, before S3.
- **Run rules for the README.** The reviewer's list was not in my brief. These are the planner's three:
  1. Never repoint `node_modules/pi-config`, `.env.test` or the unit in the main checkout: they are live. A cross-repo run uses the scratch-clone commands.
  2. Only the main checkout installs `chatd.service`. After a landing that changes `apps/chatd/`, restart chatd (`systemctl --user restart chatd`).
  3. A landing that touches a file on the other repo's sibling-import list runs that repo's suite through the cross-test command before pushing (Q2).
- Acceptance:
  - `bun test` and the registry runner are green.
  - The row count over the moved test files equals the count at `T` (405 by `rg -c '^\s*(it|test)(\.skipIf\([^)]*\))?\('`), minus the etiquette row, plus row 9, the 6 rehomed rows, and the new setup and hermeticity rows.
  - No `chatd.service` is installed: the setup rows use `SYSTEMD_USER_DIR`.
  - Mutation, run under `timeout 120`, because bun spins on a dangling specifier (`bin/setup:11–14`): removing `node_modules/pi-config` turns the suite red.

**S3 — pi-config: the setup sections leave.**
- Delete the Tuwunel and chatd sections of `bin/setup` and their 6 rows.
- Strip the chat parts of the `setup-install` skeleton: the `apps/chatd/chatd.service` copy at `:160–161`, and the `tuwunelCached` and `ghAsset` options with their shims if nothing else uses them.
- Reword `bin/setup:31` without the chat example.
- Add the settings-entry check under `~/Developer/`, with a row that fails on a fixture entry pointing at nothing.
- Acceptance: `rg -n 'tuwunel|chatd' bin/setup tests/setup-install.test.ts` → 0, and the full suite green.

**S4 — chatd switch** (operations, run by the session that has the owner's go-ahead; no repo change).
- Acceptance: the step 5 checks of § Cut-over order.

**S5 — pi-config: delete and switch** (after the step 6 gate).
- Run the freeze check.
- Delete the 80 paths, and remove row 9 and the `checkpoint-waits.test.ts` chat imports.
- Switch `settings.json`.
- Update the pointers, using the `agent-chat:` form:
  - `APPEND_SYSTEM.md:7` (external-tools/015) and `:188` (`docs/design/chat.md`). Update `APPEND_SYSTEM.md.sec` if it tracks section sizes.
  - README lines 40–43.
  - `checkpoint-waits.md`, `seat-sync.md`, `owner-row.ts:5` and `decisions/external-tools/README.md`.
  - A structure-trend snapshot, and this order's landed note.
- **Gate before the push.** It runs the real `pi` against the new settings, without touching the live config or chatd.
  1. Make a temp dir `D` whose `settings.json` holds only the two agent-chat entries.
  2. Run `printf '{"id":"1","type":"get_commands"}\n' | PI_CODING_AGENT_DIR=$D CHATD_SOCKET=/tmp/s5-no-chatd.sock timeout 30 pi --mode rpc --no-session`.
  3. The commands must include `chat-send`, `chat-autoreply` and `asks`. The only `extension_error` allowed is `chat init failed: chatd is not reachable`.
  4. Run `echo '{"workspace":{"current_dir":"'$HOME'/Developer/tfd-charlie"}}' | bun ~/Developer/agent-chat/extensions/owner-asks/external.ts statusline`. It must print one line with the asks count.
- **Revert**, if the pushed S5 breaks loading: `git revert --no-edit <S5 sha> && git push`. The revert restores pi-config's copies and the old `settings.json` entries. Then restart or `/reload` the affected sessions. chatd and the Claude hooks keep running from agent-chat, which is identical code.
- Acceptance:
  - `rg -n 'apps/chatd|extensions/(chat|owner-asks)/|helpers/(chatd|tuwunel)|external-tools/015' --glob '!decisions/**' --glob '!work-orders/**' --glob '!docs/investigations/**' .` lists only the `agent-chat:` pointer lines and the two `settings.json` entries.
  - The full suite green.
  - After the push and the fast-forward, a new `pi` session lists the `chat_*` tools, and `chat_who` answers.
  - A Claude session's `bun ~/Developer/agent-chat/apps/chatd/cli.ts who --from <name>` answers.

**S6 — agent-chat: the registry import** (a tfd session).
- Run the tfd history import, then trim the imported files to `registry_format.py` and `ask_list.py`.
- Move 38 rows of tfd's `tests/test_review_tooling.py` to `registry/tests/`, each still red when run alone under its mutation:
  - **29 parser rows**, `:119–333`, from `test_blank_line_ends_the_table` to `test_unknown_question_state_leaves_priority_unforced`. Mutations, by subject:
    - Table end: `find_table_header`/`parse_items` stops ending the table at a blank, whitespace-only, heading or empty-ATX line.
    - Pipe and delimiter hints: drop the lost-pipe hint, or the delimiter-slot checks.
    - Cell count: drop the cell-count check.
    - Priority rows (`:276–333`): `priority_error` returns None.
    - CRLF rows: strip `\r` no longer.
    - A row no listed mutation turns red gets its own mutation, named in the landing.
  - **2 order rows**, `:1028` and `:1036` (`open_rows`, `sort_key`). Mutation: drop the priority rank from `sort_key`.
  - **7 view rows**: `:1811`, `:1829`, `:1895`, `:1920`, `:1939`, `:1975`, `:1998`. Mutations: `--unanswered` drops `deferred`; `pretty_lines` drops band headers; `--plain` changes its separator.
  - The rows that stay in tfd: `:2026` (`--ref`, through tfd's git reader), the validator rows at `:1840–1881`, and every row on the git and pin layer.
- Add the `registry/` closure row (§ Dependencies between the repos).
- Acceptance: the `--plain`, `--all --plain` and `--unanswered --plain` output of `ask_list`, through a reader over tfd's registry at one sha, is byte-identical to tfd's `scripts/reviews_status.py` (`diff`).

**S7 — tfd: delegate to agent-chat** (a tfd session, after S6 lands and `~/Developer/agent-chat` exists on this box and the macOS box).
- `reviews_table.py` imports the format. `scripts/reviews_status.py` becomes the hook, passing `--unscheduled` through `views`.
- Delete the 38 moved rows. `:989` gains `ask_list`.
- Fix the forward-doc pointer `docs/index.md:61`. Registry rows such as `process-controls.md:3336` are history and stay.
- `scripts/test_row_census.py`: the 38 removals exceed its 20-move stop. The tfd session teaches the census that a row found under `~/Developer/agent-chat/registry/tests` has moved repo and is covered, with a row pinning that. If tfd's rules make that a departure, the session stops with `PLAN MISMATCH`.
- Acceptance:
  - One definition of the parser across both repos: `rg -n '^def (parse_items|split_row|find_table_header|_is_separator|priority_error)\b|^(TABLE_COLUMNS|QUESTION_STATES|IMPL_STATES) =' ~/Developer/agent-chat/registry ~/Developer/tfd-charlie/scripts` prints exactly one hit per name, all in `registry_format.py`.
  - Byte-identical output for the default, `--unanswered`, `--all` and `--unscheduled` views, each with `--plain` and with `--ref origin/hamster`, before and after.
  - The full tfd suite and `docs_validate.py` are green.
  - The owner-asks count in a tfd cwd is unchanged.

### Owner actions

- **Repo.** Create the private `pcone/agent-chat`, or approve a session running `gh repo create pcone/agent-chat --private`.
- **Claude Code, on each box** (cut-over step 6):
  - In `~/.claude/settings.json`, replace `~/Developer/pi-config/apps/chatd/cli.ts` with `~/Developer/agent-chat/apps/chatd/cli.ts` in five places: the four hook commands and `"Bash(bun ~/Developer/agent-chat/apps/chatd/cli.ts watch:*)"`.
  - Set `"statusLine": { "type": "command", "command": "bun ~/Developer/agent-chat/extensions/owner-asks/external.ts statusline" }`.
  - One command does both: `sed -i.bak 's#~/Developer/pi-config/apps/chatd/#~/Developer/agent-chat/apps/chatd/#g; s#~/Developer/pi-config/extensions/owner-asks/#~/Developer/agent-chat/extensions/owner-asks/#g' ~/.claude/settings.json`.
  - Make the same change in `~/.claude/commands/asks.md` where it exists (not on this box).
- **The macOS box.** Clone `~/Developer/agent-chat` and run both setups before S5 is pushed. Seat-sync fast-forwards pi-config there without a pull.

### Owner questions

**Answered (owner, 2026-11-30, in the terminal).** Each was offered with a recommendation, and each answer took it:
- Q1: "Chat uses pi-config". agent-chat imports pi-config's general helpers, and pi-config imports nothing from agent-chat.
- Q2: "Run the other repo's tests". A landing that touches a file another repo imports also runs that repo's full suite before pushing. Recorded in `APPEND_SYSTEM.md` § Testing.
- Q3: "Only the live chat ones". Decisions 005, 011 and 015 move. The rest stay as history.
- Q4, after the plan review (owner 2026-11-30, in the terminal). The question: pi-config's own registry hook needs the shared registry code, which lives in agent-chat, and Q1 had said pi-config imports nothing from agent-chat. Offered: pi-config's hook calls agent-chat (recommended), or keep the registry code in pi-config. He answered: "it's okay for pi-config to start importing agent-chat as an extension or similar". Q1 now holds for pi-config's general helpers. pi-config may load or call agent-chat as an extension, and its project hooks may call agent-chat's shared code.

**Open.**
- **Q5. Wording of `APPEND_SYSTEM.md:73`.** The Q2 rule says "Each repo's README gives the `rg` that lists what it imports". A plain `rg` sees direct imports only, and misses the closure: chat → `rpc.ts` → the whole harness, before S0. The rule itself stays as ruled.
  - (a) S2 changes "the `rg`" to "the command", which is `bin/sibling-imports`.
  - (b) Keep "the `rg`", and have the READMEs give an `rg` that is a lower bound.
  - Recommend (a).

### Left open

- **Pre-existing bug, for `#bug-triage`.** The dispatcher posts it: this planner may not touch the chatd socket.
  - The claim: `extensions/lib/git-fetch.ts:1–10` and `decisions/sessions/002` say seat-sync joins owner-asks' fetch in a pi session.
  - Why it fails: pi loads each extension in its own module graph, so their `inFlight` maps differ and both fetch.
  - The one row pinning the join (`seat-sync.test.ts:513`) runs both in one bun graph.
  - The repro is the loader probe in § What the spike missed.
  - The split neither fixes nor worsens it.
- **Debt carried by `WO-chat-rooms.md` § Owner asks plan item 6.** `owner-asks/lib.ts` carries tfd-specific readers: the `fable-sweeps.md` marker and `wo_record.py`. It also reads `PI_SUBAGENT_DEPTH` by truthiness, not through `subagentDepth`.
- **Run rules.** The reviewer's three run rules were not in this pass's brief. S2's list is the planner's, and the reviewer should check it against their own.
