---
title: "Root commands run through a model-free executor that needs the owner's TOTP code per command"
type: decision
status: accepted
date: 2026-12-13
---

# Root commands run through a model-free executor that needs the owner's TOTP code per command

**Ruling (owner, 2026-12-13, DM thread to vps-setup `$GZSnD36KKGu-iLzgZx6fw3rBa4tt4krRwm5OquhNaPk`):**
- "Want to investigate feasibility of a dedicated agent on my Scott account with sudo permissions with very locked down tool use. Essentially would only have access to run shell commands through a mechanical manual signoff by my - otherwise no other tool access. Would replace me needing to ssh in and run sudo stuff manually. The approval gate could go through chatd as dms to me which I approve with an react emoji or similar?" (`$GZSnD36KKGu-iLzgZx6fw3rBa4tt4krRwm5OquhNaPk`).
- To vps-setup's design (a model-free executor; approval by TOTP, by emoji, or by both, with TOTP recommended): "Yeah totp sounds like the way to go here" (`$LI-ggib_FTB85leBJc14_dfvxUTA7kAj--ADninmeYg`).

**What holds.**
1. **No model holds root.** A small executor with no model runs a command text the owner approved, exactly as written, once. Agents propose. They never run anything privileged.
2. **Approval is a TOTP code.** The owner replies to the proposal with the current code from an authenticator app. Only the executor reads the secret. A reaction or a reply without a valid code approves nothing.
3. **One pending proposal at a time.** It expires after 10 minutes, and a code is used once. The executor posts the proposal itself and keeps its text, so the command that runs is the text the owner read.

**Why TOTP and not an emoji.** The approval must be unforgeable from the agent side. vps-setup administers the homeserver, and a homeserver admin can forge a reaction from `@scott`. A TOTP code needs a secret no agent can read.

Carrier: [WO-root-executor](../../work-orders/WO-root-executor.md).
