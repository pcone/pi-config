---
title: "A closed area refuses only what adds to its fault"
type: decision
status: active
date: 2026-12-25
---

# A closed area refuses only what adds to its fault

**Ruling (owner, 2026-12-25, chat to charlie, thread `$ndgl57UWoTRg3FLPbnu-8P-uvm7qyeHOaTUbdz_hOBU`):**
- He asked: "Are our freezes for refactoring having a positive impact - noticing we're overriding them a bit, albeit for good reasons. Would you suggest any changes to the rules?"
- "Agree on A" (`$4OrPXgZkjiw0tqhZAG_9EC-BwSf5RXXWfS120flpweI`), to the four changes below, for tfd.
- "Agree" (`$TN60v4oG_hlq7SOjxZdZDyTgLeYdBCm3bLf9_rCxamc`), to "May I change it there too?", where "there" is the global instructions for all repos.

**What holds now.**
1. A closed area refuses a landing that adds to the fault it was closed for. Other work in the same file goes ahead.
2. A refactor that has not landed two weeks after its area closed is the next thing its seat starts, ahead of features.
3. The check is made when the work is planned, and again at landing.
4. A reviewer decides whether a landing adds to the fault, not the author. The owner is asked before a landing adds to it, and before the two weeks are passed.

**Why.** Since November, 48 of tfd's 53 compiler work orders changed a file with a closed area in it, and 16 needed an owner exception. No exception found was refused, and
several of those landings made the area worse (tfd `docs/investigations/closed-area-history.md`). A closed area also did not get its refactor scheduled: four of six had been closed for about eight weeks.

**Rejected:** keeping the rule by file, with a deadline and the owner answering each exception.

**Risk accepted.** "Adds to the fault" takes more judgement than "touches the file".

Supersedes 040's rule 5 and its override for closed areas. `REFACTOR FIRST` is unchanged: only the owner overrides one.
