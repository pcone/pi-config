# WO-2026-118: the first real feature on the work map

Numbered WO-2026-118 at stage 2 dispatch, 2026-12-25 (`rules/work-order-numbering.md`). Status: **stage 2 landed offline**, 2026-12-25: pi-config `05befde` and agent-chat `612dcf8` (§ Record). Publication is separate. The reader correction landed (agent-chat WO-2026-129, `0715b98`). Carrier: rokusho dispatches through Claude; Mira gates. Ask: owner 2026-12-24 (`$vOFGTiq8NdGEBrYiBwEdvkaXf0D9S4F6lAsS2KkFvDM`): "Start the work order conversion work please."

## Rulings this order applies

- Convert the real backlog before map filters (owner 2026-12-22, `docs/design/work-scheduling.md` § Work map delivery plan).
- Convert a whole feature at a time; a published feature includes all its confirmed items. Start with one pinned pi-config feature and validate it offline through the shared reader and the existing projection (owner 2026-12-22, same section).
- Done is derived from an `Item: <repo>:<name>` trailer on the landing commit (`WO-work-scheduling.md` point 7, owner 2026-12-18).
- The file shapes are `docs/design/work-scheduling.md` § Which file answers which question, a draft. This order settles them for the files it writes, except where an owner question below is open.

## The feature

`pi-config:no-real-timers`: tests use no real timers (owner 2026-12-14). It spans two repos and both question kinds the map reads, so it exercises the cross-repo and question paths on a feature already half landed:

- `pi-config:no-real-timers` (item): `work-orders/WO-no-real-timers-in-tests.md`. Landed: subagent lifecycle (`e0934b5`), worktree locks (`3b09a37`), and the wait-wake fixture (`f6e3d5a`). The wait-wake row 3 timer conversion is open. TL15 authorizes the background-jobs exit-file rename. The conversion waits on `pi-config:docs/reviews/tooling.md#TL16`, which asks what to report if the rename fails.
- `agent-chat:no-real-timers` (item): agent-chat `work-orders/WO-no-real-timers-in-tests.md`, stages 2a-2g′ landed, the send-ts stage waiting on `pi-config:docs/reviews/tooling.md#TL14`, the helper deletion and guard test waiting on agent-chat #52.

Before writing the files, reconcile this inventory against both timer orders and first-parent history at the selected tips.

## Stages

1. **Reader landed** (agent-chat `d7efd7d`, `WO-2026-128-work-map-reader.md`). `apps/work-map/reader.ts` reads pinned plan files, `Item:` trailers and frozen landing evidence. It validates the file grammar; `projectMap` validates references and cycles. `claims` and `gates` are empty. Both full suites passed: agent-chat 2168 pass / 7 skip / 0 fail, pi-config at `5343ba4` 2785 pass / 15 skip / 0 fail. Rows run on fixture trees, no network.
2. **Files.** Write the feature and item files for `no-real-timers` in pi-config and agent-chat, and the landing evidence for the stages already landed (see question B). Validate offline: `readPlan` on both pinned tips, then `projectMap` with the asks question store, shown in the offline preview. Record the pinned tips and the preview check in the order's record.
   - **Stopped before dispatch, 2026-12-24 (Mira): PREMISE FALSIFIED.** `readPlan` names trees from registry discovery, which lists only checkouts with `scripts/reviews_status.py`, so agent-chat's plan files cannot be read. Agent-chat `work-orders/WO-2026-129-work-map-plan-trees.md` (#70) restores explicit `{repo, dir, tip}` trees. Its changes to rows R9 and R12 are ruled (TL19, owner 2026-12-25).
   - **Resumed, 2026-12-25.** WO-2026-129 landed at agent-chat `0715b98` (full suite 2,169 / 7 / 0). `readPlan` takes `{repo, dir, tip}` trees: the caller names each repo, and discovery resolves question origins only. Stage 2 runs as written above, with that tree shape, by the brief in § Stage 2 brief. Before dispatch, its brief reconciles the inventory against both timer orders and the first-parent line at the selected tips. Registering agent-chat as a question repo (WO-2026-130) is separate, and stage 2 does not wait on it.
   - **Stopped at the review cap, 2026-12-25 (Mira).** See § Stage 2 stop. A replacement brief, not a fourth round, carries the stage.
   - **Landed offline, 2026-12-25.** See § Record for the replacement pair and validation.

Publishing the feature on the signed-in page is the next order. Rokusho writes it (`work-scheduling.md` § Publication plan), on the owner's go-ahead (2026-12-26, `$Fhq4aPla2Y_ov5wvIl5BnjgIPgSEMmbjSK422ZC3KLc`: "Yeah go ahead").

## Preparatory refactor

Stage 1 shares the id, field and need checks with `projectMap`. Stage 2 adds plan facts and reuses the landed reader and projection.

## Owner questions (answered 2026-12-24, `docs/reviews/tooling.md` TL17 and TL18: "Agree on both")

- **A. Stage syntax** (TL17, ruled: adopt as written). `work-scheduling.md` § Stage declarations and waits lists "confirm the stage syntax before accepting files". Recommended: adopt the proposal as written (`stages` list on the item, optional `stage` on a need naming the consumer).
- **B. Landing evidence for work landed before trailers** (TL18, ruled: the frozen per-repo file). Both items have stages landed without an `Item:` trailer. Recommended: one frozen file per repo, `plan/landed-before-trailers.md`, mapping each target to its landing commit; the reader checks every commit is on the first-parent mainline, and nothing is added to the file after the cutover. Alternatives: rewrite no history and count those stages as unlanded (wrong state on the map); or git notes (not pushed by default, so other checkouts miss them).

Priority labels stay open (`work-scheduling.md` § Decisions still needed). The snapshot carries no priority, so these feature files omit the field until labels are ruled.

## Acceptance

- Reader rows: each rejection names its file; a fixture with a pre-trailer landing and one trailer landing projects both as landed; a stage need on a question projects as blocked while the question is open.
- Stage 2: the preview shows both items and each evidenced landing as done. The send-ts stage is blocked by TL14 and background jobs by TL16. Answered TL15 does not block the background-jobs stage. The wait-wake row 3 conversion remains unfinished.

## Stage 2 stop

Three gate rounds rejected the build of § Stage 2 brief, and the stage stops at the review cap with nothing pushed. A replacement brief carries it; this brief gets no fourth round.

**Evidence kept.** Branches `wm-stage2` and `wm-stage2-pin` in rokusho's worktrees hold the tested pair: pi-config `cbf371ee1d8b2f90d112e884fd58048185de5039` and agent-chat `f5c7959e33a8f5836c3211ba28a6fc1502dc949f`, with open pin `dfee0f4`. On that pair the gate reproduced the acceptance (45/45) and all five named red controls, with both input worktrees and their refs unchanged.

**Rounds.**
1. The fake room relabelled every state event as a detail event. A mirror writing `dev.pi.wrong_type` still passed. Fixed: events keep their original envelope; one call log includes `load()`; askers are tested by set equality.
2. The control driver accepted any nonzero exit, so a launcher exiting 127 passed. It also overwrote and deleted pre-existing `red-c`/`red-d` branches, and control (e) edited the review tree. Fixed: each control must exit 1 with its own FAIL line, and runs in scratch clones.
3. **Open blocker.** The driver passes unchecked `--pi-config` and `--agent-chat` values to `git clone` before `accept.ts` validates them as local checkouts. With a no-op Git shim, `--pi-config https://example.invalid/wrong-input` produced `git clone -q --no-local https://…`. A real Git can fetch there.

**What a replacement must add.**
- One local-input check, shared by the driver and `accept.ts`, that runs before any clone: an existing directory that is a git checkout.
- File-only transport for every Git call in the offline fixtures and scratch runs (`GIT_ALLOW_PROTOCOL=file`).
- A row showing a URL input is rejected with no clone spawned: the Git shim's call log stays empty.

## Stage 2 brief

Written 2026-12-24 and updated 2026-12-25 by rokusho; inventory checked by Mira at pi-config `3a6d0c0` and agent-chat `0715b98`. **Unblocked:** the reader correction landed (agent-chat WO-2026-129, `0715b98`), and `readPlan` takes `{repo, dir, tip}` trees. The inventory was reconciled at today's tips: all 10 landing shas are on their repo's first-parent mainline (3 in pi-config, 7 in agent-chat). Neither timer order landed a stage after 2026-12-23. TL14 and TL16 are still open, and TL15 is answered.

**Worker:** `worker` on Sonnet, effort high. Escalation reason, up front: two repos, a harness assembled from two suites, and a pin-dependent acceptance run. That is too open for Haiku.

**Hard rules:**
- Never start, script or drive a `claude` process.
- Use `CHATD_SOCKET=/nonexistent/x.sock` and `env -u LIVE_MODEL_TESTS`.
- No production edits and no exports in `apps/`, `extensions/` or `registry/`.
- No network, no live feed, no deploy and no chatd restart.
- Kill only the processes you started.
- End each commit message with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Read `~/Developer/pi-config/agents/implement.md` first.

**Worktrees:**
- `~/Developer/wt/pi-config-wm-stage2`. Never run `bin/setup` there; symlink `node_modules` as in the pi-config README.
- `~/Developer/wt/agent-chat-wm-stage2`, where `bash bin/setup` is allowed.

**Premise evidence:** the probe at `~/Developer/wt/agent-chat-mirror-probe/tests/mirror-probe.test.ts`. It is premise evidence only: do not land it as is.

#### 1. Plan files (one commit per repo)

The grammar is `agent-chat:apps/work-map/reader.ts` at `0715b98`. pi-config holds the feature, the item and its landings.

**pi-config:**
- `plan/features/no-real-timers.md`: `title`.
- `plan/items/no-real-timers.md`:
  - `features: [pi-config:no-real-timers]`.
  - `stages: [lifecycle, worktree-locks, wait-wake, wait-wake-row3, background-jobs, heavy-slots, clusters]`.
  - `needs`:
    - `{stage: background-jobs, question: 'pi-config:docs/reviews/tooling.md#TL15'}`
    - `{stage: background-jobs, question: 'pi-config:docs/reviews/tooling.md#TL16'}`
  - The body links `work-orders/WO-no-real-timers-in-tests.md`. In prose, it notes that heavy-slots waits on #96, heavy yield and #97. Those get no graph edge.
- `plan/landed-before-trailers.md`, with full ids:
  - `lifecycle`: e0934b555e4ee102a68bb90627bec12f1f69cd22
  - `worktree-locks`: 3b09a3765f12019ed266546438d136d121eadfee
  - `wait-wake`: f6e3d5a1a71f336217b32e0bd5012478122fc7d7

**agent-chat:**
- `plan/items/no-real-timers.md`:
  - `features: [pi-config:no-real-timers]`.
  - `stages: [s1, s2a, s2b, s2c, s2e, s2f, s2g-slice, send-ts, observer, waitended-seam, helper-deletion-guard]`.
  - `needs`, exhaustive and direct (TL17):
    - `{stage: send-ts, question: 'pi-config:docs/reviews/tooling.md#TL14'}`;
    - `{stage: helper-deletion-guard, item: 'agent-chat:no-real-timers/observer'}`;
    - `{stage: helper-deletion-guard, item: 'agent-chat:no-real-timers/waitended-seam'}`.
  - The body names three unfinished stages, each with its own wait (agent-chat `WO-no-real-timers-in-tests.md` § Reworked stages). These are source constraints with no graph target (Mira 2026-12-24).
    - `observer`: the chatd observer and the callers parked on #52.
    - `waitended-seam`: `waitEnded` and the rows that wait on it, which wait on the shared delivery core.
    - `helper-deletion-guard`: the timer order deletes the helpers only after the last caller moves, and the waitEnded rows still use the bus poll. Its direct needs on `observer` and `waitended-seam` are graph needs above, not prose.
  - `s2g-slice` is the 2g′ landing, a slice of 2g; it does not complete 2g.
- `plan/landed-before-trailers.md`:
  - s1 ae4a05e6e9e9217454ac2fe4d3ae15ca96a6cd74
  - s2a f3f55f565c626b2f2426dc095e57b0b477cf05eb
  - s2b 2d19892164839db530c66032918798db5a21fdbe
  - s2c b972985e49d2bbd09e14c287b3d6d3b0a4c7d046
  - s2e edb630ca9c619ea2f656d87250616fe58374150c
  - s2f 86b73bbdd5104e1981c33d4b28669e9d59d56a93
  - s2g-slice 5ca24671ebfc10cadba04fc0fa939e78446d59ac

**Before writing:**
- Reconcile both timer orders and first-parent history at the selected tips.
- Recheck each id with `git rev-list --first-parent origin/main`.
- On any mismatch, stop with `PLAN MISMATCH`.

**`purpose`** (Mira 2026-12-24): `{refactor: timer-backed test waits}` on both items. Link both timer orders in prose.

#### 2. Offline acceptance command, kept out of the regular suite

The check needs real sibling history and home-free inputs, so it is a one-off script and not a `*.test.ts`:

```sh
bun tests/work-map-first-feature/accept.ts \
  --pi-config <local pi-config dir> --pi-config-open <full sha of dfee0f4> --pi-config-pin <full candidate sha> \
  --agent-chat <local agent-chat dir> --agent-chat-pin <full candidate sha>
```

The script has no defaults and no home paths, and it never skips silently. A missing input or object exits nonzero, naming it.

1. **Fixture base.** Use a temp base with a cache dir. Into it, put `git clone --no-local`-style clones of both inputs (no hardlinks back into the sources). Then:
   - set `pi.mainline=main`;
   - give the GitHub-form `remote.origin.url` an `insteadOf` pointing at the local input;
   - prime `FETCH_HEAD`;
   - link `node_modules/agent-chat` to the agent-chat clone at its pin;
   - set the pinned ref with `git update-ref refs/remotes/origin/main <sha>`.

   Reuse the pieces of `tests/helpers/registry-fixture.ts` (`primeFetch`, `git`, `tmp`) and the probe's pitfalls: a GitHub-form origin and a primed FETCH_HEAD.
2. **argv capture.** `runPython` runs `execFile("python3")` through `PATH` (`extensions/owner-asks/pinned.ts:36`). Prepend a temp shim dir to `process.env.PATH`. Its `python3` appends argv, as JSON, to a log outside the clones, then execs the real `python3` unchanged. After each pass, assert that every `--plain`, `--all --plain` and `--detail` call carried `--ref <pass pin>`. pi-config reads with `extras:false`, so a `--status-extras` call fails the run. That makes no production change.
3. **Room and core.**
   - The room starts in memory, pre-filled: the fill marker in account data, no posts and no state.
   - A fixed peer set holds the askers at the pins: rokusho, bug-triage-tools, vps-setup and the one pi session id the probe saw. Recheck that list at the pins and name it in the record.
   - Distinct event ids. Increasing timestamps from an injected `now`.
   - Record every call in order. Fail on any unplanned call, log, alert or mail.
4. **Mirror.** Construct `AsksMirror` as the probe did, then:
   1. `load()`;
   2. awaited `pass()` at `--pi-config-open` (dfee0f4 has TL14 and TL15 open, TL16 absent);
   3. update only the clone's ref to `--pi-config-pin`;
   4. awaited `pass()` again.

   Assert only the TL14, TL15 and TL16 events, not unrelated rows:
   - pass 1 posts TL15 with a detail state `open`;
   - pass 2 gives TL15 detail `answered`, keeping the post id from pass 1, and edits that post closed;
   - TL16 and TL14 are open with a post at the pin.
5. **Plan and render.**
   - Run `readPlan` with the trees `[{repo: "pi-config", …}, {repo: "agent-chat", …}]` at their pins. Real discovery supplies question origins only.
   - Build the store with `createStore` and `setState` from the room's recorded `dev.pi.ask_detail` events, verbatim.
   - Boot `bootPreview(root, geometry)` under `tests/map-preview/host.ts` `host()`, then `map.update(snapshot, store)`. That is the existing host, with no second renderer, and the sample stays unchanged.
6. **Assertions**, on `projectMap` and on the rendered DOM:
   - both items show;
   - each landed stage reads done;
   - `send-ts` is blocked by TL14;
   - `helper-deletion-guard` waits on both `observer` and `waitended-seam`, which are unfinished;
   - `background-jobs` is blocked by TL16 and not by TL15;
   - `wait-wake-row3` is unfinished;
   - in the DOM, the question labels are on the right cards, and clicking TL16 opens its sheet with title and state.
7. **Output.** Print the read SHAs, the argv summary, the event list and the assertion results.

#### 3. Red controls

Run each control once by hand, and record the command and the failing assertion text:
- **(a)** Keep the final pinned events, but replace TL15's answered detail with its pass-1 open detail for the same post. TL15 then joins background-jobs' blockers. Skipping the ref advance instead would lose TL16 and trip the missing-detail guard.
- **(b)** Make the shim pass a different `--ref`. The argv assertion fails.
- **(c)** Remove one landed entry in a scratch commit. That stage is not done.
- **(d)** Drop the TL16 need. Background-jobs is unblocked.

#### 4. Record

Add these to pi-config `WO-2026-118-work-map-first-feature.md` § Record:
- both pins;
- the exact command;
- the observed output;
- the peer set;
- red controls (a) to (d).

Commits:
1. pi-config: plan files.
2. agent-chat: plan files and `tests/work-map-first-feature/accept.ts`.
3. pi-config: the record, a later commit.

The tested plan-data pair is the prepared no-ff merges of commits 1 and 2. Their shas are the pins. Run the check on that pair before either push, and record that run. Commit 3 lands after the pair and cites its pins; it is not itself a pin, because a commit cannot contain its own sha. Wider question replay and the feed stay in their own orders.

Return the worktree paths, shas and command output. Push nothing; Mira gates.

## Stage 2 replacement brief

Written 2026-12-25 by rokusho, after § Stage 2 stop. It builds on the rejected pair's branches and changes only the input handling. The projection rows, the 45 acceptance checks and the five red controls (a)–(e) stay as they are. Their shape passed the gate.

**Worker:** `worker` on Haiku, effort high. The spike pinned the change to three files plus the record.

**Hard rules:** the same as § Stage 2 brief. Never start a `claude` process. Push nothing. No plan-data change and no production edit. Use `CHATD_SOCKET=/nonexistent/x.sock` and `env -u LIVE_MODEL_TESTS`. The commit trailer is `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`. Read `~/Developer/pi-config/agents/implement.md` first.

**Worktrees:** continue on `wm-stage2` in `~/Developer/wt/agent-chat-wm-stage2` and `~/Developer/wt/pi-config-wm-stage2`. Keep both `wm-stage2-pin` refs at the rejected pair: they are the stop's evidence. Build the new pair on fresh branches `wm-stage2-pin2`.

### Changes

1. **One local-input check, run before any Git call.** Add `tests/work-map-first-feature/inputs.ts`. It exports `localInputs(values)`, which checks every input together, and has a CLI entry the driver calls.
   - **Shape check, for every input before any Git call:** the value is an absolute path; it exists and is a directory; and its `.git` entry exists, as a directory or a file. A failure exits 1 naming the flag. Then a URL in either flag yields zero Git calls.
   - **Git check, only after every input passes its shape check:** `git -C <realpath> rev-parse --git-dir` runs for each input.
   - **Output:** the CLI prints each input's file URL, `pathToFileURL(realpathSync(value)).href`, so the driver clones from a normalized `file://` URL.
   - **Callers:** `accept.ts` (whose check sits at :52–57 at `d6e3101`) and `red-controls.sh` (whose clones sit at :42–43) both call it, and it replaces `accept.ts`'s own check, so there is one check.
2. **File-only transport, set before the fixture reads the environment.** `tests/helpers/registry-fixture.ts:99` copies `process.env` into `GIT_ENV` at import, so setting `GIT_ALLOW_PROTOCOL` in `accept.ts`'s body never reaches `git()`.
   - Add `tests/work-map-first-feature/file-only-git.ts`, which sets `process.env.GIT_ALLOW_PROTOCOL = "file"`. Make it `accept.ts`'s first import. ES modules evaluate imports in order, so it runs before `registry-fixture.ts` copies the environment.
   - Child processes spawned later, such as the Python shims and discovery's Git calls, inherit `process.env`.
   - `red-controls.sh` exports the variable before its first Git call.
   - Scratch clones use the file URLs that `inputs.ts` prints.
3. **Rows** in a separate offline probe, `tests/work-map-first-feature/input-probe.sh`. It wraps both entry points, `red-controls.sh` and `bun accept.ts`, and is never called by either of them, so a valid run never re-enters the probe. Each row starts with `GIT_ALLOW_PROTOCOL` unset. `red-controls.sh` keeps its five controls (a)–(e) unchanged.
   - **URL input rejected, no Git spawned.** Put on PATH a `git` shim that appends its argv to a log and exits 0. Run the driver, then `bun accept.ts` directly, each with `https://example.invalid/wrong-input` in `--pi-config`, then in `--agent-chat`, with the other flag valid. Each run exits 1 with the check's message, and the shim's log stays empty.
   - **Nested calls are file-only.** Put on PATH a `git` wrapper that logs `GIT_ALLOW_PROTOCOL` for every call and then runs the real Git. Run the baseline through the driver, and separately through `bun accept.ts` directly. In each run, every logged call carries `file`. The log holds at least the clone, the checkout, the fixture's `git()` calls and a nested shim call.
   - **The fixture sees it.** `accept.ts` asserts `GIT_ENV.GIT_ALLOW_PROTOCOL === "file"`.
   - **The transport refuses a URL.** The probe first reads `GIT_ALLOW_PROTOCOL` as the entry point sets it, and fails without calling Git unless the value is exactly `file`. Only then does it run `git ls-remote https://example.invalid/x` inside a scratch clone, which must fail with `fatal: transport 'https' not allowed`. A mutation that removes the export therefore cannot make a network attempt.
4. **Reverts that turn each row red,** each run alone with its failure line recorded:
   - check the inputs one at a time, a shape check followed by `rev-parse`, instead of all shape checks first;
   - drop the `file-only-git.ts` import;
   - move that import after `registry-fixture.ts`;
   - drop the driver's export.

### Record

Update § Record in pi-config with:
- the new pair: the no-ff merges on `wm-stage2-pin2`;
- the acceptance and driver commands, copy-pasteable;
- each row's output;
- the reverts.

Report under 300 words. Mira gates it.

## Record

Stage 2 offline validation, 2026-12-25. Both full suites passed on the exact pair before the push: pi-config 2,786 passed, 15 skipped; agent-chat 2,169 passed, 7 skipped.

**Pins**, branch `wm-stage2-pin4`:
- pi-config `05befde5b70b3fab856ca60e3d792ef93b33d805`: no-ff merge of `2d8c4f8` (plan files) on `5dc6c90`.
- agent-chat `612dcf813aad05b29c9a7b289b59e2f27c4061d8`: no-ff merge of the agent-chat `wm-stage2` tip (`d6e3101` plan files, `c6e7735` probe, `18312cc` spawn env) on `3e79fec`.
- Open pin: pi-config `dfee0f446acbc131c48a9005f06b5f87806086be`.

Superseded, refs kept: `66dca65` and `194e595` (pin2), `ef00fa9` and `bb366c2` (pin3), `cbf371e` and `f5c7959` (`wm-stage2-pin`).

**Hermeticity**, from the agent-chat worktree: `env -u LIVE_MODEL_TESTS CHATD_SOCKET=/nonexistent/x.sock bun test tests/hermeticity.test.ts`.
- At `bb366c2`: 1 fail, `every child spawn under tests/ passes an explicit env`, naming `tests/work-map-first-feature/inputs.ts:32` and `accept.ts:104` (options omit `env`).
- At pin4: 6 pass, 0 fail. The fix passes `env: process.env` at both spawns.

**Acceptance**, from the agent-chat worktree:

```sh
cd /home/agent/Developer/wt/agent-chat-wm-stage2 && CHATD_SOCKET=/nonexistent/x.sock env -u LIVE_MODEL_TESTS bun tests/work-map-first-feature/accept.ts --pi-config /home/agent/Developer/wt/pi-config-wm-stage2 --pi-config-open dfee0f446acbc131c48a9005f06b5f87806086be --pi-config-pin 05befde5b70b3fab856ca60e3d792ef93b33d805 --agent-chat /home/agent/Developer/wt/agent-chat-wm-stage2 --agent-chat-pin 612dcf813aad05b29c9a7b289b59e2f27c4061d8
```

Output: `45/45 checks passed`, exit 0.

**Observed**, from the pin4 acceptance output:
- One ordered call log: `load()` first (room state, history and fill marker, once), then both passes. The room is pre-filled, so no fill write. Every state event the mirror wrote is `dev.pi.ask_detail`.
- Pass 1 at the open pin made `--plain`, `--all --plain` and `--detail` once each, all with that `--ref`, and posted TL14 and TL15 open (`$ev1`, `$ev3`). It made no `--status-extras` call.
- Pass 2 at the pin made the same three calls with the pin's `--ref`. It wrote TL15 detail `answered` on post `$ev3`, the post pass 1 posted, edited that post closed (`answered 2026-12-23`), left TL14 open on `$ev1`, and posted TL16 open (`$ev19`).
- The run logged no line, alert or mail and made no unplanned homeserver call.
- The reader returned 1 feature, 2 items and 10 landings. Every landed stage reads done in the projection and the map. `send-ts` is blocked by TL14; `background-jobs` by TL16 and not TL15; `helper-deletion-guard` waits on `observer` and `waitended-seam`. `wait-wake-row3` is unfinished and not blocked. Clicking TL16 opens its sheet with title and state.

**Peer set**, the set the run seeds and the registry names at both pins: `bug-triage-tools`, `rokusho`, `vps-setup`, `pi-01a18bfd-6d15-71e2-8aca-ce95f67d87ae`.

**Red controls**, from the agent-chat worktree with the same five flags:

```sh
cd /home/agent/Developer/wt/agent-chat-wm-stage2 && bash tests/work-map-first-feature/red-controls.sh --pi-config /home/agent/Developer/wt/pi-config-wm-stage2 --pi-config-open dfee0f446acbc131c48a9005f06b5f87806086be --pi-config-pin 05befde5b70b3fab856ca60e3d792ef93b33d805 --agent-chat /home/agent/Developer/wt/agent-chat-wm-stage2 --agent-chat-pin 612dcf813aad05b29c9a7b289b59e2f27c4061d8
```

Output: baseline green (45/45); the driver exits 0. Each control exits 1 with its line:
- (a) `FAIL pi-config: background-jobs is blocked by TL16 and not by TL15`
- (b) `FAIL pass 2: every --plain, --all --plain and --detail call carried --ref 05befde`
- (c) `FAIL agent-chat: s1, s2a, s2b, s2c, s2e, s2f and s2g-slice read done`
- (d) `FAIL pi-config: background-jobs is blocked by TL16 and not by TL15`
- (e) `FAIL every state event the mirror wrote is a dev.pi.ask_detail`

**Input probe**, same five flags:

```sh
cd /home/agent/Developer/wt/agent-chat-wm-stage2 && bash tests/work-map-first-feature/input-probe.sh --pi-config /home/agent/Developer/wt/pi-config-wm-stage2 --pi-config-open dfee0f446acbc131c48a9005f06b5f87806086be --pi-config-pin 05befde5b70b3fab856ca60e3d792ef93b33d805 --agent-chat /home/agent/Developer/wt/agent-chat-wm-stage2 --agent-chat-pin 612dcf813aad05b29c9a7b289b59e2f27c4061d8
```

Output: all 7 rows PASS, exit 0. Driver counts: registry descendant 72, fixture 100. Direct counts: registry descendant 12, fixture 25.

**Reverts**, each run alone with the probe command above, then `git -C /home/agent/Developer/wt/agent-chat-wm-stage2 checkout -- tests/work-map-first-feature` before the next. Each one is red:
- R1, inputs checked one at a time: `FAIL driver rejects a URL in --agent-chat, no Git call: … git calls: -C …/pi-config-wm-stage2 rev-parse --git-dir`. Edit `tests/work-map-first-feature/inputs.ts`: move `shapeCheck` into the per-input loop before `realpathSync`.
- R2, file-only import dropped: `sed -i '\#^import "\./file-only-git\.ts";$#d' tests/work-map-first-feature/accept.ts`. Line: `FAIL accept.ts rejects a URL in --pi-config, no Git call: … accept: GIT_ENV.GIT_ALLOW_PROTOCOL is not file: file-only-git.ts must be the first import`.
- R3, import moved after `registry-fixture.ts`: same line as R2.
- R4, driver export dropped: `sed -i '/^export GIT_ALLOW_PROTOCOL=file$/d' tests/work-map-first-feature/red-controls.sh`. Line: `FAIL driver: exit 0, every Git call carries file … calls not file: 61`.

**R5, the registry-descendant evidence is red when its records are absent.** The harness below is the record's block as written. It copies the five acceptance scripts from the pin through `git show`, links the input's tree beside them, and edits only the copy of `input-probe.sh`. The wrapper still runs real Git but logs nothing for a registry-descendant call. It asserts that both rows fail with `calls not file: 0; registry descendant calls: 0`. It removes its temp dir and compares `git status --porcelain` and `for-each-ref` in both worktrees before and after.

```sh
bash <<'SH'
set -u
AC=/home/agent/Developer/wt/agent-chat-wm-stage2
PI=/home/agent/Developer/wt/pi-config-wm-stage2
AP=612dcf813aad05b29c9a7b289b59e2f27c4061d8
S="$(mktemp -d)" || exit 2
trap 'rm -rf "$S"' EXIT
snap() {
	git -C "$AC" --no-optional-locks status --porcelain
	git -C "$AC" for-each-ref --format='%(refname) %(objectname)'
	git -C "$PI" --no-optional-locks status --porcelain
	git -C "$PI" for-each-ref --format='%(refname) %(objectname)'
}
# verdict <probe exit> <probe output> <refs before> <refs after>: succeeds only if the probe exits 1, each named red
# line appears once, and the git snapshots match.
verdict() {
	local rc="$1" out="$2" before="$3" after="$4" n
	[ "$rc" -eq 1 ] || { echo "R5 FAIL: probe exit $rc, wanted 1"; return 1; }
	n="$(grep -c '^FAIL driver: exit 0, .*calls not file: 0; registry descendant calls: 0' "$out")"
	[ "$n" -eq 1 ] || { echo "R5 FAIL: driver red line missing"; return 1; }
	n="$(grep -c '^FAIL accept\.ts: exit 0, .*calls not file: 0; registry descendant calls: 0' "$out")"
	[ "$n" -eq 1 ] || { echo "R5 FAIL: direct red line missing"; return 1; }
	cmp -s "$before" "$after" || { echo "R5 FAIL: git status or for-each-ref differs"; return 1; }
	echo "R5 red: driver and direct rows fail with calls not file: 0; registry descendant calls: 0"
}
snap > "$S/refs-before.txt"
mkdir -p "$S/tests/work-map-first-feature" || exit 2
for f in accept.ts red-controls.sh input-probe.sh inputs.ts file-only-git.ts; do
	git -C "$AC" show "$AP:tests/work-map-first-feature/$f" > "$S/tests/work-map-first-feature/$f" || { echo "git show $f failed"; exit 2; }
done
for d in node_modules apps extensions tests/helpers tests/map-preview; do
	mkdir -p "$S/$(dirname "$d")" && ln -s "$AC/$d" "$S/$d" || exit 2
done
python3 - "$S/tests/work-map-first-feature/input-probe.sh" <<'PY' || exit 2
import pathlib, sys
p = pathlib.Path(sys.argv[1]); s = p.read_text()
anchor = r"printf '%s\t%s\t%s\t%s\n'"
assert s.count(anchor) == 1, s.count(anchor)
edit = 'case "$pcmd" in *registry/cli.ts*reviews_status*) exec "$PROBE_REAL_GIT" "$@" ;; esac\n'
p.write_text(s.replace(anchor, edit + anchor))
PY
bash "$S/tests/work-map-first-feature/input-probe.sh" --pi-config "$PI" --pi-config-open dfee0f446acbc131c48a9005f06b5f87806086be --pi-config-pin 05befde5b70b3fab856ca60e3d792ef93b33d805 --agent-chat "$AC" --agent-chat-pin "$AP" > "$S/probe.out" 2>&1
rc=$?
echo "probe exit $rc"
grep -E '^(FAIL|driver counts|direct counts|input-probe)' "$S/probe.out" | cut -c1-260
snap > "$S/refs-after.txt"
verdict "$rc" "$S/probe.out" "$S/refs-before.txt" "$S/refs-after.txt" || exit 1
SH
```

Output of the final run, with exit 0 from the block:

```
probe exit 1
FAIL driver: exit 0, every Git call carries file, registry descendant present: exit 0; calls not file: 0; registry descendant calls: 0; fixture calls (parent accept.ts): 100; clones: 24; checkouts: 12; output tail: == e red (exit 1): FAIL every state event the
driver counts: registry descendant 0, fixture 100
FAIL accept.ts: exit 0, fixture sees file, every Git call carries file, registry descendant present: exit 0; calls not file: 0; registry descendant calls: 0; fixture calls (parent accept.ts): 25; clones: 2; output tail:
direct counts: registry descendant 0, fixture 25
input-probe: FAILED
R5 red: driver and direct rows fail with calls not file: 0; registry descendant calls: 0
```

**Failure paths**, run against captured output with the block's `verdict` function, taken from this record. Each failure path returns 1. The success path returns 0.

```sh
bash <<'SH'
set -u
R=/home/agent/Developer/wt/pi-config-wm-stage2/work-orders/WO-2026-118-work-map-first-feature.md
T="$(mktemp -d)" || exit 2
trap 'rm -rf "$T"' EXIT
awk '/^verdict\(\) \{/{f=1} f{print} f&&/^\}$/{exit}' "$R" > "$T/verdict.sh"
. "$T/verdict.sh"
printf '%s\n' 'FAIL driver: exit 0, every Git call carries file, registry descendant present: exit 0; calls not file: 0; registry descendant calls: 0; fixture calls (parent accept.ts): 100' 'FAIL accept.ts: exit 0, fixture sees file, every Git call carries file, registry descendant present: exit 0; calls not file: 0; registry descendant calls: 0; fixture calls (parent accept.ts): 25' > "$T/ok.out"
sed 's/calls not file: 0; registry descendant calls: 0; fixture calls (parent accept.ts): 100/calls not file: 0; registry descendant calls: 3; fixture calls (parent accept.ts): 100/' "$T/ok.out" > "$T/wrong-driver.out"
sed 's/^FAIL accept\.ts: exit 0, \(.*\)calls not file: 0; registry descendant calls: 0/FAIL accept.ts: exit 0, \1calls not file: 1; registry descendant calls: 0/' "$T/ok.out" > "$T/wrong-direct.out"
printf 'snap\n' > "$T/before"; printf 'snap\n' > "$T/after"; printf 'snap extra\n' > "$T/changed"
echo "success path:"; verdict 1 "$T/ok.out" "$T/before" "$T/after"; echo "  returned $?"
echo "probe exit 0:"; verdict 0 "$T/ok.out" "$T/before" "$T/after"; echo "  returned $?"
echo "driver line with registry count 3:"; verdict 1 "$T/wrong-driver.out" "$T/before" "$T/after"; echo "  returned $?"
echo "direct line with calls not file 1:"; verdict 1 "$T/wrong-direct.out" "$T/before" "$T/after"; echo "  returned $?"
echo "snapshots differ:"; verdict 1 "$T/ok.out" "$T/before" "$T/changed"; echo "  returned $?"
SH
```

Output, with exit 0 from the block:

```
success path:
R5 red: driver and direct rows fail with calls not file: 0; registry descendant calls: 0
  returned 0
probe exit 0:
R5 FAIL: probe exit 0, wanted 1
  returned 1
driver line with registry count 3:
R5 FAIL: driver red line missing
  returned 1
direct line with calls not file 1:
R5 FAIL: direct red line missing
  returned 1
snapshots differ:
R5 FAIL: git status or for-each-ref differs
  returned 1
```
