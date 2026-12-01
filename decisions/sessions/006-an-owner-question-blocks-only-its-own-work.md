---
title: "An owner question blocks only the work that needs its answer"
type: decision
status: done
date: 2026-12-01
---

# An owner question blocks only its own work (sessions/006)

**Ruling (owner, 2026-12-01, in `#bug-triage`, `$A8wzUcgYIJA6PvjGaAiUUGGGBP8NnEevyxWTo6u8q7s`).**
Asked whether to write the rule down, he said: "essentially owner questions should only block work that
actually needs their answer, anything unrelated may always continue in parallel".

**What it settles.** A question awaiting the owner suspends the item that asked it and nothing else. The
question is parked where it lives (registry row, brief, issue) and sent once with its options and
recommendation; the session then works everything unrelated. A queue does not stop for a parked
question, and a seat never reports itself blocked because one item waits.

**Why.** The rule was stated after a session of several seats idled on one ratification: a fix already
reviewed, a live bug unfixed, and unrelated queue items untouched, all for a question one message had
asked.

**What it does not settle.** Whether a session may answer a question the owner has left open in a way
that changes user-facing surface — the surface ask (`# Global instructions`, "New public surface needs
an ask") still stops at the owner. A stop-report marked `PLAN MISMATCH` still lands nothing
(`## Landing work`, *Stop-reports*): the work order's own answer is what that item needs.

**Reading of the recorder's:** "in parallel" covers the session's own other items as well as other
seats. A question that gates *every* item in a repo (a spec authority ruling for a landed mechanism)
still leaves that session free to work in another repo or on a pin that does not touch the mechanism.
