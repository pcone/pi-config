# WO-review-exhaustion-handoff — hand exhausted reviews to the GPT integrator

Status: **draft, not dispatchable**. Integrator: Mira. [Review policy](../docs/design/subagent-tools.md#review-completion-and-handoff) governs the manual handoff.

## Ruling

[059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) (owner 2026-12-12):
- At the 3-round cap the implementer stops and reports review exhausted: what landed, the findings the rounds iterated on, and the findings still open.
- The lane hands the report back to its integrator. The 2026-12-19 ruling below supersedes the Claude restart options in 059.

Owner 2026-12-18 (`$w0QoN-x7kBMDHiqaFCKeTjqJUXbh6mR3I5Za1MdWvf8`, thread `$9D4upan9gAJ91NbMlYSqR7C9fSSzj44HoZPWipTA8eE`): "Yes please", to charlie's question "fix the harness to count rounds per order instead of per implementer session, and build the handoff order".

Owner 2026-12-22 (DM to charlie, `$KiO6sLIa6nRAin7cC5X3dhCGux-abVA5vyt9T7ot47k`): "yes please - where would mira dispatch to?", to charlie's question "Should I ask mira to make it dispatchable and schedule it next?" That question followed his "round 8? have we not closed the gap that was allowing for >3 reviews already?" (`$g4iMWsugYx3BymdvoayR54W3vahCwQHEx9goXI81Z7Y`), after tfd WO-2026-613 was found sealed over a round-8 reject. Recorder's reading (charlie): it sets this order's priority (dispatchable and scheduled next); it does not choose the implementation route or change budget semantics (mira's reading, 2026-12-22).

Owner 2026-12-22, later (DM to charlie): "cool yeah before we had mira dispatch anything I'd want that done so it's good for you to dispatch on claude for mira for now" (`$MWPA4CeVDil2hBjeKOHx5ocYe0mbB-gxyHJ3o9e_xVo`), then "actually probably should be rokusho dispatching claude workers for tools work" (`$CBqX5G3u3ZcHjP8MCdNvcmjS29X8yaO78HYJuhoEAxM`). Both answer charlie's message saying mira would dispatch this order on a pi lane, and offering Claude workers instead. Recorder's reading (charlie): rokusho builds this order with Claude workers before mira dispatches anything on the pi route; "tools work" reads as the tooling repos' work generally, which the owner has not narrowed further.

Why (recorder's reading, charlie's evidence): tfd WO-2026-591 reached review round 12 with the cap never firing. `REVIEW_ROUND_CAP` (`extensions/subagent-async/index.ts:349`) counts per tracker key (`getParentTrackerKey` / `rs.piSessionId`), and a lane dispatches a fresh implementer for each rework, so the count restarts. The cap only suppresses the missing-reviewer nudge (`spawn.ts:651`); nothing ends the loop or hands it back. Use the [manual gate](../docs/design/subagent-tools.md#review-completion-and-handoff) until enforcement lands. tfd `7a4c16598` (`docs/seats/tfd.md`, gh #797) records one such handoff.

Restart target, owner 2026-12-19 (`$TneBcczfUFL2-MAJgk6rKLi2TAaO10qja7cjOHJUHOE`): "yeah, agree", to rokusho's proposal answering his ask (`$79MDSHNqXIbJs0aZhkn20px0LSoBmUUW3AbTp7IO1as`) "make sure that for each work order we can easily say 'this goes to an opencode based lane running Hy4/DS' or 'this goes to a gpt based lane running Sol/Astra' … the sol/astra tier would also become the target for DS/Hy4 work that hit the review cap and needed restarting, right?"
- Go-lane work that exhausts review restarts on a GPT lane (Sol implements, Astra reviews) with the revised brief and a fresh budget.
  - **Superseded 2026-12-20** ([model-tiers/010](../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner `$8nKAcie1p531n-X5rOJRGwKSjvRQk-E1YyEa2mKORZE`: "our 'fallback' implementer could be deepseek v4.1 flash as the implementer and gpt sol as the reviewer"): the restart runs DeepSeek V4.1 Flash implementing and Sol reviewing. **Amended the same day** (owner 2026-12-20 `$5LU7kfO-wSE0wdkiwjXPcowTQ_FsyXndmTTvd2fCs8o`: "yeah lets stick with your recommendation for now, I'll monitor spending"): Astra reviews, not Sol.
  - **Review route amended 2026-12-21** ([model-tiers/010, ruling 8](../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner `$Uy7SyEC8bhLM0qGUyMEhF_NSDFm_Lt4o9wGxkjnExqQ`: “Go with opus for the reviewer - you can launch it as a worker and relay findings”). While Astra reviews are held, a Claude seat runs an Opus reviewer and relays the findings. DeepSeek still implements on the restart route.
- No Claude fallback for exhausted Go implementation. Owner 2026-12-19 (`$aJJIQ4hbCTGOUPCZEeQNG7sMS6s3DBHtVShQCaFV0HM`): "no falling back to claude at all though, even if opencode *and* gpt are exhausted - claude stays as just for second opinion/coplanning seats". When the GPT restart also exhausts, the GPT integrator re-plans or asks the owner; when the GPT side is held, the restart waits.

## Scope, to be pinned before dispatch

- The round count is keyed by the work order, not the implementer session: every implementer dispatched on one order adds to one count. Only the dispatcher's re-plan starts a fresh budget.
- The harness's cap path (`extensions/subagent-async/index.ts`, `REVIEW_ROUND_CAP`): the implementer's completion status gains `review_exhausted`, with the report fields above.
- The orchestrator rule in 006 and `agents/implement.md`: a lane does not re-dispatch past the cap. It mails the report to the dispatcher by chat.
- The dispatcher's side: the re-plan brief, and how it starts the fresh budget on the per-order count.

Input (2026-12-21): branch `rokusho/review-round-cap` in `~/Developer/wt/pi-config-round-cap`, from [WO-review-round-cap](WO-review-round-cap.md) stage 1, which is folded here. Its reservation records before the spawn and fails closed on a write error. Its per-implementer, spawn-count key is not accepted.

## Preparatory refactor

Handle [#92](https://github.com/pcone/pi-config/issues/92) in WO-2026-117, independently of approval. Agent-chat WO-125, 2026-12-20: replacement implementer `cc5e2d8a` resumed both reviewers from `c9294984`. Both rejected `ed11ce7` on round three. The replacement’s tracker was empty. After the blocked report, the gate sent 46 missing-reviewer prompts before the turn cap ended the process. Pin a replacement parent returning blocked after both rejections, as well as a stop before review. Neither can authorize `complete`.

Before enforcing the per-order budget, land the delivered-verdict tracker for [#85](https://github.com/pcone/pi-config/issues/85). Share one report reader with [the report consistency check](WO-review-report-lines.md). A reviewer's session, a run of that reviewer and a charge to the order's review budget answer different questions. Keep them distinct.

## Why neither count is a budget

At pi-config `1efcd2e`, `rg -n 'recordReviewerSpawn\(|readPersistedSpawns\(|closeWorkRecord\(' extensions/subagent-async -g '*.ts'` gives one fresh-spawn writer call, three tracker readers (completion guard, status and work record), and two record close paths (normal and recovery).

- **Spawn count.** `index.ts:410–437` starts from process memory. Two parallel spawns add two. A resume adds none (`:2093`). A fresh process can overwrite the same key from zero. The writer logs a failed write and the reader turns errors into an empty tracker or guesses a missing count (`:451–461`). Those paths cannot back an enforceable budget.
- **Record count.** `records.ts:246–256,296–358` needs a numbered order and a repo with `scripts/wo_record.py`. It counts stored reviewer sessions at implementer close, skips a repeated session and assigns successive numbers to parallel reviewers. `tests/work-record-capture.test.ts:257–281` pins those numbers. A branch cut before a prior review can have the same order blob but not that review. pi-config has no such script.
- **Stage boundary.** At tfd `8ed596f08`, WO-424's stage 5 (c) ends with record entries 30–31, (d) with 32–33, then (a) has 34–35. Check each with `git show <tip>:work-orders/records/WO-2026-424.md | rg '^round:' | tail -2`, at `ece4924e1`, `6168506a2` and `8ed596f08`. A stage is not a fresh order. R145 (2026-12-15) assigns the seal to the stage; it does not reset the budget.
- **Record labels.** At that tfd tip, WO-614's two reviews both say `round: 2` (lines 536 and 572). WO-622 has entries 1 and 2 but the second report calls itself round 1 (lines 67, 218 and 245). Neither the entry count nor the largest label establishes how many review cycles ran.

## Before dispatch

**Settled (owner 2026-12-22), from the rows in pi-config `docs/reviews/tooling.md`:**
- **The unit, [TL8](../docs/reviews/tooling.md#tl8--review-cap-round-rule).** A rejection spends a round. Fixing the notes on an approving verdict needs no further review and spends no round. Landing with a blocking finding is still not allowed, and #85's two-approval gate is unchanged.
- **Where the count lives, [TL9](../docs/reviews/tooling.md#tl9--review-cap-record-and-findings-location).** Round records go on git refs on the order's remote. Reviewer findings stay on the machine that produced them.
- **The replan, [TL10](../docs/reviews/tooling.md#tl10--review-cap-replan-activation).** One dispatcher-written ledger event `replan{n, brief}`, written by compare-and-swap, starts the fresh budget. Admission refuses a review that does not cite it.
- **Order identity.** This was the integrator's call (Mira 2026-12-22): reviewers inherit the checked identity, and only a direct-seat launch declares it. There is no session-key fallback.
- **When a rejection spends, [TL11](../docs/reviews/tooling.md#tl11--when-a-rejection-spends-a-round).** Once its outcome is committed and its findings are recoverable on the producing machine. A failed live delivery does not refund it.
- **Before dispatch:** #85 and its shared report reader land green (Mira). Ad-hoc review without an order stays admitted. If enforcement would narrow it, name the callers and ask the owner first.

Evidence and probes: [docs/investigations/review-rounds.md](../docs/investigations/review-rounds.md).

The original list:

- Settle the unit. [006](../decisions/subagents/006-review-loop-control.md#harness-changes) counts fresh post-implementation spawns; [the implementer](../agents/implement.md#per-reviewer-re-review-targeting) reuses reviewer sessions across fixes. Counting spawns alone can miss repeated rejection on resume. Counting every reviewer run separately can split a required pair. Plan reviews stay outside the budget (Q-074-b, owner 2026-11-05).
- Specify the durable order identity across clones, the dispatcher’s replan identity, and idempotent replay after a restart. Distinguish a gated dispatch without an order from a plan review and an explicit skip. Do not infer a replan from a different session or branch.
- Pin approval on the last allowed review separately from exhaustion with findings still open. Cover replacement implementers, targeted re-review, interrupted delivery, separate stage landings and both model families. Keep a held GPT restart pending.

Trace in tfd: `python3 scripts/ruling_trace.py 'per-stage item|stage landing|review budget|review cap|stage 4 cannot land before stage 5|W594-Q4|guard should assert'`.
