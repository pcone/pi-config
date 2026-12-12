---
title: "Permanent seats are kept up; any named pi seat starts on mail; a seat that cannot start alerts the owner"
type: decision
status: accepted
date: 2026-12-13
---

# Permanent seats are kept up; any named pi seat starts on mail; a seat that cannot start alerts the owner

**Ruling (owner, 2026-12-13).**
- To charlie (DM `$4cFFtSnoAeirZvy7S_Z-bHKj7RJPkUxq2vRunKLgn4M`, as relayed by charlie in `$UKUWsIYkFBdJEOK3zIyNnr29v1_K4cYGmOKjqJnuzz4`): "need to make sure all the permanent seats are kept up, auto restarted if they go down, and alerted loudly if they can't be started somehow".
- To vps-setup's proposed list: "release-ci and pi-config QA are also just project seats, fine for those to be down. If I dm those project seats do they get brought up again though?" (`$pbQ3tMtavS913SLmgcLuKKta29YzqryAtUJX8BsWNzg`).
- To vps-setup's options: "Yeah start on mail is good. Make sure it's a general approach though, just hard coding those 4 project seats would miss any new ones I launched by asking" (`$8QHpq19wVkKOnbL2FH1BvaKIhVyqx4HFhLqc5aSjIwk`).
- To vps-setup's question whether a DM brings back a seat that was ended on purpose (a finished puppet), with "yes" recommended: "Yeah agree" (`$sTB935B9PGGbZkPXVSa8kT1qmF_xAYgn2jppOcSgwNQ`).

**What holds.**
1. **Permanent seats** are the tfd lanes (`delta`, `sigma`, `theta`), `pi-aux`, `bug-triage-tfd` and `bug-triage-tools`. A supervisor restarts any that is down on its own session, after a reboot too.
2. **Every other named pi seat starts on mail.** It is not listed. A seat qualifies when chatd holds an undelivered DM for it and its registration records a session. A new seat the owner has launched qualifies with no edit anywhere. A finished seat (ended by `/quit` or at a project's end) qualifies too: the DM is the signal. The owner gets one line saying the seat was down and is starting.
3. **A seat that cannot start alerts the owner loudly** by chat DM, naming the seat and the error. A seat that does not come online after a start counts. The alert repeats until the seat is up.
4. **Claude seats are alert-only.** Nothing starts a Claude process ([external-tools/013](../external-tools/013-tos-line-credentials-not-turns.md) item 1), so a down Claude seat alerts the owner.

**Why.** `bug-triage-tfd` was down from 2026-12-10 10:25 UTC until 2026-12-13, and #bug-triage-tfd reports sat unread. Nothing supervised seats. After the 2026-12-12 reboot, only the seats someone relaunched by hand ran.

Carrier: [WO-seat-supervisor](../../work-orders/WO-seat-supervisor.md).
