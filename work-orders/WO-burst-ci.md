# WO: an hourly full tfd run on OVH, selected tests at landing, and a coverage map that selects them

Slug-only until dispatch. Status: **plan**, 2026-12-14. Evidence: `~/Developer/notes/ovh/README.md` (project, credit, billing) and `~/Developer/notes/burst/run-*` (trial logs).

## Rulings carried

- **The plan** (owner 2026-12-14, at rokusho's terminal): "yeah I'm thinking we plan to do an hourly run contingent on there being changes, and subsequently relax the 'full green run' requirement on incoming work - incoming work would just run the parts of the suite they suspect their changes affect." Then, on coverage maps choosing those parts: "what if we started building code coverage maps so that changes could automatically know which parts of the test suite they actually need to run?" Then, to rokusho's three-step plan below: "yeah, lets build this".
  - Recorder's reading (rokusho): "subsequently" orders the steps. Green before push (APPEND_SYSTEM § Testing, owner 2026-11-29) holds unchanged until stage 1 runs live; stage 2 then rewrites it.
- **Billing granularity** (owner 2026-12-14: "do make absolutely sure the billing granularity is fine enough"). Measured: compute bills per second from ACTIVE with a 1-minute minimum; local disk bills per started hour per instance (the owner's usage page, 2026-12-14). Flex flavors (50 GB disk) keep the disk hour at A$0.01.
- **Burst boxes are not the dev flow** (owner 2026-12-14, chat `$F9XcLMo6g_NdYQCmn6EmT9NNgOz1siFPA1Rgmfa7dlk`: "Don't rely on burst boxes for actual planned dev flow - the cost of the hourly runs alone is enough for my liking, we should do 2 and 3 though"). Landings and seats run their suites on tfd-box; only the hourly run boots a box. Owner, same thread (`$WxqcC0pCrzIc4Gobax6kp_u8qjqV50_a50NNAyPLADc`): "For this first month, the burst boxes are fine to use to unblock things because of the free credit, but I don't want to bake it into our concrete processes". "2 and 3" are rokusho's levers against tfd-box's memory: tfd's Python tests in one process, and one bun process per seat's tools instead of a runtime per call (`~/Developer/notes/test-speed/timer-census-2026-12-14.md` § Runtimes).
- **tfd's runner in tfd** (owner 2026-12-14, chat `$KxxU0t0HnMHt1de7G_zOPcsLz0dDH_fcR16VV0Ut4aY`: "Also consider rewriting tfds test runner in tfd as soon as feasible, or in c if that would be far off"). Stage 4 carries it.
- **Credit deadline**: the A$300 trial credit ends 2027-01-14 01:29 −05:00. Everything recurring here (timer, image, bucket) needs an owner keep-or-stop before then.

## Measured (2026-12-14, tfd 02bf74474, image `tfd-burst-20261214`)

| flavor | vCPU | suite | billed | per run |
|---|---|---|---|---|
| c3-64-flex | 32 | 84 s | 104 s | A$0.05 |
| c3-32-flex | 16 | 108 s | 131 s | A$0.03 |
| b3-64-flex | 16 | 102 s | 123 s | A$0.03 |

Each matched tfd-box's folded line (`5968 passed · 2 failed · 2 nyi-passed · 4 skip`; #615, #616). The image's build cache matched the commit, so these exclude an incremental compile. The suite scales poorly past 16 cores: `cargo test --workspace` (36 s) and four serial Python tooling files (20 s each) set the floor, not the 10.8 s of rows.

## Stages

1. **Hourly mainline run (rokusho; infra).** A tfd-box timer fetches `hamster` each hour and does nothing when the tip has not moved. Otherwise it boots the image, runs the full suite, and deletes the box in `finally`. A watchdog deletes any `burst-` instance older than 1 hour.
   - Red, or a fail set unlike the last run's: bisect the landings since the last green tip (first-parent) with further burst runs, and post the culprit landing to `#bug-triage-tfd`. Green posts nothing. The post goes through chatd's sessionless `alert` verb with a `#room` recipient, as `@pi-system` (`docs/reviews/tooling.md` TL1, owner 2026-12-14).
   - Once a day, rebuild the image at the new tip so its build cache stays warm; keep one image.
   - Code lives in pi-config beside tfd-box's other timers: `bin/burst-ci`, `systemd/burst-ci.{service,timer}`, installed by `bin/setup`. The scripts in `~/Developer/notes/ovh/` are the prototype; the image's base setup (`burst-cloud-init.yaml`) moves with them.
2. **Landing rule (rokusho; pi-config, tfd docs).** After stage 1 runs live and stage 3's shadow mode shows a miss rate, rewrite APPEND_SYSTEM § Testing: a landing runs the tests its change can affect, chosen by `tfd scripts/change_scope.py`, and the hourly run is the full-suite gate. The owner rules on the rewritten text before it lands.
3. **Coverage map (charlie's queue; tfd).** A nightly instrumented run on OVH records which tests reach which code (coverage.py contexts for the Python tooling tests, `-C instrument-coverage` per Rust test and per row). `change_scope.py` reads the map. A file the map has never seen selects the full suite by design, and non-code inputs (fixtures, `.tfd` rows, config, docs the validators read) map to their tests by declared rules.
   - **Cadence is tuned from three measurements** (owner 2026-12-14, at rokusho's terminal: "also worth checking the difference in runtime between the coverage producing run and the non coverage producing run, and tuning that next to data about how often changes introduce unknown files, and how often we end up with failures due to stale coverage data on known files"):
     1. Instrumented against plain runtime of the full suite on the same flavor and commit.
     2. How often a landing touches a file the map has never seen (each forces a full run).
     3. How often selection misses a failing test on a file the map knew (a stale map).
   - While landings run the full suite, nothing the hourly run catches is a selection miss (owner 2026-12-14: "don't we run the full suite on landings currently? that miss data wouldn't really be the same would it?"). So 3 is measured in shadow mode first: each landing still runs the full suite, the tfd harness records what selection would have chosen, and a miss is a row that failed in any of the landing's runs that selection would not have run. After stage 2, the hourly run's culprit log (`~/.cache/burst-ci/misses.jsonl`) measures the misses that reach the mainline; before it, that log counts flakes and environment drift.
   - These choose how often the map is rebuilt: nightly, or by the hourly run itself when the overhead is small.
4. **Suite floor (charlie's queue; tfd).** Split the four 20 s Python files so their tests run in parallel, and try `cargo nextest`. Target: the full suite in about a minute on c3-32-flex. Then the runner itself: rewrite tfd's test runner in tfd once the language can carry it, else in C (owner ruling above); charlie judges which is nearer and says so before starting. The Python tests run in one process, calling scripts in-process rather than spawning python3 per call. Every test over about a second is reviewed (owner 2026-12-14: "Any single test taking more than a second or so in any suite should be the next red flag to look at once the current work is done").

## pi version on burst boxes

A box that runs pi-config's or agent-chat's suite uses the pi version tfd-box runs (owner 2026-12-14: "we should keep the pi version used for tests in sync with the one we actually run here"). The run reads `pi --version` on tfd-box and installs that version on the box when the image's differs; the daily image rebuild (stage 1b) bakes in the current one.

## Open

- c3-16-flex (8 vCPU) is unmeasured: its first run hit a slice sized for tfd-box (`run-suite.sh` now sizes `heavy.slice` to 85% of RAM).
- An incremental compile on a new commit: 46 s median on c3-32-flex with a three-day-old image ([docs/investigations/burst-incremental-compile-2026-12.md](../docs/investigations/burst-incremental-compile-2026-12.md)). Whether the image needs a daily rebuild is open there.
