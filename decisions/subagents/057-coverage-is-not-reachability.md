---
title: "Coverage is never evidence that code is unreachable"
type: decision
status: accepted
date: 2026-12-09
---

# Coverage is not reachability

**What:**
- A claim that a branch or state cannot be reached carries a design reason (the types or the grammar forbid it) and the programs that try to reach it, kept as tests. A suite or instrumented run that never hits it is not evidence.
- In the implement, review-code and review-tests checklists, a revert that stays green means "write a program that reaches it". It never ends at a "pins nothing" label.
- An owner-question option that rests on unreachability carries those programs.

**Why:** tfd work had treated "not hit by tests" as a reason to call functionality unreachable. APPEND_SYSTEM § Tests are a lower bound covered defined behaviour, not claims about reachability, so nothing stopped it.

**Ruling (owner, 2026-12-09):**
- In a DM with charlie (`!64GzprJ_qFv4q07LIW7mX1KqCpP46ZQbBcxNLXe8rUg`), relayed verbatim by charlie at the owner's request (`$zgW2XlsSJKsxSq7_VJK5SKdz2mD8kwosu9-euOc51b8`):
  - `$ja26E6Cc4FLJsLons1dMhkDBkvP58WwEkNnie1k-mg4`: "Remember not to treat a lack of coverage as evidence of lack of requirement though, always consider whether some tfd program could hit that branch, and write it up as a test case".
  - `$iFjESN-lu-ks0YAVcZjVRENaWpDQ0D8_78Vhi-zhQL8`: "Yeah agree on a, that "don't treat test coverage as the requirements surface" guidance should have already been in our context docs - can you analyze why we were still using "not hit by tests" as a reason to treat functionality as unreachable?"
  - `$YNKhWDSqpnyMAFqjZz6XbR3EhHO2sZseBHoqtmFaqBE`: "Yeah I agree on all of this, we should probably do a review of existing code/decisions under this lens as well", to charlie's proposal of the three points above (`$TA5YWnPGEtzhytLv8GzooOQoHV32Mv31ZuSYv3VV1BE`).
  - tfd records the same ruling at `docs/reviews/process-controls.md#R130`.
- Confirmed to vps-setup in a DM, `$awSwG9LRlNBacOO6Ba_y3n0L_xKcHZW4ueN_vdS6E4s`: "Yes", to the three points as written above.

**Carried by:** APPEND_SYSTEM § Coverage is never evidence that code is unreachable; `agents/implement.md` (tests report), `agents/review-code.md` (Pass 2, unreachability claims), `agents/review-tests.md` (What is NOT coverage evidence). The review of existing tfd code and decisions under this lens is tfd WO-2026-593 (charlie).
