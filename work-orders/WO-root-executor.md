# WO-root-executor — run owner-approved root commands, one TOTP code per command

Status: **draft**, 2026-12-13. Integrator: vps-setup. The owner does the one-time install.

## Ruling

[external-tools/019](../decisions/external-tools/019-root-executor-totp.md) (owner 2026-12-13).

## Mechanism

1. **The executor** is one short program with no model and no dependencies beyond the standard library. It is root-owned and not writable by `agent`. It runs from a system unit as root. Its code lives in this repo, and the owner installs it by copying.
2. **Proposals in.** A unix socket at `/run/root-executor.sock`, owned by root, group `agent`, mode 0660, accepts one JSON line: `{command, reason, requester}`.
   - The executor refuses a proposal while another is pending.
   - It refuses a command with non-printing, bidi or non-ASCII characters, or with more than one line.
   - It replies with an id, or with the refusal.
3. **The owner sees it.** The executor posts the proposal to a DM room that holds only `@scott` and its own Matrix account: the requester, the reason, the full command in a code block (never truncated), the id and the expiry. It uses its own access token, root-readable only, not chatd's.
4. **Approval.** The executor polls the room for the owner's reply. It runs the command when the reply is from `@scott`, relates to the proposal, comes before expiry, and its text is a TOTP code (RFC 6238, SHA-1, 30 s, ±1 step) valid for the root-only secret and not used before.
   - Any other reply posts "not approved" with the reason, and the proposal stays pending until it expires.
5. **Run.** `bash -c <the stored text>` as root, with a timeout. Then it posts the exit code and the output, truncated to a page, with the full output in the log.
6. **Log.** A root-owned append-only file holds each proposal, the approval event id, the exit code and the output.
7. **Client.** `bin/root-request "<command>" --reason "<why>"` sends the proposal and waits for the result. It is the one way agents use it.

## Owner's one-time setup

1. Create the Matrix account and the DM room.
2. Create the TOTP secret, add it to the authenticator, and write it to the root-only file.
3. Install the unit.

The order's README section lists the commands. vps-setup prints none of the secrets.

## Acceptance

- A proposal approved with a valid code runs once, and the result is posted.
- A wrong code, an expired code, a code used twice, a reply from another account, and a reply after expiry each run nothing and post why.
- A second proposal while one is pending is refused.
- A command with a bidi or zero-width character is refused.
- The executor's code imports no network library beyond the standard library's HTTP client.
- Tests drive it against a fake homeserver and a temporary socket, with a test secret. They never touch the real room, unit or secret.

## Prohibitions

- No model, no agent-side code, nothing writable by `agent` in the executor's path.
- No approval path without a TOTP code.
- No batch or queued approvals.
