---
title: "Seat-supervisor rows wait on events and an injected clock, not a poll budget"
type: decision
status: accepted
date: 2026-12-14
---

# Seat-supervisor rows wait on events

**Ruling (owner 2026-12-14, [APPEND_SYSTEM § Testing](../../APPEND_SYSTEM.md)):**
"we shouldn't be relying on real timers in any tests - if we need to test daemon timeouts it should use a simulated clock somehow".
"A test of a timeout, a retry or a hold drives an injected clock; it never sleeps or waits out a wall-clock deadline. A real wait makes the suite slow and its result depend on machine load."

**What holds.**
- The 55 rows keep their titles and assertions. A start line arrives through `fs.watch`, a seat's online flag through a notification from the fixture chatd, a pane's command and output through a tmux control-mode subscription, and elapsed pass time through `fakeClock().advance` on `SuperviseIo.now`.
- No poll budget, `Bun.sleep` or per-file deadline. `tests/preload-subagent-roots.ts` owns the row deadline. tmux checks a subscription at most once a second; no row asserts wait latency.
- The pass under test and its own waits are unchanged (sessions/008).

**Mechanism.** A control-mode client is the pane event source because tmux exposes no other notification of `pane_current_command`; a `list-panes` poll is the budget being removed. The subscription argument must be quoted, or tmux answers `parse error: syntax error` and adds no subscription.

**Rejected.**
- Raise the fixture budget to wall clock (#38's comment): a bigger budget is still a wall-clock wait.
- A marker file written by the fixture command and captured by the row: the writer need not be the process `pane_current_command` names, so a shell script writing before `exec` still races the exec.
