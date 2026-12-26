---
title: "Session storage"
type: decision-index
status: active
date: 2026-10-30
---

| # | Decision | Status |
|---|---|---|
| 001 | Pre-compaction history moves to an archive file; auto-trim above 8 MB | active |
| 002 | A seat checkout fast-forwards to its upstream at session start; the fetch is shared with owner-asks and off the turn path | active |
| 003 | A transcript that lost the built-in tool declaration gets read/write/edit/bash back at `session_start` | done |
| 004 | pre-push refuses a foxtrot push to the mainline; `bin/setup` installs the hook and sets `pi.mainline` (owner 2026-11-27) | done |
| 005 | Seats have fixed names (`alpha`, `beta`, `gamma`); one Claude dispatcher; design work happens in rooms (owner 2026-11-28) | active |
| 006 | An owner question blocks only the item that asked it; everything unrelated continues in parallel (owner 2026-12-01) | done |
| 007 | A wait on the owner's answer is never lane-wide (owner 2026-12-09, SL5); waits carry a scope; a hold is not a wait; the detector's home is chatd (the order's design, not a ruling) | active |
| 008 | Permanent seats (tfd lanes, pi-aux, both bug-triage seats) are kept up; any other named pi seat starts on an undelivered DM; a seat that cannot start alerts the owner; Claude seats alert only (owner 2026-12-13) | active |
| 009 | `jerry`, a tfd integrator on GPT-6.3 Astra (ChatGPT Plus), peer of charlie; either owns any lane; they settle design together before owner questions; `pi-oracle` retires (owner 2026-12-14; read-only sounding-board framing superseded the same day) | active |
| 010 | Seat-supervisor test waits use events and an injected clock, not a poll budget (owner testing ruling 2026-12-14) | active |
| 011 | Mira takes chat operations, hosting, infra, backups and model trials; the work map moves to asks (owner 2026-12-18) | active |
| 012 | Start a named next step once its prerequisites are met; existing gates stay; a separate order adds no approval by itself (owner 2026-12-26) | active |
