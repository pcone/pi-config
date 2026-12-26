---
title: "Mira takes tooling operations and model trials"
type: decision
status: accepted
date: 2026-12-18
---

# Tooling operations

**Ruling (owner 2026-12-18, chat to Mira).** “Seems like you should also take chat operations, hosting and model trials?” (`$-u-pVXiC-2hJBN5MUTQ2K2h4_xwDUoTcEWJn9bilCnc`).

Mira asked “Should I take the whole operations role, including infra and backups?” (`$CsPJJum-RESxEtjLjg_HhF8rk4fCA8_AevAofixeBVk`). The recommendation kept rokusho responsible until access checks and a recorded handoff. Keeping infra and backups separate would split deployment from recovery.

**Owner** (`$hh0MByQ9TCKbc480uUKMqV5ugVp5OPNbQIbKrqLN7rg`): “Yeah, do it. The private prototype needs to come off of Claude artifacts and into regular code deployed to asks”.

**Timing (owner 2026-12-18, chat `$QIbW_N-qxXiwVeiBj0A9UuY_ruDA0D2rwbH-Crk5Fc8`).** “Yeah no rush on migrating that - fine to just wait until the first usable version with all the data”.

**Recorder’s reading.** Mira takes the full role. This supersedes the operations exception in the [first handoff](../../docs/seats/rokusho.md#handoff-to-mira-2026-12-18), not rokusho’s second-opinion role. The artifact moves to asks under the [work map’s authenticated feed rule](../../work-orders/WO-work-scheduling.md). The ruling does not authorize publishing the private sample in a static bundle.

## Building during a Go hold

**Owner 2026-12-19 UTC** (DM to Mira `$5zf2kBeK010iqNy1oiCsvn1UD1I-2qt8aVk9_C338qs`): “You can launch gpt subagents, build with those”.

**Recorder’s reading.** For fresh tooling work, Mira can use [explicit model inheritance](../../docs/design/subagent-tools.md) at each launch, including reviews. This does not move a held request, lift a limit or change the Sol/Astra restart rule.

**Superseded in part (owner 2026-12-20, [model-tiers/010](../model-tiers/010-gpt-for-design-sol-reviews-and-integrates.md), rulings 2 and 7).** Astra does not implement. The fallback route uses DeepSeek V4.1 Flash for implementation and Astra for review. Inheriting the integrator model for a fresh build does not select that route.

## Priority

**Owner 2026-12-19 NZDT** (DM to Mira `$bu0zTC9WCctQBG1hpGpPasmFFmqGtu3htVDvZm1AUwM`, on the backlog in `$eojCtoTrEC1LJ4hKAELVgCLXTsWEtAvfyF9jNy_mC24`): “I think the list you gave me is a decent priority order, just being anything trivial but high impact from later steps forward and do alongside 2”.

**Recorder’s reading.** Keep [the five groups in order](../../docs/seats/mira.md#priority). Group 2 is lanes and scheduling. Bring forward work from later groups only when it is both small and high impact.

**Priority update (owner 2026-12-19 UTC, DM to Mira `$rjbl-Fe4Qom0yWvhzkyr3jNxXnjeErV8PzeKYPwWnc0`).** “Can we prioritize the chat/work organization stuff”

**Recorder’s reading.** This supersedes waiting for chat repairs to finish before starting work organization. Run [chat repairs and work scheduling together](../../docs/seats/mira.md#priority). The map’s cutover condition still holds.

## Work map inventory

**Owner 2026-12-20 UTC** (DM to Mira `$09hK_InYdEI0CCQpHkLe0gIPCUDgXS-aVS4DQr9VEbc`): “can you talk with Charlie and Jerry to get the tfd items laid out, feel free to use Astra workers for that too”.

**Recorder’s reading.** Coordinate one tfd inventory with the two tfd integrators. Astra may trace items and dependencies. The authors confirm the assignments. This does not authorize a migration or a deployment.

**Inventory sources (owner 2026-12-20 UTC, DM to Mira `$b9e4G_JAkmv0yP3-o5S54cNrGWmb_nPtJe6ygWtjoxs`).** “cool yeah mining chat history isn't necessary - be wary that some roadmap docs might be a bit stale”

**Recorder’s reading.** Use [repo evidence](../../docs/design/work-backlog-draft.md#reading-the-sample) for the backlog pass. A roadmap entry suggests work to check, not a current status.

**Delivery choice (Mira).** Build the renderer against synthetic inputs [alongside the inventory](../../docs/design/work-scheduling.md#work-map-delivery-plan-draft). Waiting for the feed would delay testing the interactions without protecting any live data. Keep the fixture outside the deployed page. **Superseded for fictional data** by the hosted preview ruling below.

## Hosted work map preview

**Owner 2026-12-20 UTC** (DM to Mira `$F3-ul14QqNUiAO666sPDcKltdkWW6R5ku6veLQDGGeo`): “can you host it on the asks page, as it would be when it's done - fine that it's still got fake data for now”.

**Recorder’s reading.** This supersedes waiting for all data before showing the map on asks (timing above, 2026-12-18). Host the [fictional preview](../../docs/design/work-scheduling.md#work-map-delivery-plan-draft) in the signed-in page. Keep the full-data check before retiring the private artifact.

## Work map display

**Owner 2026-12-22** (DM to Mira `$xDocUk8MAtVtqHlvvyBpVSW4xdO8kxyHJOmSbH0f5kc`): “I think we should keep bug/op/refactor separate from feature when displaying, unless there's a dependency relationship - that way the core feature graph remains clearly readable even when there's many bugs raised?”

**Recorder’s reading.** Separate by purpose in the view, not in the stored work graph. Keep recorded dependency paths visible. Shared feature membership alone is not a dependency.

## Work map conversion in feature chunks

**Owner 2026-12-22** (DM to Mira `$8uzedapL46ZKfV74Y9I1iGTYuWAMfr8pekgWzX2iSgM`): “feel free to do a chunked approach - I think as long as you land a whole feature worth of items at a time it's fine for the page to show partial data”.

**Recorder’s reading.** A validated feature can join the page before the whole backlog is converted. This changes when real data can appear, not the full-data condition for retiring the private artifact.

**Superseded in part (owner 2026-12-26, chat to rokusho `$lqHks6VP8lgf3Z6KejeUOz5nwnsrSmeWNEyhdvhcFbE`):** "We can just create the features they belong to without converting all the work items yet". He was answering agent-chat `work-orders/WO-2026-132-work-map-publish.md` question 5, on where a blocker in an unconverted feature sits.

**Recorder's reading** (rokusho). A feature the map publishes still includes all its confirmed items. A feature the map reaches only through a published item's need may appear partly converted. It holds only the needed items, is marked not fully converted, and claims no progress.
