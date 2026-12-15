# The `wt/` checkout reaper

`extensions/lib/checkout-reaper.ts`. One pass over `~/Developer/wt` and over each
checkout's `.claude/worktrees` (§ Claude worktrees): classify every checkout, decide
which are no longer needed, remove those, and write what it kept to
`~/Developer/wt/.reaper-report.json`. `/reaper` prints that report on
demand. Decision: `decisions/subagents/051-wt-checkout-reaper.md`. A pass runs at
every session start and every hour (owner 2026-12-07, `work-orders/WO-disk-cruft.md`
§ D4).

## Entry points

| where | what |
|---|---|
| `runReapPass({selfSessionId})` (`extensions/subagent-async/reap-pass.ts`) | The one pass: takes the lock, runs 027's reap (`reapFinishedWorktrees`), hands its verdicts and the worktree paths its metas name to `reapCheckouts`, which gates everything else and reports 027's rows. Then the notes step (§ Notes build output) and the jobs step (§ Job dirs), and the report is written again with `notesDropped` and `jobsDropped`. Returns `{ran: false}` when the lock is held, else `{ran: true, report}`. Both triggers call it and nothing else chains the reaps. |
| `extensions/subagent-async/index.ts` `session_start` | A trigger. Passes the live session's id. Fire-and-forget, and skipped when `PI_SUBAGENT_DEPTH` is set: a spawned child starts no pass, because N children would pay N passes and each would overwrite the report the parent announced. Announces the last report, then the pass's removals. |
| `bin/reap`, run hourly by `systemd/reaper.timer` (`reaper.service`, `Persistent=true`) | A trigger with no live session. Prints `describePassRemovals`, or `reap: nothing removed`, or `reap: another pass is running`. Installed by `bin/setup` from the main checkout. |
| `/reaper` | prints the last report. |
| `walkCheckouts({root, subagentBase})` | classification only, no spawns. |
| `reapCheckouts(opts)` | the general pass alone, report written. `dryRun` gates without removing. |

The pass lock is `~/.cache/pi-config/reaper.lock` (`extensions/lib/run-lock.ts`: pid
plus `/proc` start time, replaced under a claim file). A trigger that finds a live
holder skips and never waits. On macOS, which has no `/proc`, the lock excludes
nothing: every holder reads as dead, so passes overlap as they did before the lock.

`bin/reap` passes a `selfSessionId` no meta carries. 027's adoption gate
(`decideRecoveryAdoption`) then adopts only a meta whose owner pid is the running
process's, so a headless pass removes no subagent tree, and the general pass reports
each meta-named tree as 027's without judging it. A session start removes only its
own session's finished subagent trees the same way. Trees no meta names are gated
like any other checkout.

The report file is written on every pass, empty or not, so "nothing held" is
distinguishable from a report nobody wrote.

`bin/reap` then appends one disk-use line to `~/.cache/pi-config/reap-usage.tsv`
(`extensions/lib/reap-usage.ts`), whether the pass ran or the lock skipped it (owner
2026-12-07, `work-orders/WO-disk-cruft.md` § D4 S7). The line is
`<ISO time>\t<used KiB>\t<size KiB>`, tab-separated, one per hour. The time is UTC `toISOString()`. The values are
`statfs` of `~/Developer`: used = (blocks − bfree) × bsize, size = used + bavail × bsize,
rounded up to KiB. Lines older than 30 days are dropped on each write. A session-start
pass writes no line. A statfs or write failure prints `reap: …` and exits 1.

## Kinds

| kind | shape | removed by |
|---|---|---|
| `worktree` | `.git` is a file naming a gitdir | `removeWorktreeTree` (091) |
| `clone` | `.git` is a directory | `rm -rf` of the directory |
| `scratch` | no `.git` | nothing: reported with age and size |
| `other` | a `.git` this module will not judge (socket), or an entry that is itself a symlink | nothing: reported |

A symlink is never traversed: `classify` stats the entry itself and answers
`other`. Following it would classify the tree the link names as the link's
entry, and 091 would then remove that tree — a linked worktree elsewhere on the
box — rather than the link.

`orphaned` is a state of `worktree`, not a fifth kind: `.git` names a gitdir
that does not exist, because the repository that owned the checkout was
deleted. `git status` fails in such a tree and `git worktree remove` has no
repository to run in, so the ordinary gates cannot decide it. It is removed
with a plain recursive delete, and the row says so. This is the only removal
that is not 091's, and the only one that can be (owner 2026-11-09).

## Claude worktrees

Claude Code creates worktrees at `<checkout>/.claude/worktrees/<name>`: subagents
with `isolation: worktree`, `-w`, and background sessions. They are scope `claude`.
They take the `wt` gates, removal and report rows, with `scope: "claude"` on each.

`scopeParents` (`extensions/lib/checkout-reaper.ts`) lists the directories the walk
reads. Each is a `.claude/worktrees` whose `<checkout>` is a real directory:
directly under `~/Developer` (main clones), under `~/Developer/wt`, or under
`~/Developer/wt/subagents`. `~/Developer/wt` and the subagent base are not
checkouts. A symlink is never followed: not a `<checkout>`, not `.claude`, not
`worktrees`.

A main checkout `~/Developer/<repo>` is never a candidate. Only its
`.claude/worktrees` children are.

Owner ruling 2026-12-15 (Matrix `$h9IIm_30tRGQyj6wsDrOa89OsntM_3z1o4AhIUVeVXA`,
"Yeah let's do it", option A): the reaper walks each repo's `.claude/worktrees` with
the gates it uses for `~/Developer/wt`. A tree is removed once merged and idle 4
hours, or idle 7 days unmerged, with the same live-process and dirty-work checks.
That is § Merged trees and § Gates.

## Gates

Every gate must hold. A gate that cannot be evaluated is a keep. The probes run
cheapest first, so a checkout that is younger than `TARGET_IDLE_HOURS` or locked
costs no spawn. (A tree short of 7 days runs them to decide whether it is
merged, or failing that its `target/`, see [Merged trees](#merged-trees) and
[Idle build output](#idle-build-output).)

The unused gate answers only for the processes the invoking user can inspect: on
macOS `lsof` without root omits other users' processes, and on Linux `/proc`, which
this reads directly, refuses another user's `cwd`. A checkout held open by a
different user's process can therefore be removed. The sweep reports how many
processes it could not read, so the pass states its own reach
(`decisions/settings/006-linux-suite-parity.md`).

| gate | probe | cost |
|---|---|---|
| locked | `<gitdir>/locked` exists | `stat` |
| idle | newest mtime among the checkout's **own** git metadata (`index`, `HEAD`, `ORIG_HEAD`, `MERGE_HEAD`, `REBASE_HEAD`, `locked`, `logs/HEAD`; a clone adds `packed-refs`, `FETCH_HEAD`) is ≥ 7 days old | 7 `stat`s |
| clean | `git --no-optional-locks status --porcelain --branch --ignored=matching -uall` reports no changed path | 1 spawn |
| no stash | `logs/refs/stash` holds no entry made on this worktree's branch (a clone: no entry at all) | file read |
| nothing only local | `git log --source <HEAD\|--branches HEAD --tags> --not --remotes` lists the commits no remote ref holds; a worktree in sync with its upstream (`ahead 0` in the status header) skips the spawn. The candidates are kept unless [patch-equivalent](#patch-equivalent-commits) to main, decided once per tree and only after the other gates pass | 0–1 spawn, plus one `git cherry` for a tree that reaches it |
| ignored bytes | `du -csk` over the paths git ignores — reported, never a blocker | 1 spawn, only when something is ignored |
| idle again | the newest file mtime in the tree (`.git` and git-ignored paths excluded) is ≥ 7 days old | stat walk, removal candidates only |
| unused | one cwd sweep for the whole box, resolved on first need: `lsof -d cwd -Fpn` on macOS, one `readlink` per pid over `/proc/<pid>/cwd` on Linux (`cwd-probe.ts`) | 1 spawn per pass on macOS, none on Linux |

The age screen reads the checkout's own metadata, not the tree: a full-tree walk
of 100 worktrees costs minutes (a single 8,000-file `target/` is ~250 ms), and
the paths it would find are either ignored (gate 3 says build output is not
work) or caught by the clean and pushed gates. The removal re-checks the tree's
own mtimes so a checkout whose content changed inside the window is still a
keep.

`HEAD` for a worktree and `--branches HEAD --tags` for a clone is the difference
between the two: a worktree dies alone, so only its own branch matters; a clone
takes every local ref with it. `--branches` alone starts from `refs/heads/*`, so
it cannot see a commit on a detached HEAD; `--tags` is there because a local tag
can be a commit's only ref. Both keep a clone git would otherwise lose work
from.

## The subagent namespace

027's `reapFinishedWorktrees` owns `wt/subagents`. It hands this pass the
worktree paths its metas name and the verdicts it reached; a namespace checkout
in that set is reported with 027's outcome and none of this pass's gates run on
it.

Two cases fall to the general gates. A namespace checkout that **no meta names**
is nobody's record, so it is gated like any other entry. And when **any one of
027's metas fails**, `subagentScopeFailed` is set: a half-read meta set is not
knowledge, so the pass reports that subtree and judges none of it, whatever its
gates would have said.

One meta's failure holds its own trees, not the rest of the list. The reap
processes each meta in its own turn, records the failing meta's worktree path
before anything that can throw, and keeps going with the remaining metas. A
clean finished tree after the failing one is still reaped; the failing meta's
tree is reported as ungoverned, never judged by this pass's gates.

A meta whose JSON will not parse is the same rule from below: it names no tree,
so there is no path to hand over, and the scan reports itself incomplete
instead. The same holds for a meta directory that cannot be listed, for a meta
whose `worktreePath` is present but not a string, and for content that parses to
anything but a plain object — an array is rejected too.

`worktreePath: null` is not one of those. It is how a session with no worktree
records itself, which is most spawns (reviewers do not isolate), so it means
"nothing to remove here" and raises nothing. "Incomplete" is the operative word: one unreadable meta marks the whole
namespace ungoverned, because a half-read meta set cannot say which trees it
failed to attribute. The report row carries the first cause and a count of the
rest, so the operator sees what to fix rather than only that something is off.

## Removal

A worktree goes through `removeWorktreeTree` with `force: false` and both
`parentHeadCommit` and `finalCommit` set to the branch's own HEAD. 091's branch
step deletes the branch when the two match — its test for "nothing unsaved on
it". The reaper proves the same thing more strongly first (gate 2: every commit
on the branch is on a remote ref), which is what makes its two facts a
statement about the branch rather than about the parent.

Build output is 091's: `removeWorktreeTree` drops the tree's own `target/` and
its share of the clone's shared cargo dir, attributed by dep-info. A seat-made
tree outside the subagent namespace is not attributed by 091's namespace rule,
so the reaper runs 091's exact route (route 1) for the directory names that tree
is known by. The coarse route (route 2) is not run per removal: the bound
(091 M3) owns it, and a `cargo clean -p` per removal rebuilds other trees'
crates inside a pass.

## Merged trees

A tree whose work is merged into the remote mainline is removed whole once it has
been idle `TARGET_IDLE_HOURS`, 4 hours (owner 2026-12-07, `work-orders/WO-disk-cruft.md`
§ D4, superseding § D3's 1 day). This supersedes the 7-day idle rule for merged
trees; an unmerged tree keeps it.

- **Merged** means main holds every commit of the worktree's HEAD, under its own id or
  as a [patch-equivalent commit](#patch-equivalent-commits). The same `git cherry
  origin/HEAD HEAD` as the unpushed gate decides it. The tree is merged when that run
  marks no commit `+` and every candidate is `-`. A failed run is reported in
  `problems`, and the 7-day rule applies.
- The probe runs only after the tree has passed clean, no stash, the 4-hour file idle
  test and the unused sweep. A tree fully idle for `IDLE_DAYS` runs it only when it has
  candidates, and a tree with none is removed by the old rule without it.
- The gates, the unused sweep and the removal (`removeWorktreeTree`) are the 7-day
  rule's. The removed row carries `mergedInto`, and `/reaper` prints
  "merged into origin/HEAD".
- Only a `worktree` is judged. A standalone clone takes every local ref with it,
  which no HEAD test covers, so it keeps the 7-day rule.
- A tree with its HEAD at the mainline's tip and no work of its own counts as merged.

## Patch-equivalent commits

A commit whose change the remote mainline already holds under another id counts as
pushed (owner 2026-12-15, Matrix `$aARsDEB_6TZ_nsYQysZI9XB1sT3hsQIrjXl5Khog5z4`: "A
sounds good" to "count a commit as pushed when main holds the same change"). The
reaper runs `git cherry origin/HEAD HEAD` at most once per worktree, after the other
gates have passed. A commit it marks `-` (main holds its patch id) is pushed. A commit
it marks `+` is not, so a tree with any change main lacks is kept.

- The match is by patch id. A change edited on the way to main has a different patch
  id, so its tree is kept.
- `git cherry` skips merge commits. A merge that no remote ref holds is a candidate, so
  it blocks the unpushed gate. A merge held only by a non-main remote branch is not a
  candidate and does not block the merged rule; its content stays on that remote.
- A clone is not checked. A clone has several heads and `git cherry` takes one head, so
  a clone's commits count as pushed only by reachability.
- A failed `git cherry` keeps the tree and adds a `problems` row. It is never "pushed".

## Idle build output

A tree short of `IDLE_DAYS` that is not merged keeps its tree and can still lose its
own `target/` (owner 2026-12-04, `work-orders/WO-disk-cruft.md` § Rulings carried,
R2). The `target/` goes when every gate above holds, the tree has been idle
`TARGET_IDLE_HOURS` (4; owner 2026-12-07, `work-orders/WO-disk-cruft.md` § D4,
superseding R2's 1 day), and no process is inside it:

- The age is the same two-part idle test as the removal's, with the shorter
  window: the checkout's own git metadata, then the newest non-ignored file.
- "Landed" is the reaper's own gate 2: every commit is on a remote ref or
  [patch-equivalent](#patch-equivalent-commits) to the mainline. A pushed
- The removal is `removeWorktreeTarget` (091 M1); a symlinked `target/` is never
  followed. The row stays in `kept` with `targetDropped.bytes`, the size `du`
  measured before the removal (`null` when it could not be read). `/reaper` lists
  it under "target/ dropped", the summary counts it, and the session notice names
  the bytes.
- A tree that fails any gate keeps its `target/`, and its row is the `active` it
  was before: only a tree of `IDLE_DAYS` or more reports the gate that held it.
- A tree of `IDLE_DAYS` or more whose files changed inside the window stays, and
  drops its `target/` when those files are older than `TARGET_IDLE_HOURS`.
- `dryRun` reports `dry-run` and drops nothing.

The 7-day rule for an unmerged tree is unchanged: the tree and its shared-dir
share go at `IDLE_DAYS`.

## Notes build output

`extensions/lib/notes-build-output.ts`. The pass removes two kinds of dir under
`~/Developer/notes`, each when every rule holds. Text notes and topic folders are never
removed. The cargo kind (owner 2026-12-07, `work-orders/WO-disk-cruft.md` § D4)
supersedes R7's "never auto-deleted" for build output only. The checkout kind (owner
2026-12-15, Matrix `$7I_zVZU5bKyLUBEeqeHybrcLc40pFhCHM_Fduk1B8Kk`: "resumed reviewers can
just reclone if their clone gets wiped") extends the removal to git checkouts.

Rules for both kinds:

- The dir is at depth 2 or deeper (`notes/<topic>/…`). A topic folder is never a
  target, even when tagged or a checkout.
- The dir is outermost among targets of its kind. The walk does not enter a cargo
  target, so a tag nested in one is not a second target. A checkout nested in a
  checkout is not a target.
- A cargo target inside a checkout is its own target under the cargo rule. An idle
  checkout is removed whole, and the cargo targets inside it get no row of their own.
  A checkout that is not idle stays, and its cargo targets are judged as usual.
- No process has its cwd inside the dir (`processInside`). A probe that cannot
  answer keeps it and says so in `problems`.

Cargo target dir:

- It holds a `CACHEDIR.TAG` regular file whose first line is
  `Signature: 8a477f597d28d172789f06886806bc55` and whose content names cargo.
- Its newest file mtime is `TARGET_IDLE_HOURS` old (`treeNewestWithin`, default clock).

Git checkout:

- It holds a `.git` directory (a clone) or a `.git` file (a worktree). A checkout
  wins over a cargo tag, so it is judged here only.
- The newest ctime of any entry in it, `.git` included, is `CHECKOUT_IDLE_HOURS`
  old (`treeNewestWithin` with `CTIME_WITH_GIT`). Ctime, not mtime: `cp -p` keeps
  old mtimes, so a copy made today has a fresh ctime and stays.
- Not pinned by a row: no seam varies `.git`'s ctime separately, so the `.git`
  inclusion has no failing test.
- Removal: a clone is `rmSync` recursive.
- A worktree whose gitdir does not exist is an orphan (`worktreeGitDir`). It takes
  the same idle gate and cwd check, then the plain recursive delete of
  `removeOrphanTree`, the R13 removal of the wt reaper (`§ Kinds`; owner 2026-11-09).
  No repository is left to run git in.
- Any other worktree is removed with
  `git --git-dir=<common dir> worktree remove --force <dir>`, so the main repo's
  worktree list stays clean. A failed `git` call is a `problems` entry, and the dir
  stays.

The walk skips `.git` and never follows a symlink. A failed removal is a `problems`
entry, and the dir stays. Each report row (`notesDropped`) carries the `kind`
(`cargo` or `checkout`), and the bytes `du -sk` measured before removal (`null` when
unreadable).

The walk reads every directory under `notes/` once per pass: 330 ms over 26,915
directories on 2026-12-07.

## Job dirs

`extensions/lib/jobs.ts` is the home of the directory rule (`docs/design/background-jobs.md`).
This pass is its only sweeper: `dropOldJobDirs` removes a `~/.cache/pi-jobs/<session>/<job>`
dir whose newest file mtime is at or before `now − IDLE_DAYS`, then removes a session dir
left empty. A removal that fails is a `problems` entry naming the path, and the dir stays.
The jobs step adds no timer, lock or `bin/` script.

## Shared cargo dirs

The bound pass (`createReapBuildOutput().enforceBound`, run by
027's reap in each pass) does two things to `~/.cache/cargo-target`:

1. **Gone clones.** A dir `<name>` with no `~/Developer/<name>` and no
   `~/Developer/wt/<name>` is removed whole (`removeGoneCloneDirs`; owner
   2026-12-04, R4 narrowed). `~/Developer` unreadable removes nothing and
   reports a problem: every dir would look gone. A dir is judged by name only; a
   clone elsewhere than those two roots is not a clone to this rule. The pass
   prints each removal with its size.
2. **The per-clone bound.** 20 GiB per clone dir (091 M3, unchanged): route 1 for
   dead worktrees, then one coarse pass. It never removes a dir.

There is no total cap and no eviction of a live clone's dir, whatever its size: the
shared cache is what keeps a clone's rebuilds fast (owner 2026-12-04, "we don't
want to lose the shared cargo cache").

## The report

`~/Developer/wt/.reaper-report.json`:

```json
{ "generatedAt": "…", "budgetMs": 1800, "elapsedMs": 812,
  "removed": [ { "path": "…", "kind": "worktree", "ageDays": 12.4, "state": "removed",
                 "unsaved": { "branch": "wt-441", "dirtyFiles": 0, "unpushedCommits": 0, "ignoredBytes": 3145728 },
                 "removed": { "branchDeleted": "wt-441", "buildOutput": "…" } } ],
  "kept":    [ { "path": "…", "gate": "dirty", "unsaved": { "dirtyFiles": 2 } } ],
  "deferred":[ { "path": "…", "gate": "budget", "detail": "no gate ran" } ],
  "problems": [] }
```

`scope` is `wt`, `subagents` or `claude` (§ Claude worktrees). `gate` is the one that kept the row: `active`, `in-use`, `locked`, `dirty`,
`stash`, `unpushed`, `git-error`, `age-unknown`, `no-cwd-evidence`, `subagent`,
`scratch`, `other`, `budget`. `unsaved` is the thing that would be lost:
`dirtyFiles`, `unpushedCommits` with `unpushedBranches`, `stashes`,
`ignoredBytes`, `pid`, or `newestFileDays`.

`notesDropped` lists the notes step's removals (§ Notes build output), each with
its `path`, `kind` and `bytes`. It is absent when `reapCheckouts` runs alone.

`jobsDropped` lists the paths removed by the jobs step (§ Job dirs), absent when
`reapCheckouts` runs alone.

`unpushedBranches` names the refs git's `%S` reports for the commits no remote
holds: a branch by its short name, `HEAD` for a detached HEAD, a tag by its tag
name. The row does not name the remote those commits are missing from. M3 asked
for "branch and remote"; the gate tests against every remote ref of the
checkout, so no single remote is the one missing them, and the row carries the
ref instead. That narrowing is the recorder's call, recorded in decision 051.

`removed.sharedWith` is R12: dep-info is keyed by crate unit, so one `.d` can
name two worktrees and the artifacts under its stem are one copy. Reaping either
takes the other's copy; that tree rebuilds, and its own later removal degrades to
the coarse route. The row names the `.d` and the checkouts it also named
(`sharedDepInfoFiles` in `extensions/lib/build-output-reaper.ts`), so the
rebuild is explained rather than discovered.

## Cost

Measured on this box (103 top-level dirs + 38 subagent entries, 2026-11-09), one
pass, `dryRun`, nothing removable:

| step | wall time |
|---|---|
| `walkCheckouts`: 141 entries classified | 33–53 ms warm, 281 ms cold (re-measured 2026-11-09; an earlier run on the same box read 87 ms) |
| the checkouts' gates (17 locked, 71 active, 2 dirty — 2 `git status` spawns) | 150 ms |
| one batched `du -sk` over the 40 scratch dirs (1.44 GiB) | 1062 ms |
| the `lsof` pass, on a box where a candidate reached the unused gate | 388–1790 ms (macOS, measured 2026-11-09) |
| the `/proc` sweep: 236 entries, 170 unreadable | 2.5 ms (Debian box, measured 2026-11-27) |
| `du -csk` of one tree's in-tree `target/` (2.8 GiB) | 76 ms |

A tree idle for `TARGET_IDLE_HOURS` or more costs one `git status` per pass (about
75 ms each, from the 150 ms for two above) and, once it has passed the other gates, one
`git cherry` for the mainline (at most one per tree; see [Merged trees](#merged-trees)). The oldest-first
order and the budget below bound the total; trees the budget does not reach are
`deferred`.

The `claude` scope adds one `lstat` of `.claude` per checkout under `~/Developer`,
`~/Developer/wt` and the subagent base (78 on 2026-12-15). Its median is 0.5 ms
over 40 runs, and it spawns nothing.

So the steady-state floor is ~250 ms and the scratch sizes are the pass's only
heavy report step: they run last, under whatever budget is left, and a `du` the
budget kills leaves the directories it finished measured and the rest saying
"size not measured". The cwd sweep is the other probe and runs only when a
candidate has passed every other gate, so a pass that removes nothing does not
pay for it — and on Linux it spawns nothing at all.

Over budget (1800 ms) the gates stop and the candidates they did not reach are
written as `deferred`, not as keeps: the next pass continues from the
same oldest-first order.

The bound is checked **between candidates**, before a candidate's gates start.
It is not a timer on a probe: the `lsof -d cwd` sweep and the in-tree
`du -csk` for ignored bytes run without a timeout, so one of them can pass the
bound and the pass stops at the next candidate. The scratch `du -sk` is the one
probe handed the remaining budget, and it is killed at it.

## Refusals

- A checkout with uncommitted work, an unpushed commit, a stash, a lock, or a
  process the reaper can see inside it is never removed, whatever else holds. The
  unused gate sees this user's processes and reports the ones it could not read.
- `scratch` is never deleted.
- `~/Developer/<repo>` main checkouts are never candidates. Only their
  `.claude/worktrees` children are walked (§ Claude worktrees).
