# WO: a resume can carry a raised turn cap

Slug-only until dispatch. Status: **plan**, 2026-12-04.

## Rulings carried

- **(a) A resume can carry a raised cap** (owner 2026-12-04, `$inY8kr6_tl-HDMW8HPRyoWvug5fCjx7QqdJME9m8xHs` in `!DtywOykrzRpm3-JXac5oZARMGb1y_vGreMV9VE_xTs8`: "agree"), to vps-setup's options after the owner asked whether a capped worker having to be relaunched fresh was hurting us (`$x2W0NOcWmUEZXUv_MDQzmUHZwHnixEy-E8lRyM4CE4U`): (a) the resume call takes a new cap plus the one-line reason APPEND_SYSTEM already requires when a cap is raised, so the worker keeps its context and the cap stays a tripwire (recommended); (b) every resume gets a fresh budget automatically; (c) keep a fresh worker after each cap.
  - Recorder's reading (vps-setup): the new cap is an absolute turn count like the spawn's, compared against the cumulative `turnsUsed` (decision `subagents/046` § Consequences keeps counting across runs); it must exceed the turns already used. The reason is required whenever a cap is given, and is recorded with the run.

## Change

`subagent_resume` gains optional `turn_cap` (same type and resolution as `subagent_spawn`'s, `extensions/subagent-async/index.ts` ~:1432/:1499) and `turn_cap_reason` (non-empty string, required when `turn_cap` is given). Absent: today's behaviour (the recorded cap, `:1973`). Given: the resumed run uses it, the meta records it, the resume result's budget line shows the raised cap and the reason. A cap at or below the turns already used, or a cap without a reason, is an error naming which.

Supersede decision 046's "a resume buys one more grace window, not a fresh budget" with a note citing this ruling; the forward doc that states resume behaviour is rewritten.

Forward doc for resume and the cap: `agents/orchestrator.md` (§ Dispatch budgets). README.md documents no `subagent_resume` params.
