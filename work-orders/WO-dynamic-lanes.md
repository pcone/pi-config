# WO-dynamic-lanes — projects start and stop their own lanes, on either model family

Status: **draft**, 2026-12-18. Integrator: Mira (primary, from 2026-12-18). Drafted by rokusho.

## Ask

Owner 2026-12-18 (`$fCGoylcD9SUFwcKxfPqCUPP9ZiA2lw7FrT-aB26srWc`): "we'll want to plan out how we enable easy switching between the DS/Hy4 based lanes and gpt based lanes - now that all the heavy stuff is pi and we no longer have to work around Claude tos I'm thinking maybe we should make the delta, sigma, theta layer of orchestrator lanes a bit more dynamic - each project can just spin up/down lanes as needed, and we switch to giving slightly more useful names - e.g. lane-tfd-<random name> or something like that?"

Context: the owner moved to ChatGPT Pro the same day, and the GPT seats became the primary integrators (`docs/integrators.md` § Design between peers).

## Points to settle before dispatch

1. **Who starts and stops a lane.** A project's integrator, on what signal: ready items in the work map (WO-work-scheduling points 3, 5), an owner ask, or both. Starting a process is new surface, so the mechanism and its limits need an owner ruling.
2. **Model family per lane.** Owner 2026-12-18 (`$1WyoX83AaQcX5kEau4CW9F2ZggMrwPdOpMBF_eoh5lw`): "you thinking we just switch the lane between the go models and gpt models rather than having dedicated go/gpt lanes?" Recorder's recommendation (rokusho), for Mira to challenge: choose the family when a lane starts, from the budget with room (the spend-pace lean computes it), and keep it for the lane's life. No dedicated pools, because lanes are short-lived; no switch mid-lane, because it drops the cached context, mixes two models' habits in one piece of work and muddles comparisons. The lane's own model and its workers' models are separate choices: a GPT lane can still send implementation to Hy4 and reviews to DeepSeek.
2a. **Family per work order (resolved).** Owner 2026-12-19 (`$TneBcczfUFL2-MAJgk6rKLi2TAaO10qja7cjOHJUHOE`): "yeah, agree", to rokusho's proposal answering his ask (`$79MDSHNqXIbJs0aZhkn20px0LSoBmUUW3AbTp7IO1as`) "make sure that for each work order we can easily say 'this goes to an opencode based lane running Hy4/DS' or 'this goes to a gpt based lane running Sol/Astra' … the sol/astra tier would also become the target for DS/Hy4 work that hit the review cap and needed restarting, right?"
   - Each work order carries one lane-family field, set at dispatch: `go` (Hy4 implements, DeepSeek reviews) or `gpt` (Sol medium implements, Astra medium reviews). It sends the order to a lane of that family.
   - When one subscription is pace-held, the dispatcher sends new orders to the other family; the owner or the integrator can pin the field by hand.
   - Open: where the field lives (work-order header or the item file of WO-work-scheduling point 10).
3. **A cap.** How many lanes per project and in total, from past data (APPEND_SYSTEM § Experiments: check a limit against past data). Spend per lane against the Go day and the GPT week.
4. **Names.** `lane-<project>-<word>`: chat names are unique (chatd peers), so a name is reserved at start and released at stop. Seat files, `integratorOf` (`extensions/lib/triage-seats.ts`) and the triage rooms read fixed names today; list every reader.
5. **Lifecycle.** Seat file per lane or none; how a stopped lane's in-flight work, worktrees and claims are handed back (WO-work-scheduling point 5 claims); the reaper; the Stop hook's backlog check.
6. **What replaces sigma, theta and delta,** and their seat files and tmux windows.
   - Resolved, owner 2026-12-19 (`$EbJ5JV5NNb4u4yCtaxXUnsbbuxlY220EJ-RdStq5Yi4`): "or alternatively remove them in favor of starting lanes for upcoming work using the new system", to rokusho's proposal to rename them as the last step. Once the lane tool works, new work goes only to lanes it starts; delta, sigma and theta take nothing new, finish what they hold, and are removed with their seat files, supervisor entries and tmux windows. Stopping them is a seat stop: confirm with the owner at the time.

Preparatory refactor: to be found in planning. Producers of a lane's identity today: `rg -n 'sigma|theta|delta' extensions/ docs/seats/ ~/Developer/agent-chat/apps ~/Developer/agent-chat/extensions`.
