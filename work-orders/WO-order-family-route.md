# Route implementation and both reviews from one dispatch choice

**Superseded draft; do not dispatch.** The [2026-12-22 owner ruling](WO-dynamic-lanes.md#replan-lane-placement-and-pickup) removes lane placement from the work order. Keep the original proposal below as design history. Replan worker selection at dispatch and pickup across lanes. Preserve the checked order, reviewer and spend gates without introducing an order `family:` field.

### Metadata

- **work_order_id**: WO-order-family-route
- **parent_plan_id**: WO-dynamic-lanes
- **sequence_position**: worker routing before exhausted-order restarts
- **routed_to**: implement
- **invariant_exhaustiveness**: implicit
- **priority**: critical
- **estimated_complexity**: complex
- **review_policy**: required

### Task Summary

A dispatcher selects a family once. The implementer and both required reviewers run the corresponding models at the specified effort, including when the implementer resumes before launching a reviewer.

### Rulings

- [Point 2a](WO-dynamic-lanes.md#points-to-settle-before-dispatch), owner 2026-12-19: “make sure that for each work order we can easily say 'this goes to an opencode based lane running Hy4/DS' or 'this goes to a gpt based lane running Sol/Astra'”. “yeah, agree” to the per-order choice. [Review handoff](WO-review-exhaustion-handoff.md#ruling), owner 2026-12-18 and 19: “no falling back to claude at all though”.
- [Subagent tools](../docs/design/subagent-tools.md#review-completion-and-handoff): a revised Go order restarts on the fallback route with a fresh budget. If either required plan is held it waits. Keep the manual review gate until [059](../decisions/subagents/059-review-exhaustion-is-a-finished-state.md) has enforcement.
- [054](../decisions/subagents/054-per-spawn-model-override.md), owner 2026-11-25: “default implementer seat shouldn't change”. Keep explicit overrides allowlisted. [058](../decisions/subagents/058-refuse-a-dispatch-tree-without-the-order.md), owner 2026-12-12: “Agree” to refusing a dispatch tree without the matching order blob.
- [062](../decisions/subagents/062-plan-review-by-the-planner.md), owner 2026-12-18: “agents should never launch plan reviews of plans they received from elsewhere”. Keep plan review separate. [009](../decisions/model-tiers/009-reviewer-strength-over-lab.md), owner 2026-12-19: “yeah this seems solid to me” to strength over different labs. The two reviewers may use the same model.

### Premise

At `88a6a55`, `rg -n '^(model|allowedModels|reviewer_kind):' agents` finds one allowlist: Bonsai on `implement`. A requested DeepSeek implementation or Astra review override fails `resolveChildModel` before spawn. A bare permitted id would inherit `high` on implement and `low` on the two reviewers, not `medium`. Allowlisting alone would still let an implementer omit the reviewer override. Pin each failure separately at the tool boundary with a faux provider. If the existing route already selects all three exact specs, stop with `PREMISE FALSIFIED`.

`rg -n 'readParentWorkOrder\(|resolveChildModel\(|await spawnSubagent\(|buildSpawnMeta\(' extensions/subagent-async/index.ts` shows one parent read, two model resolutions, two launches (fresh and resume) and one fresh metadata builder. `agents/implement.md` sends reviewers from the child process. Step 4 tells the implementer to give reviewers the path in task text, not `workOrderPath`. The step’s rationale is stale: even when passed that parameter, reviewer kinds do not open records (`index.ts:1723–1730`, `tests/work-record-ownership.test.ts`). Keep the task-text instruction and correct its rationale with the agent docs. `extensions/lib/spend-attribution.ts` carries the order stem, not the blob or family. A basename cannot bind a review to the right dispatch across repos or replans.

### Before dispatch: choices for the owner, not rulings

1. **Location.** Prefer the order header to the [work-map item](../docs/design/work-scheduling.md#what-changes-at-dispatch-and-landing). The map can show the planned choice before dispatch, but two attempts on one item can use different families. The checked order blob can bind the choice to each attempt. Keep one authority. Settle the metadata spelling, how to distinguish pre-migration orders from missing fields and which replan creates a fresh blob. Do not edit landed orders.
2. **Model authority.** **Amended 2026-12-21** ([010](../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md) ruling 8, owner `$Uy7SyEC8bhLM0qGUyMEhF_NSDFm_Lt4o9wGxkjnExqQ`): an Opus worker reviews in place of Astra, run by a Claude seat that relays its findings. The route needs a hand-off from the lane to that seat, not an Astra override. [Model-tiers/010](../decisions/model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), owner 2026-12-20 (`$5LU7kfO-wSE0wdkiwjXPcowTQ_FsyXndmTTvd2fCs8o`): "yeah lets stick with your recommendation for now, I'll monitor spending". The fallback uses DeepSeek V4.1 Flash for implementation and Astra for both reviews. Settle the reviewers' effort level (the implementer's is `low`: [model-tiers/011](../decisions/model-tiers/011-default-thinking-medium.md), owner 2026-12-21) and whether to authorize `opencode-go/deepseek-v4.1-flash` and `openai/gpt-6.3-astra` as per-role overrides under 054. This widens caller-selectable overrides outside routed work too. Selection by reviewer kind would still require permission on each agent file. A new reviewer missing that permission must refuse, not run Go. Test the shipped roster by kind. It needs explicit approval including the two roster expectations in `tests/subagent-model-override.test.ts` and the text in `docs/design/extensions.md`. The alternative is to authorize fixed, order-only profiles in the resolver, keeping free-form overrides and roster tests unchanged. That needs a ruling distinguishing an order assignment from an override. Do not bypass 054.
3. **Conflicts.** Prefer refusing a caller model or inheritance flag on a routed role over letting it change the order’s family. Confirm treatment of an identical explicit request and of a reviewer carrying a different order. Leave ad hoc calls and unrelated orders unchanged. Settle whether pinned new work waits or is reassigned when its family is held. Exhausted Go work is not movable back to Go.

**Catalog check, not a provider test.** At `88a6a55`, the installed pi-ai `dist/providers/data/opencode-go.json` maps `deepseek-v4.1-flash` levels `low` and `high` to themselves and `medium` to null. Do not transfer Sol’s `medium` setting by name. Verify both routed models and levels before dispatch. A catalog entry does not establish subscription access.

### Preparatory refactor

Characterize `tests/subagent-model-{override,inheritance}.test.ts`, `work-order-policy-wiring`, `work-record-ownership`, `work-record-capture`, `work-record-landing` (including the reviewer on an older base), `subagent-spend-stamps` (including the single attribution caller), `agents-reviewer-kind` and `subagent-resume-cwd` at the tool boundary. Add green pins for missing coverage before extraction. Separate order reading from launch. Join the checked order, role and model at one typed launch decision shared by process arguments and recovery metadata. Preserve the existing exports and refusal behavior. Move the resolver out of `index.ts` rather than growing the handler. No family change in this commit.

Before depending on resume, audit `buildAgentConfigFromMeta`, `readWorkOrder`, `buildSpawnMeta`, metadata write failures and `resolvedModel ?? ""` in `spawn.ts`. A missing recorded model must not silently pick the fleet or CLI default. Resolve legacy compatibility first. If a necessary guarantee needs a change outside this order, stop and name the prerequisite.

### Implementation Specification (Mira’s proposal)

- Parse the approved field once from `readParentWorkOrder`'s text alongside review policy. Keep `dispatchTreeOrderProblem` on every declared path. Do not interpret task prose, an example in the body, the current lane's model, a branch name or ledger data as routing instructions.
- Resolve by family and role at fresh spawn. Go keeps the audited agent specs (`hy4-flash:high`, `deepseek-v4.1-flash:low` on opencode-go). The fallback takes the approved **level-qualified** specs. Use `REVIEW_REQUIREMENT_KINDS` (`implementation` and `tests`), excluding `plan`, not a reviewer name list. Preserve [031](../decisions/subagents/031-orchestrator-model-inheritance.md) inheritance. A lane's own model and its workers are separate.
- Bind a dispatch to its repo, order, checked blob and family. Carry that binding through the existing spawn environment builder and metadata, including the implementer’s launch of each reviewer. Use `WorkOrderSource` in `extensions/lib/spend-attribution.ts` for the declared, inherited and persisted paths. Keep `childAttribution`’s single caller. Use one exported key for the binding in `buildSubagentEnv`, `buildSubagentProcessEnv` and `tests/helpers/subagent-env.ts`’s `SUBAGENT_ENV_VARS`. Remove stale inherited values before installing the child's binding. Keep spend attribution and record ownership intact. For the implementer's reviewers, take the family from that inherited binding, not the prompt or a new parse. Validate its shape, repo and order blob against the review tree using the existing tree check. Refuse a mismatch. A reviewer must not create a second dispatch record.
- A same-attempt resume uses the recorded model verbatim and restores its binding. Validate the binding before any further review dispatch, including after a cwd change. A requested restart is a fresh implementer and fresh reviewers from the revised order, not `subagent_resume`. Keep history of the exhausted attempt. A different session id does not reset a budget.

### Scope and invariants

Expected area: `extensions/subagent-async/{index,records,rpc,spawn,recovery}.ts`, model resolution, the attribution source and environment helper above, associated tests and [subagent docs](../docs/design/subagent-tools.md). Agent roster and work-order template changes depend on the choices above. Before implementation read pi's installed extension, model, CLI and RPC docs and examples. The running harness discovers user agents, not a worker's checkout. Test in isolated fixture directories. Do not install anything into the live harness.

The dispatcher owns family selection, not the child. Automatic placement needs the [spend gate](../docs/design/spend-pace.md#the-hold) for each family. That hook holds opencode-go, not OpenAI. The OpenAI estimate, provider refusal and Claude lean are different signals. [Dynamic lanes](WO-dynamic-lanes.md) owns placement and the GPT availability input. Do not derive a threshold here. [Review handoff](WO-review-exhaustion-handoff.md) owns budget identity and delivered verdicts. This order neither creates lanes nor authorizes a restart.

### Verification Criteria

Use simulated providers through the registered spawn and resume tools. Capture the child argv, environment, persisted metadata and reviewer launches. Compare against fixed expectations, not the production resolver. Include concurrent orders in different repos with the same stem.

| Case | Observation |
|---|---|
| Fallback order; reviewers launched with task text only | DeepSeek V4.1 Flash, then both Astra at the approved levels. Assert the pair after implementer resume as well. Check both reviewers' argv, environment and metadata. No default worker substitution. |
| Wrong family, missing authority, unlisted id, wrong level or unavailable model | Refuse before running the wrong worker. No orphan, partial record or fallback. Contrast a valid route. |
| Malformed, duplicate, missing, conflicting and legacy declarations | Apply the resolved migration contract. Include a quoted example in the body. Keep `review_policy` independent. |
| Missing, older or changed order; clean-filter equivalent copy | Preserve 058 across `baseRef`, carry on/off and non-isolated launch. Reject a different binding on review. |
| Go, plan review, scout, orchestrator, ad hoc override and skip | Existing assignments, review requirements, tracking and spend identity remain intact. No binding bleed between children. |
| Resume, parent recovery and fresh replan | Restore the recorded choice despite changed defaults. Reject corrupt state. The fallback launch gets the revised blob and family, not Go's binding. Check targeted re-review without creating a new owner. Verdict counting belongs to review handoff. |

### Prohibitions and structural checks

- No placement gate, family switch, second order reader, resolver or hand-built child environment. Rerun the census, enumerate writers and absence readers for the binding and trace both launch paths through the tests.
- No general model escape hatch, prompt-only routing, changed defaults, live providers, wall-clock waits or service changes. Report `git diff --name-status` and the affected frontmatter diff. Keep existing rows unchanged unless specifically authorized.
- Run `env -u LIVE_MODEL_TESTS bin/test` with the named files. Show each new row red alone against its revert or mutation. Report both delivered reviews per `agents/implement.md`. The integrator checks the full and sibling gates.

### Release boundary

After routing, admission and an authorized fallback lane are verified, notify Jerry. Rebase the original worktrees for agent-chat WO-2026-125 (asks sign-out), WO-2026-119 (direct index) and [the dispatch audit](WO-2026-115-lane-attempt-evidence.md#restart-brief-2026-12-19--blocked-on-gpt-routing). Start from the revised briefs, not the rejected tips as landing candidates. Prioritize chat. The restarts are independent.
