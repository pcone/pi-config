# Work map: chat and scheduling backlog draft

**Planning sample, not a queue.** At pi-config `fb68fd8` and agent-chat `dd8a281`, chat repairs and scheduling can run together. The direct-room index needs worker routing, not the work map. The lane lifecycle needs a durable claim, not a deployed page. Neither the page nor routing is a prerequisite for fixing wait admission.

This tests [the file proposal](work-scheduling.md) against [the approved plan](../../work-orders/WO-work-scheduling.md) (owner 2026-12-18, points 1–13). The [priority update](../../decisions/sessions/011-tooling-operations.md#priority) (owner 2026-12-19) sets the focus, not a priority label for each feature. No scheduler should read these tables.

## Reading the sample

[Inventory sources](../../decisions/sessions/011-tooling-operations.md#work-map-inventory): use the repos, not chat history. Check roadmap and seat entries against plans, orders, rulings and landing records. For example, tfd at `159ce5ea1` lists WO-529 under both In flight and Next despite its landing. Flag conflicting evidence for the author rather than counting the entry as outstanding.

**tfd source coverage is not the backlog size.** At `29118b2e3`, `docs/plans/work-map-draft.md` § Source pass covers 161 distinct source files at `159ce5ea1`: 72 plans (2 reference, 12 historical, 58 labelled open) and 89 drafts without order ids. It excludes 17 other orders with draft text. One file can cover several items and several files can name the same item. Reconcile the proposed groups with direct waits, landing evidence, bug intake and the refactor register before counting outstanding work.

`A` means `agent-chat`, `P` means `pi-config`. Each row proposes one item. The feature column names the outcomes it serves, not work that inherits its urgency. Bug numbers refer to the item's repo. The [triage queue](../bug-triage-queue.md) holds the pins.

The needs column proposes direct item edges and file-qualified question references. `[]` proposes no item or question prerequisite. `?` means the list is incomplete: refuse conversion, don't emit an empty list. Checks and unresolved design work in the last column are not question ids. A real item still needs its author to confirm membership and its waits, including external gates.

## Chat delivery and routing

Sources: agent-chat `work-orders/WO-dm-room-continuity.md` §§ Mira and rokusho, Replanned work; `WO-wait-lifetime.md` §§ Replanned work, Queue replan; [worker routing](../../work-orders/WO-order-family-route.md#release-boundary). A branch is evidence of a plan, not a landing.

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| A:wait-admission | bug #50 | Delivery | [] | `05e13d3` covers socket admission and the check-in clock only. |
| A:ack-identity | bug #52 | Delivery | ? | Remove the acknowledged entry even if its position changes. Resolve transfer during a write. |
| A:rename-ack | bug #57 | Delivery | ? | Acknowledge on the connection that owns the mail. Check the [two rename probes](../seats/mira.md#rename-evidence-for-the-queue-plan) before deciding whether to split from #52. |
| A:wait-claims | bug #53 | Delivery | ? | Releasing one claim must not expose mail another reader holds. Settle concurrent answers. |
| A:wait-visibility | bug #51 | Delivery | A:ack-identity, A:wait-claims, ? | A reader needs a prefix it can acknowledge in each room. Check the sleeping watch on release. |
| A:wait-scan-release | bug #49 | Delivery | A:wait-admission, A:wait-visibility, ? | A failed scan must release its ownership before rechecking the watch. |
| A:wait-registration | bug #54 | Delivery | ? | Distinguish a repeated hello from rollback with an attached wait. |
| A:wait-settlement | bug #50 | Delivery | ? | Resolve registration end, rendering and check-in races. Confirm the split with registration and scan cleanup. |
| A:wait-print | bug #56 | Delivery | ? | Distinguish an acknowledged reply from one never queued. Test the same DM in both cases. |
| A:direct-index | refactor `m.direct` | DM continuity | P:order-family-route, P:family-admission | Verify the fallback route. Restart WO-119, not its rejected tip. |
| A:direct-invite | bug #47 | DM continuity | A:direct-index | Serialize a send with an invite still joining. |
| A:dm-split-conflict | bug #44 | DM continuity, Delivery | A:direct-index, A:wait-scan-release, A:wait-settlement, `{question: 'pi-config:docs/reviews/tooling.md#TL4'}` | Seed the split without a rename. Report it without picking a room. Settle the error paths. |
| A:dm-handover | bug #43 | DM continuity | A:direct-invite, ? | Reuse the pair lookup. Settle where the conflict check lands. Include mirror recipient #48 in the handover tests. |
| A:retire-old-dm | ops | DM continuity | `{question: 'pi-config:docs/reviews/tooling.md#TL3'}` | Done 2026-12-20 NZDT. Both peers use the newer room. See the receipt in agent-chat `WO-dm-room-continuity`. |

[TL3 and TL4](../reviews/tooling.md#tl3--which-dm-room-a-split-pair-uses) (owner 2026-12-19) are answered. The first permits a repair for one pair, not a general choice of room. The second rules out searching both histories. The [restart approval](../reviews/tooling.md#tl3--which-dm-room-a-split-pair-uses) covered that repair only.

Before converting handover, settle whether #48 is an independent landing or part of #43. Test both directions of the [issue-to-item relationship](work-scheduling.md#what-does-a-purpose-identify). Do not infer issue closure from the purpose field.

## Scheduling and the authenticated map

Sources: [delivery plan](work-scheduling.md#work-map-delivery-plan-draft), [scheduling points 4–13](../../work-orders/WO-work-scheduling.md), agent-chat `docs/design/chat.md` §§ `#owner-asks`, The Stop hook. The reader's repo and the split below are proposals.

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| P:work-file-contract | feature | Scheduling, Map | [] | Settle stage declarations, references, priority vocabulary and tracked facts against backlog examples. |
| P:work-graph | feature | Scheduling, Map | P:work-file-contract, A:map-stages | Validate pinned repo fixtures through the [shared projection](work-scheduling.md#work-map-delivery-plan-draft). Reject cycles, missing facts and unknown stages. |
| P:attempt-records | feature | Scheduling, Lanes | P:work-file-contract | Track claims, releases and external gates. An old release cannot free another attempt. |
| P:order-item-binding | feature | Scheduling, Dispatch | P:work-graph | Check the backlink, stage assignments and landing trailers. Keep the working checklist in the order. |
| A:question-readers | refactor registry identity | Questions, Scheduling | P:work-file-contract | Move shared readers and mirror identity before moving rows. Preserve thread roots. |
| P:question-readers | refactor host readers | Questions | A:question-readers | Verify wrappers and validators against the shared reader. |
| P:question-files | feature | Questions, Scheduling | P:question-readers, ? | Account for prose-only questions and cross-repo references before the one-pass rewrite. |
| P:backlog-files | feature | Scheduling, Map | P:work-graph, ? | Confirm features and priorities. Before question migration, qualify refs by file. |
| P:work-state | feature | Scheduling, Map | P:work-graph, P:attempt-records, P:order-item-binding | Derive readiness and completion once. Check a question raised during an attempt and a released claim with that question still open. |
| A:stop-work-state | feature | Scheduling | P:work-state, P:backlog-files, ? | Switch Stop and the backlog view together. Check the recipient in each repo the hook reads against [seat routing](#seat-inventory). |
| A:work-map-feed | feature | Map | P:work-state, ? | Extend `AsksMirror`. Check the [recovery cases](#room-and-completion-checks) before relying on its index. Prove that a failed update leaves a complete view and restart does not repost. |
| A:work-map-view | feature | Map | [] | Landed in agent-chat `8e547ec` (WO-123). Synthetic facts only. |
| A:map-stages | feature | Map | A:work-map-view | Landed in agent-chat `2713f17` (WO-124). Replay stage waits with fictional events. |
| A:map-question-replay | ops | Map, Questions | A:map-stages | [Replay a committed question](#linked-question-replay-proposal) locally. No hosting or feed. |
| A:work-map-host | feature | Map | A:map-stages, A:asks-signout | [Host the fictional sample](work-scheduling.md#work-map-delivery-plan-draft) on asks. Keep real questions and sample data separate. |
| A:work-map-integration | feature | Map | A:work-map-host, A:work-map-feed, ? | Replace the sample with authenticated updates. Verify a detail change advances sync before relying on live question links. |
| A:work-map-cutover | ops | Map | A:work-map-integration, P:backlog-files, ? | All repos' data, restart approval, tested infra pin and authenticated access checks before retiring the artifact. |
| P:maintenance-shares | feature | Scheduling | ? | Replay bug and proactive refactor trends separately. Check [filing, severity and closure evidence](work-scheduling.md#what-does-a-purpose-identify) before setting policy inputs. |
| P:next-work | feature | Scheduling | P:work-state, P:maintenance-shares | Hard overrides before shares, then inherited priority and stable id. No boost for multiple paths. |
| P:dispatch-overlap | feature | Dispatch | P:work-state | Compare the spike's file set with in-flight work at dispatch, not when drafting the item. |
| P:prune-proposals | ops | Scheduling | P:backlog-files | Use backlog age evidence. Each deletion requires owner confirmation. |

## Lanes and review handoff

Sources: [dynamic lanes](../../work-orders/WO-dynamic-lanes.md) points 1–7 and migration proposal, [report checks](../../work-orders/WO-review-report-lines.md), [review handoff](../../work-orders/WO-review-exhaustion-handoff.md). A review run, a dispatch attempt and a sealed landing are different facts.

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| P:order-family-route | feature | Dispatch, Lanes | [] | Settle field location, model authority and conflicts. Route both reviewers with the implementer. |
| P:family-admission | feature | Dispatch, Lanes | [] | Check Go and GPT separately. The fallback needs both. |
| P:lane-attempt-evidence | ops | Lanes | P:order-family-route, P:family-admission | Verified fallback route. Restart WO-115, not a second experiment. Discard the rejected associations. |
| P:lane-capacity-replay | ops | Lanes | P:lane-attempt-evidence, ? | Need outcomes as well as matched attempts. |
| P:seat-routing | refactor `triage-seats` | Dispatch, Lanes | [] | Separate the work recipient from Claude alert coverage. Check [answer handoff](#room-and-completion-checks) as well as Stop. |
| P:lane-lifetime | feature | Lanes | P:attempt-records, ? | Settle name reuse and crash recovery. A disconnect is not a stop. |
| P:lane-launcher | feature | Lanes | P:lane-lifetime, P:lane-capacity-replay, P:seat-routing | Owner authority for launch and limits. Prove hand-back and stale releases on fixtures. |
| P:lane-pilot | ops | Lanes | P:lane-launcher | Mira and Jerry select then-ready single-stage work. Do not reserve an order. |
| P:lane-children | feature | Lanes | ? | [SL13](../reviews/spend-and-lanes.md#sl13) needs both a live process identity from chatd and disk adoption. Split at the repo boundary. |
| P:retire-fixed-lanes | ops | Lanes | P:lane-pilot, P:lane-children | Agree the boundary for new work, drain each seat, confirm each stop with the owner. |
| P:review-verdict | bug #85 | Reviews | [] | Share the report reader. A reviewer launch is not a delivered verdict. |
| P:review-report-lines | feature | Reviews | P:review-verdict | Check contradictory reports with that reader. |
| P:review-handoff | feature | Reviews, Dispatch | P:review-verdict, ? | Settle the round unit and durable order and replan identities. |

The sign-out, index and audit restarts share [fallback prerequisites](subagent-tools.md#review-completion-and-handoff). None depends on another. The owner put chat first, so do not encode a fictional dependency to force that order. Do not make the evidence run depend on a new lane launcher whose limits it informs.

## Questions and the asks page

At agent-chat `d8c1705` and pi-config `47d3829`, the asks room and answer check have landed (A `894f66f`, P `642ef1f`). The check reports unrecorded answers without refusing the push. Reuse the live threads (A `b2d0223`), filters and paging (A `d49c501`). The ruled filter shows answered rows with room posts, not the entire registry (A `d166da2`). See agent-chat `docs/design/chat.md` § `#owner-asks`.

### Registry and page

The shared registry already supplies placement, weight, reversibility and confidence in `--detail` (agent-chat `docs/design/registry.md` § Detail view). The room's `dev.pi.ask_detail` omits those structured fields (`apps/chatd/asks.ts`, `detailContent`). Carry them through once. Do not parse the displayed Markdown again.

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| A:question-rows | feature | Questions | ? | `WO-question-rows`: settle how to mark chat and terminal questions and count the asking session's turns in both harnesses. Report missing rows on start and push. Include agent-chat's own registry. |
| A:question-wording | feature | Questions | ? | `WO-question-wording` (2026-12-16): check the writing record and both fresh reads. At dispatch the owner chooses whether to rewrite open tfd rows or name dated exceptions. |
| P:question-explain | feature | Questions | ? | Split the pi-config change from `WO-question-wording`: include owner questions in the `explain` skill trigger. |
| P:question-block-checks | feature | Questions | ? | Agent-chat `docs/TODO.md`: check `Current`, duplicate headings, hidden rows and open asks in closed reviews. Settle host conventions. Reuse the parser's trailing rows. Duplicate row ids are not duplicate headings. |
| A:question-terms | feature | Questions | ? | `WO-ask-format` F4d: require each asker's rewrite and clean dry runs on both host mainlines. Enforce invariant 17 and carry Terms in the typed block and detail. |
| A:shared-terms | feature | Questions | A:question-terms, ? | F5: settle how to share a definition used in three or more asks. [SL3–SL5](../reviews/spend-and-lanes.md#sl3) repeat “lane”; all three are answered. |
| A:question-detail | feature | Questions | ? | Carry the structured fields through the room. Check parent links across the file move. Deferred and answered rows lack the open row's required fields. |
| A:question-groups | feature | Questions | A:question-detail, ? | Show parent and child questions together and display reversibility. The page's priority groups are not parent links. |
| A:quick-answers | feature | Questions | A:question-detail, ? | Derive quick and FYI controls from weight, not extra question states (owner 2026-12-03). |
| A:confidence-view | feature | Questions | A:question-detail, ? | Sort by confidence. Check preselection against the marked choice and confidence level. Keep submission explicit. |
| A:confidence-calibration | feature | Questions | ? | Compare confirmed picks with recommendations by asker and level. Settle attribution, edits and free-text answers before counting. |
| A:dialog-routing | feature | Questions, Delivery | ? | `WO-chat-questions` (015/53, owner 2026-12-01): owner probes P1/P6 for input tracking, P2/P3 for routing, P4 for duplicate notices and P5 for installation. Keep the Claude path. |
| P:dialog-instructions | feature | Questions | A:dialog-routing, ? | Wait for restart approval, owner installation and live checks L1–L7. Do not change pi's chat rule. |

For the wording gate, the tfd trace at `6e84d4e4e` returned no hits: `python3 scripts/ruling_trace.py 'WO-question-wording|grandfather.{0,50}open (tfd )?rows|two fresh reads|question.{0,15}writing (pass|record)|item cell alone'`. Keep the choice in the order, not a guessed question reference.

The Terms dry run is separate from the wording gate (`tests/registry/terms.test.ts`). The owner chose local Terms first (2026-12-04) and restricted them to work-internal words (2026-12-11). A backtick alone does not require an entry.

**Confidence.** The owner chose coarse levels with a basis and calibration against answers (`WO-ask-format`, 2026-12-03). The recorder proposed preselection on `high`. The page selects the marked option regardless of level (`apps/asks-page/app.js`). Test a disputed recommendation: the asker's pick stays marked but confidence cannot exceed `medium` (owner 2026-12-11). Light and FYI asks have no confidence.

**Calibration.** An answered row can lack both structured confidence and an asker. A thread reply alone does not establish a pick. “Ask about it” requests discussion. A qualified answer needs confirmation (`WO-owner-asks-routing`, owner 2026-12-03).

### Room and completion checks

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| A:question-digest | feature | Questions | ? | Batch non-blocking notifications, not blocking ones (`WO-chat-rooms`, B, owner 2026-11-30). Settle the period with the owner. |
| A:asks-signout | bug #63 | Questions | P:order-family-route, P:family-admission | Agent-chat WO-125 failed review. Refactor smoke helpers and thread history before fixing sign-out. See agent-chat `work-orders/records/WO-2026-125-asks-signout.md`. |
| A:question-retry | bug #58, #59 | Questions | ? | Recover the accepted post even if the row changed or disappeared. |
| A:question-edit | bug #60 | Questions | ? | A revert restores the visible text. An unchanged retry preserves the answer and does not repeat the edit. |
| A:question-reply | bug #61 | Questions | ? | A reply before post recovery reaches the responder once and is not misreported as unmatched. |
| A:question-repo-fill | feature | Questions | ? | Agent-chat `docs/TODO.md`: the first-fill marker covers the whole room. Settle how a repo added later announces its existing backlog. |
| A:question-mirror-cost | ops | Questions | ? | `WO-owner-asks-room` stages 4–5: reconcile start-check cost, warm and changed passes, and 24-hour fetch counts, wall time and git growth with the recorded baseline. |
| P:question-completion | feature | Questions, Dispatch | ? | `WO-chat-rooms` point 5 (owner 2026-11-30): require a real row for each question at subagent completion. Check coverage across roles and harnesses. |

- **Notifications.** First fill notifies only blocking rows (Q1, owner 2026-12-02). After fill, each newly posted open row notifies (`tests/chatd/asks.test.ts`). Neither rule sets the digest period.
- **Recovery.** [Triage](../bug-triage-queue.md) reproduced agent-chat #58–61 on `d8c1705`. The three items distinguish outcomes, not proposed landing boundaries. Agent-chat `work-orders/WO-asks-recovery.md` tracks the shared index and the five failing cases. Keep #27 (missing posts) separate.
- **Cost.** Stage 5 records the start inside one second and marks the two pass timings missed. Recover any historical readings before planning fresh measurements. Do not treat the fetch baseline as the 24-hour result.
- **Routing.** Answer delivery landed (A `9cdccc6`, `cc119b3`). When P:seat-routing changes, test who receives and may answer in the thread. An offline asker still in the peer list retains it. An absent asker hands it to the repo's integrator (owner 2026-12-05). Keep closed threads readable, not open to session replies (owner 2026-12-06).
- **Completion.** [R4](../../decisions/subagents/043-owner-state-and-checkpoint-recoverability.md#r4--the-gate-at-the-completion-acceptance-point) checks reference syntax for declaring schemas. [The registry lookup](../../extensions/lib/owner-row.ts) serves checkpoint references. Neither proves a report's row exists. Keep this distinct from A:question-rows, the three-turn check for overdue registration (owner 2026-12-02).

Trace at tfd `1e2d6cf57` (R4, owner 2026-10-19): `python3 scripts/ruling_trace.py 'F4d\b|shared terms|preselect.{0,22}high|confidence.{0,35}(sort|preselect|pick|calibrat)|owner_asks.{0,30}(exist|row)|subagent.{0,28}question row'`.

## Spawn declarations and spend

Agent-chat `work-orders/WO-chat-review-recs-2026-12-14.md` records the owner's 2026-12-15 approval for measurement only. The [ledger](spend-pace.md#ledger) gets a declared or inherited order, or `null` ([SL1](../reviews/spend-and-lanes.md#sl1), owner 2026-12-09). The [spawn check](subagent-tools.md) verifies a supplied order against the child's tree (058, owner 2026-12-12). Neither requires an order on every launch.

| Item | Purpose | Features | Needs | Scope or gate |
|---|---|---|---|---|
| P:spend-leaf-stamp | feature | Spend | ? | R2026-12-14-2: label each spend leaf. Settle how to distinguish ad-hoc work from missing evidence without requiring another input. |
| P:spawn-declaration | feature | Spend, Dispatch | ? | R2026-12-12-1: require an order id or an explicit ad-hoc marker at launch. This behaviour change still needs approval. |

R2026-12-12-1 identifies a recommendation in agent-chat `docs/chat-reviews/2026-12-12.md`, not a question row. The 2026-12-14 report records no reply to the original DM (`$K_gNtcBG-IpuGOeA9QusEXfHNUf4bnRp4dWxSW6O_Rw`). Under 015/56 (owner 2026-12-02), an owner question unanswered after three turns of the asking session needs a registry row. Before conversion, check the original ask and record any overdue question. Do not turn a report id into a registry link.

## Dispatch evidence

Use these cases at pi-config `b5952bf` and agent-chat `d8c1705` to check the [attempt sequence](work-scheduling.md#what-proves-that-work-started-or-finished). They test the distinction between a worker report and shared scheduling facts, not the choice of storage.

| Observation | Migration check |
|---|---|
| An implementer and reviewer with the same order path produce one dispatch ([ownership test](../../tests/work-record-ownership.test.ts)). A resumed implementer can report again under the same session id ([capture tests](../../tests/work-record-capture.test.ts)). | Count claims, not spawns. Keep distinct reports from one session. |
| An isolated worker commits its record on its branch. A non-isolated worker leaves it for the parent to commit. Without `wo_record.py` a worker can deliver without a record ([landing tests](../../tests/work-record-landing.test.ts), R1, R2, R5). | Check visibility from a second checkout. A missing worker record does not mean the item is free. |
| Integration rejected [WO-115](../../work-orders/WO-2026-115-lane-attempt-evidence.md) at `ded3ec6` and agent-chat WO-119 at `dad0e09` after final review approvals (restart briefs, 2026-12-19). | Neither candidate closes its item. Preserve the restart gates. |

A branch can outlive a refused dispatch (landing tests, “names the branch a refusal leaves behind”). A tracked file under `work-orders/records/` need not be a dispatch record. At the tips above, `git ls-tree -r --name-only HEAD work-orders/records` lists no files in pi-config and one in agent-chat: WO-122’s census and cost measurements.

## Seat inventory

At the same tips, compare the [Mira backlog](../seats/mira.md#backlog) with [rokusho’s backlog](../seats/rokusho.md#backlog) and handoffs. Reconcile by responsibility, not by matching titles.

- **Routing.** Claude’s Stop hook checks the discovered pi-config registry at `origin/<mainline>` (agent-chat `docs/design/chat.md` § Backlog stop, owner 2026-12-17). [The routing table](../../extensions/lib/triage-seats.ts) selects rokusho. Seven rows are done and one is running. Mira’s ready work does not block rokusho’s Stop. Check that a pushed feature branch cannot change that answer (agent-chat `tests/chatd/backlog-hook.test.ts`). When P:seat-routing separates the work recipient from [Claude alert coverage](../../work-orders/WO-dynamic-lanes.md#migration-proposal-not-dispatchable), repeat the check. [GPT dispatch](../../work-orders/WO-drop-claude-workarounds.md) must not remove Claude’s checks.
- **Transfer.** The [operations handoff](../seats/rokusho.md#ops-and-trials-handoff-to-mira-2026-12-19) supersedes the first division of duties ([owner 2026-12-18](../../decisions/sessions/011-tooling-operations.md)). Count the work map once. Mira verifies the replacement before rokusho removes the artifact. For the stress trial, rokusho finishes the existing run while Mira can score completed pairs.
- **External gates.** The Hy4 comparison needs a week of landings. Its December 24 due date is not evidence. For [Jerry’s trial](../../work-orders/WO-astra-tooling.md#stages), finishing the day of observation permits comparison with the baseline, not a keep decision.
- **History.** Do not import the [Mac handover](../seats/pi-config-mac.md) as live claims or interpret “None yet” in the [triage handover](../seats/bug-triage-tools.md) as an empty queue. In the [queue](../bug-triage-queue.md), pi-config #41 supersedes #39. The owner accepted the residual risk in pi-config #48 ([BT9](../reviews/bug-triage.md#bt9), 2026-12-15). Neither disposition creates a separate landing.

## Migration checks

- **Preserve discussion.** The asks mirror keys details by origin, file and id. A missing file can close a post. Exercise a one-time move with an open thread, an edit, a reply during migration and a restart. Verify the same post and answer history, one live detail and no duplicate notification. Do not keep a second lookup name.
- **Move readers before rows** ([point 13](../../work-orders/WO-work-scheduling.md), owner 2026-12-18). For A:question-readers, test a parent and child moving to separate files (`registry/registry_format.ts`), an answer awaiting recording (`registry/unrecorded.ts`), live and ruled posts (`apps/chatd/asks.ts`) and a previously seen question (`extensions/owner-asks/lib.ts`). For P:question-readers, test completion reports and checkpoint references (`extensions/lib/owner-row.ts`). A move must not make a seen question look new.
- **Check the registry migration against two snapshots.** From pi-config, with agent-chat at `28e14ae`, run `bun node_modules/agent-chat/registry/cli.ts parse --root . --ref bb99e1a` and repeat at `fb68fd8`. The [triage registry](../reviews/bug-triage.md) grows from BT1 to BT1–BT9. The repo goes from 25 rows to 33: 27 answered, five open and one deferred. Agent-chat at `28e14ae` has no rows.
- **Keep waits on the consuming step.** For [agent-chat #23](https://github.com/pcone/agent-chat/issues/23), the redraw work needs both `{question: 'pi-config:docs/reviews/bug-triage.md#BT7'}` and `{question: 'pi-config:docs/reviews/bug-triage.md#BT8'}`. Answering one leaves the other open. Neither gates the fixture deadline. The other three open rows ([MR1 and MR2](../reviews/model-routes.md), [SL8](../reviews/spend-and-lanes.md#sl8)) explicitly block no code.
- **Separate answers from completion.** [SL13](../reviews/spend-and-lanes.md#sl13) is answered, but [stage 6](../../work-orders/WO-idle-lanes.md#stages) still carries child adoption.
- **Retire duplicate state.** Replace seat status cells and order-status scraping (`agent-chat:apps/chat-review/collect.ts`) with the shared derivation. Test a rejected branch, a partially landed issue and an answered question that still needs an external approval. No branch tip, issue label or answered row alone proves completion.
- **Replay a wait owned by a stage.** Use tfd `docs/plans/work-map-draft.md` § Offline fixture: call marks at `a9b59814d`. Check both event orders: answer first and land A first. Neither alone releases B. Clearing both waits does not land the order. The synthetic replay covers both orders. The [linked replay](#linked-question-replay-proposal) must preserve the consumer from the plan and read the answer from the registry.

Before cutover, confirm the remaining project backlogs with their authors.

### Call marks source check

The [stage proposal](work-scheduling.md#stage-declarations-and-waits-proposal) uses tfd’s two traced waits on B. The inventory at `a9b59814d` describes sources at `159ce5ea1`. At that pin:

- A needs WO-594. Its landing record (`work-orders/records/WO-2026-594.md`) names first-parent merge `d2afda75d`. Child `fbdb44329` records it. The following note distinguishes the landing from a green suite.
- B needs A and W594-Q4. WO-596 § Implementation Specification also names C2 and C. The pin has no `work-orders/records/WO-2026-596.md`. Headings don't identify separate landings. Don't infer dispatch readiness from two cleared waits, or completion from landing B.
- In tfd, later stages append their own landings. The order closes on the last required one (R98, 2026-11-23; FS17 in `docs/reviews/fable-sweep-2026-11-27.md`, 2026-11-27; R145, 2026-12-15).
- W594-Q4 is open. Its Unblocks field names B alone. These reads returned `true`, then the title, the wait and three options. Run from a prepared pi-config checkout with agent-chat `8e547ec` and the pinned tfd clone beside it.

```sh
bun node_modules/agent-chat/registry/cli.ts parse --root ../tfd-charlie --ref 159ce5ea1 |
  jq -e '[.files[] | select(.key == "docs/reviews/owner-review-wo-2026-594.md") | .rows[] | select(.id == "W594-Q4") | .["question-state"]] == ["open"]'
bun node_modules/agent-chat/registry/cli.ts ask-list --root ../tfd-charlie --ref 159ce5ea1 --detail |
  jq -e '."docs/reviews/owner-review-wo-2026-594.md#W594-Q4" | [.title, .unblocks, (.options | length)]'
```

### Linked question replay (proposal)

Keep the [source check](#call-marks-source-check) local. Use the traced edges as inputs. Don't parse Unblocks prose into edges. Use synthetic posts and replies, not room history. Simulate stage landings and changes to the registry in isolated fixtures.

**Boundary (Mira, agent-chat `ea908d4`).** The stage tests inject details. The mirror tests commit precomputed views. Neither fixture tests whether a registry edit reaches the right link. Join the production paths in a test, not by exporting the mirror’s private `plan` or `detailContent`. This checks successful passes. It cannot establish delivery after a lost response.

1. Commit fictional review files made with `tests/registry/fixtures.ts` to isolated clones from `tests/helpers/registry-fixture.ts`. Share the `registry/client.py` adapter in `tests/chatd/unrecorded-hook.test.ts`, not its stand-in process or fake view files. Keep Git transport local. Pin the reader’s configured origin and mainline separately: a commit doesn't pin configuration. On a cold read, disagree with the pinned commit in both the checkout and the local branch. Check the same SHA reaches `--plain`, `--all --plain` and `--detail`.
2. Run `AsksMirror.load` and `pass` against an in-memory room and controlled clock, following the fake core boundary in `tests/chatd/nudge-world.ts`. Keep discovery, `readRegistries`, `parseView`, `validateDetail` and the mirror writes real. Record writes at the call, including the assigned post id. A resolved `pass()` can hide a logged failure. Check logs, alerts and the ordered writes, including no writes on an unchanged pass.
3. Pass those state events to `createStore`, then update `mountMap` in `tests/map-preview/host.ts`. Follow B’s question through `onQuestion`. Check `<origin> <file>#<id>` against same-id controls differing in file or origin. The GitHub link is not the thread. Change only the detail, then add a synthetic reply through `applySync`: expect new text then a count change, neither releasing the wait.
4. Vary the order of A landing and the recorded answer. B needs both. Check ruled detail names the original post before closure. Reopen on a different post: the same link blocks again with zero replies, even after a late reply to the old post. A reply to the new post counts. Keep the host, smoke helpers and thread-history reads out of the replay.
5. Contrast an answered row that never had a post, a withheld detail for a posted row and an explicit removal. Check the different upstream evidence. For each missing reference the mounted map must show a diagnostic, not ready work. Restore a valid update and check the link again.

**Feed gate.** An answered registry row can lack a post (agent-chat `docs/design/chat.md` § #owner-asks, Page). The offline map requires detail for every referenced question. A:work-map-feed must distinguish an answer without a post from an incomplete sync. Never infer an answer from missing detail.
