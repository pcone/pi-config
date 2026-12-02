# WO: claim a work-order number on the git remote

Slug-only draft. Status: **to plan** (owner 2026-12-03, `$R5_t8u_jximYNqGewGgIAMbPPcLQM_3gLOHpnVKDPm4`: "On your earlier questions - agree on all", to (a) below). One order for pi-config and tfd, which share the pre-push check.

## The problem

A session picks the next number by scanning every branch it sees and taking the highest plus one (`rules/work-order-numbering.md`). Two sessions can scan at the same moment and pick the same number; the pre-push check catches some clashes after the fact, and pi-config#24 records a case it misses.

## Ruling

The owner was asked "For work order numbers, I'm wondering if we should add a way for sessions to atomically grab a new one?" and chose (a) of:

- **(a) Claim it on the git remote (recommended).** The script creates a marker for the number on the shared remote. Git refuses to create a marker that already exists, so the first session wins and the other moves on to the next number. It works from every machine, including tfd-box, with no new service. The push check then reduces to "this number has a marker", so #24 is closed by design instead of patched.
- (b) Ask the chat server for the next number; only sessions on this machine can.
- (c) Keep the scan and fix the push check (#24's option 1).

## Settle at planning

- The marker's shape (a ref such as `refs/wo-claims/<n>`, pushed without force) and what it records (session, date).
- What becomes of the scan, the reserve-by-push step and the pre-push rival check in `rules/work-order-numbering.md`; each is replaced, not kept as a fallback.
- Whether a claimed number is ever released, and pi-config#24's rows as the acceptance floor.
