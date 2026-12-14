---
title: "Disk guard: a session-independent alarm, capped caches, and sweeps that delete their checkouts"
type: decision
status: accepted
date: 2026-12-06
---

# Disk guard

**What:**
- A systemd timer, independent of any session, messages the owner and `#ops` when the root disk passes 85%, and again at 92%.
- The compiler cache (sccache) is capped at 10 GB.
- Rust build output under `~/.cache/cargo-target` untouched for 3 days is swept by `bin/scratch-sweep`.
- The Fable sweep deletes each commit's checkout once that commit is reviewed.

**Why:** on 2026-12-06 the box reached 98% full. Nothing warned the owner, because the only alarm was a background job inside one Claude session, and that job had been stopped under memory pressure. The largest items were a finished Fable sweep's per-commit checkouts (29 GB), the Rust build cache (23 GB) and sccache (16 GB).

**Ruling (owner, 2026-12-06, at the terminal):** "all", to the proposal of the three measures above, each recommended.

**Rejected:** an alarm inside a session. A session's background jobs can be stopped by its harness, and the session can end.

**Superseded in part (owner, 2026-12-07, chat `$wnI1OmmmD3KCTu9fyD1nLTNls0clNFHx3oUqRxhQDb0`):** "80/90 is fine". No new timer is built. The alarm is chatd's existing disk watch (`agent-chat:docs/design/chat.md` § Disk alerts): it posts to `#ops` at 80% and @mentions the owner at 90%, independent of any session. Holding now: the existing watch at 80/90, plus the sccache cap, the cargo-target sweep and the Fable sweep cleanup.

Recorder's correction: the Why above is wrong on one point. chatd's disk watch did warn on 2026-12-06 (99.3% at 12:21, 91.4% at 16:31, with an @owner). The alarm proposal was made without finding it.

**Extended (owner, 2026-12-14, chat `$-JpzERiCU3DxGUEIDodMTxtryV73OEipGAJDr_2ROdc`, "Sounds good" to rokusho's recommendation):** `bin/scratch-sweep` also prunes each main clone's own cargo `target/`. It removes the `deps/`, `build/`, `incremental/` and `.fingerprint/` entries untouched for 7 days, in each profile whose `.cargo-lock` no build holds. Table: README.md § heavy.slice.

## Daily review

**Ruling (owner, 2026-12-06, chat `$6bMiYNGpjbQ7wlGWAqEkXziVbiw4SRZRCSdo8ir1w4o`):** "Can you set up a daily pi session to scan disk space and identify whether there's anything creeping in that we're not cleaning up".

Recorder's reading: a headless pi run on a timer, built on chat-review's runner. A script measures growth by directory; the run matches it against the cleanups this record and the sweep table name, and DMs the owner only when something grows uncovered. The mechanism: `agent-chat:work-orders/WO-disk-review.md`.
