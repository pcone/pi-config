---
title: "Claude Code seats route work by the pace lean; Opus only while Claude is under its weekly pace"
type: decision
status: done
date: 2026-12-05
---

# Claude Code seats route work by the pace lean

**What:** Each Claude Code prompt carries `pace lean: <claude|even|pi>; opus <allowed|off>` (`docs/design/spend-pace.md` § Lean). The seat picks the model a task needs by the tiers of decision 003, then routes by the line: no Opus while it is off, and work that needs Opus then goes to a pi seat; lean `claude` keeps more work on Claude workers after a deeper spike; lean `pi` sends pinned work to pi seats. Stated in `~/.claude/CLAUDE.md` § Route by the pace lean.

**Rulings (owner, 2026-12-05, in chat):**
- $hYO-2LqCXGiXsJ0LM8qIkkt0uaYdIxDrsZkxnCCSAU4: "I would like claude worker utilization to go up/down depending on how much pi usage is remaining and how much Claude usage is remaining - we should try to balance utilization, spiking work out more deeply in Claude before dispatching to pi when there is lots of Claude remaining, and potentially doing really complex work on opus workers when it's sensible cost wise"
- $9q2NVQGbbFbPfHRirXev8emxDYwmaCd6qnvVF2EVWqc: "Agree on recommended" (Opus only while Claude's weekly use is under its even pace; the lean is one line at each prompt via the chat hook).
- $54sBiyRaL5hOe-U2R3kDCjsfYHEmU9SpIi-CXQSIGTk: "Actually opus only is probably a little too strong - we should still use haiku when it's appropriate for the work being done"
- $Tb2HVUKKbApMgy2N9c3OmaBPJQ94bSL5t-KZ1Epx3Kw: "we shouldn't be dispatching work in appropriately to haiku when opus isn't allowed though, it should just be going to pi instead"
- $x93J8RKtfPMFX96_aTEqTJfnCLLn5hUN51S0vFZlLIE: "Actually, our fable sweep skill is probably the appropriate thing for that right?" (for Opus-grade review of what pi landed during a lean-pi stretch).

**Recorder's reading:** "Opus only" meant "Opus is allowed only while under even pace", not "only Opus"; model choice stays per task in every lean.

**Rejected:** downgrading Opus-grade work to Sonnet or Haiku while Opus is off (owner, above). A second Claude-side budget counter: the lean reads the statusline's own limits file.

**Reopening triggers:** the lean flaps between prompts in practice (widen `LEAN_BAND`); Claude stops sending `rate_limits` in the statusline input.

**Amended (owner, 2026-12-07, chat):** at 80% of Claude's 5-hour window, seats start no new Claude workers, even while pi is held. Asked: "what should happen at 80% of the 5-hour window? Pause new Claude workers (recommended) … or as now: only Opus stops". Answers: "Agree on recommended" ($m7g-FXBGzT4uyaTtim7L-ENGhRNne_5s_LSHypDlsgE), then "For both" ($VfRLRCK7Lief1DO0nVN9nksb0J1dOMI4O74H-jBRMx4) when asked whether it covered this question. The line adds `claude workers paused` (`docs/design/spend-pace.md` § Lean).

**Holding now:** route by the lean and the Opus gate as above. At or over 80% of the 5-hour window, start no new Claude workers.

**Superseded in part (owner 2026-12-09, thread `$LHTqnvQ65UI_M1OJG1bLpODLTtGCtTTKDfPkmpozZP4`, decision `settings/012`):** the 2026-12-05 suggestion that a seat make the owner run the Fable sweep after a lean-pi stretch is replaced by the due line (`docs/design/spend-pace.md` § Sweep due). The Opus and claude-workers rules stand.

**Superseded in part (owner 2026-12-22, `$beZ0ZMK49z5SEinO7KQtcvQpr85B-bCtXZ0LOrtx5Xc`, `work-orders/WO-provider-spend-holds.md`):** the advisory `claude workers paused` prompt-line clause is replaced by mechanical Claude Code hooks (`PreToolUse` on `Agent` at 80% / daily allowance; `UserPromptSubmit` at 90% seat / 97% owner). `pace lean` and the Opus gate stand; `~/.claude/CLAUDE.md` drops the `claude workers paused` routing note once the Claude hooks are wired.
