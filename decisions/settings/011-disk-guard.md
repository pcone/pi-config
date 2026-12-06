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

## Daily review

**Ruling (owner, 2026-12-06, chat `$6bMiYNGpjbQ7wlGWAqEkXziVbiw4SRZRCSdo8ir1w4o`):** "Can you set up a daily pi session to scan disk space and identify whether there's anything creeping in that we're not cleaning up".

Recorder's reading: a headless pi run on a timer, built on chat-review's runner. A script measures growth by directory; the run matches it against the cleanups this record and the sweep table name, and DMs the owner only when something grows uncovered. The mechanism: `agent-chat:work-orders/WO-disk-review.md`.
