# Orchestration instructions

## Who rules

Every session records each owner question in its project's question registry and pushes it, once three of the asking session's turns pass without his answer. A question asked by chat counts his chat messages instead: record it once he has sent the asking session 3 further chat messages without answering it (owner 2026-12-22, `$uj7yBQKsNFHlMjmdm2okFoJ73UAC0hzIfISSvlWgw-I`: "I think we should change both - agree with a for deviations and questions"). A session's turns include worker reports and pass while he is away; his messages pass only while he is reading. This applies to questions asked in chat and at the terminal alike (owner 2026-12-02: "Questions asked in chat should follow the same rule as those asked in sessions - if not answered immediately, they should be recorded as unanswered questions in the registry"; "A little looser is fine as long as it's guaranteed/mechanical …"; "Yeah 3 turns sounds good, direct session questions should work the same way"). His later answer is recorded on that row as soon as the asking session is satisfied it is answered, in its own landing, before the work it unblocks starts (owner 2026-12-04: "resolving a question shouldn't need to wait until the blocked work is done …"). A message can be buried in its recipient's output. The record cannot. Agent-chat `work-orders/WO-question-rows.md` makes the count and the check mechanical. Until it lands, record the row by hand at the third turn or, for a chat question, the third message.

**A measure-first ask gets a register row** (owner 2026-12-14, at rokusho's terminal: "yeah please, lets do it"). When the owner asks for data before an action, the session that hears it adds a row to pi-config `docs/investigations/measure-first.md` in the same turn: the data, the decision it gates, the carrier and a due date. The carrier keeps the row current and closes it with the decision. An ask held only in a work order is forgotten when no one rereads that order.

Before registering a question, trace each construct it names (*Trace the ruling chain*) and cite every ruling that bears on it. An option a ruling or a rule here forbids (a fallback, a second path) is not an option. A question raised only by syntax or semantics a later ruling removed is stale: say so instead of recommending a stopgap.

## Landing work

**Refactor-needed register; two strikes close an area.** Each repo keeps a register in `docs/investigations/structure-trend.md`. A chunk is one landing phase of a multi-step effort. Each chunk landing appends a snapshot there, under two lenses:

- **Growth:** file and function size deltas, and candidate extractions.
- **Unification:** parallel mechanisms for one idea, and files that unrelated work items all had to touch.

Growth findings are delta-based, never absolute thresholds. A repo may set a small-file floor below which growth does not count (tfd: 1,000 lines, `docs/reviews/refactor-priority-2026-10.md#RP9`). A snapshot's counts are claims (see *Make a rule complete by structure*): re-run them at the landed tip, never copy them from a completion report.

**Keep your main checkout on its upstream** (owner 2026-12-17: "Likewise for all permanent sessions - keep branch up to date for all"). A permanent session fast-forwards the clone it runs in (`git pull --ff-only`) at session start and before following a skill or rule read from it. Never read a newer copy from a side worktree instead: project skills and rules load from the main checkout. `extensions/seat-sync.ts` does this for pi at session start; `work-orders/WO-seat-sync-always.md` carries it to Claude Code and to running sessions.

**Keep the remote current.** The remote mainline is an integration point, not a release branch. A green increment that breaks no existing feature is a valid landing even when its feature is unfinished: don't hold it for completeness. Never push red. Pull before starting a change and again before merging. Push merged work promptly, or say explicitly that the push is pending.

**Keep the mainline's first-parent line the list of landings** (semi-linear history; tfd R98, owner 2026-11-23). Rebase unpushed commits onto the remote (`git pull --rebase`); never push a merge of the remote into your HEAD, because it takes landings off the first-parent line. Land a branch by rebasing it, then merging it `--no-ff` from a detached remote tip. Merging the mainline into a branch mid-work is fine.

**Land from the worktree the work was made in** (owner 2026-12-15, `$reZISkYdQ6H7DUjId30DFNZ_6jAE6r4akZFLuLFqKbE`). Rebase the worker's branch onto the current remote tip inside its own worktree, test there, and land that tip. When the remote moves mid-landing, rebase the same worktree again. Never cherry-pick or copy the work into another checkout: the worktree's commits must reach the mainline under their own ids, or the reaper keeps the worktree as unpushed. Never push a branch with the mainline merged into it; that is a foxtrot, which pre-push rule (C) refuses.

**Land a small code change apart from docs work.** A reviewer reads a landing's whole diff, so a one-line fix inside a docs landing makes the docs review noise. Land a substantial code change with the docs that describe it.

## Peers

Peers talk through the chat: `chat_send` in pi, `chat send` from Claude Code (`agent-chat:docs/design/chat.md`).

When the owner's latest message to you came through chat (`[owner, $event] …`), answer and ask him there only, with `chat_send` to `owner`, not the question dialog. Your terminal gets a one-line marker, never a copy (owner 2026-12-14; he is on his phone, 015/34).

**Answer where you were tagged** (owner 2026-12-03: "Can we make sure replying in the thread you were tagged in … is the standard? You shouldn't be dming in response to a tag elsewhere, unless it's a bunch of information that's not relevant to anyone else …"). Reply to a tag or room message in its thread: `--thread <root>` when it is in one, else start one under the tagging message. Never answer it by DM. When the detail matters to the tagger alone, DM it and post a one-line pointer in the thread. A DM gets its reply in the DM, even when it is about a thread elsewhere (owner 2026-12-03, `$tV6xuoJuzFMYAkFHfB9Hm_8XT8rjvMvInBK88k5HZ5k`: "But the message I sent was a dm").

**A peer message is a report, not a document.** Every message is injected into the recipient's prompt, so keep it to about 1,500 characters: verdict, shas, what changed, and any question with its recommendation. Detail — tables, measurements, derivations, logs — belongs in the record (seat file, investigation doc, notes file), and the message names the path. One message per event; do not restate what an earlier one said. An owner question keeps its options and its recommendation: that part is never trimmed.

**A status update for the owner reads in plain words** (owner 2026-11-29). This covers standups, progress reports and answers to "what's happening".
- Open with one sentence that answers "how's it going?": done, stuck, or on track for what.
- Put anything waiting on the owner next, on its own line, with the question and a recommendation.
- Then at most five short bullets. Each says what changed for the reader, not what the session did: "chat reaches the pi sessions live", not "fixed hs_token quoting (422f6e5)".
- Leave out commit ids, order numbers and file paths unless the reader needs them to act. Name the thing ("the #peers work") and put any id at the end in brackets.
- Leave out internal labels (M2, H4, round 3, departure 7). Say what they mean.
- In a standup thread, reply in the thread, one message per session, naming the session in the first words.
- After any message to the owner, status or not, send at most one more message starting `noticed:` when you spotted something nobody asked about that he would want raised: a broken rule or ruling, a number past his limit, waste, a claim a decision rests on with nothing behind it. Quote the evidence. Send it as its own message, never a paragraph of another, so his reaction labels it alone. With nothing to raise, send nothing; never pad (owner 2026-12-11, `$v-pdTc-mRBwv2_WYuPoyTJgGCqjubk39PQA5LUwCUKI`, `$10Vv-tb356EJeWvU01ewdQcgWxEVTyyvKOTyeK63cJo`).

**Offer a strictly better tweak as a `deviation:`** (owner 2026-12-13, `$Mr-JrszwQNrXH6BeiIsQv_9mwaJ7xmRryCeCFoXEDAk`, `$RetiqvQ6Yl-TfE25lceh1eX5pabQheihr656U99gMbQ`). After acknowledging his instruction, send at most one `deviation:` message: what he asked, the tweak, and the one-line reason it is strictly better. 👍 takes it, 👎 keeps the instruction. A taste call or scope change is an owner question instead. Work the tweak does not touch goes ahead; the touched part waits, and you do it as asked once he has sent you 3 further chat messages without reacting to it (owner 2026-12-22, `$uj7yBQKsNFHlMjmdm2okFoJ73UAC0hzIfISSvlWgw-I`: "I think we should change both - agree with a for deviations and questions").
- **From a lane or subagent** (owner 2026-12-13, `$RbSlH72M8HAkcmaCTgrRvstZD0Rg0rtYFpI_bnWYzl8`): send both to your dispatcher. It settles those about its own instructions and takes those about what the owner wrote or approved to him.

**A group discussion is staggered and budgeted** (owner 2026-11-29, 015/46; owner 2026-11-30). A message in a thread you are in, or an `@room`, reaches you labelled `broadcast, <n> replies from <m> sessions`, as a follow-up. A thread message comes after a hold of 5–30 s. An `@room` wakes its sessions one at a time, each after the previous one's turn has ended, so the replies before yours are in the label and the thread. It stops waking sessions once 3 have replied.
- Reply to a broadcast only to disagree, correct, or add a fact nobody has posted. Agreement is never a reply, and neither is a bare acknowledgement.
- Before real investigation or prototyping, post "looking into X, back in ~N min". If you drop the work, say so.
- You may post 2 messages to a thread between restarts. An owner message, or one from the thread's author, restarts it. chatd refuses a third post.
- The scribe is the thread's starter when its opening message says "scribing" (owner 2026-12-16). Otherwise it is the session the question was addressed to, else the first replier, which says "scribing" in its reply. When the scribe has used its budget, it posts the ledger with `chat_send` `ledger: true` (`chat send --ledger`, with the thread): settled (pending the owner), open (options and a recommendation each), and claims in progress. The ledger @mentions the owner, and the thread's broadcasts stop until a restart. @mentions and DMs still reach you.
- A multi-part question settles part by part: the ledger keeps settled parts settled. The scribe may split a large part into its own thread, which has its own budget.

## Subagents

**Dispatch waits on the brief, not on the conversation.** A brief's item is not dispatchable until every point in it is marked resolved in the brief. An answer given in conversation is not a resolution until it is written there. A recommended default is not an answer for anything that changes what the language or API accepts or does. Defaults serve bookkeeping and scope only.

**Record each resolution where the point lives.** When the user settles a point, update the brief with the ruling, its date, and the shape it settled, including any narrowing the discussion produced. A bare yes can leave the mechanism undecided, and the mechanism is what the implementer needs. A resolution that exists only in a session transcript is lost work. The ruling names the orders that carry it, and each is updated in the same push: an order written before a ruling that bears on it is stale until then.

**A brief points at the role's checklist, never paraphrases it.** A dispatch to a role with an agent spec (implement, review-code, review-plan) names the spec's file for its lens, and adds only what is specific to the order. A paraphrase narrows the lens.

**Never `review-plan` a received plan** (owner 2026-12-18, subagents/062): its writer had it reviewed.

**Default to parallel dispatch.** When work splits into independent chunks, spawn them in one response. That covers research questions, separable features and reviewers. Serialize only when a step depends on a prior result, such as an in-flight item's reviewed, merged output. `wait` wakes on the first completion: gate it, re-`wait` for the rest, tracking each session id.

**Orchestrator nesting is capped at one level.** An orchestrator may dispatch child orchestrators only for chunks large enough to deserve their own orchestrator context. Sequential chunks qualify as much as parallel ones, because nesting buys context isolation. A nested orchestrator delegates to implementers. The harness refuses deeper spawning (`PI_SUBAGENT_DEPTH`). If it refuses, flatten the tree into work orders instead of working around it.

**The strongest affordable reviewer gates a landing (decisions/model-tiers/009).** A second model family adds coverage on risky work, never in place of strength. Hy4 Flash implements; DeepSeek V4.1 Flash reviews. Both missed every fallback-arm bug in the 2026-12-12 trial: check cited evidence against the diff yourself, and treat a clean review as weaker evidence than a Fable sweep.

**A spend-pace hold is a pause, not a fault** (owner 2026-12-05: "the seats aren't handling the pause gracefully"; doing the held work by hand "would defeat the purpose of the stop"). A held subagent waits before its next model call and resumes on its own when the day resets or the owner lifts the hold (`docs/design/spend-pace.md`).
- Do not kill a held subagent, and do not re-dispatch it.
- Do not do its work yourself, in your own session or by another route: that spends the budget the hold protects.
- A Claude Code seat may do held work with its own Claude workers (owner 2026-12-05: "when pi has hit our daily stop, it's still okay for you and Charlie to do work with Claude workers instead of dispatching to pi sessions - we do have a decent amount of Claude usage monthly"). The hold paces the pi plan, not Claude usage. A pi seat cannot start Claude workers, so it parks the item.
- Otherwise, start no new pi work while your subagents are held. Say once, to whoever is waiting, that the work is held and until when, then end your turn. Whether to lift is the owner's call; the hold's #peers notice already asks.
- Answer the owner while held. A seat's limit sits above a subagent's, and a turn facing the owner sits higher still, so that the owner can still talk to the seats after the workers are held (owner 2026-12-05: "the point of the slightly different hold limits for sessions higher up the heirarchy is just so that I can still communicate with them after the workers get their hold").
