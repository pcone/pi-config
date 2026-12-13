# WO-subagent-runner-in-tfd: rewrite the headless subagent runner in tfd

Status: **blocked** on tfd, 2026-12-14. Integrator: vps-setup.

## Aim

Owner 2026-12-14, `$WGNj0FKC72C_cZY0rpYwKTbRf-FOIozxDnlNShEO8ks`: "We should aim to rewrite the headless subagent runner in tfd once we've built the requisite http support (or just use ffi for it)".

The runner is the process each subagent runs in: pi in RPC mode, started by `extensions/subagent-async/rpc.ts`. A tfd runner replaces it for headless subagents and keeps the parent's side (dispatch, wait, completion records) unchanged.

## Blocked on

Either of these unblocks it:
- **tfd's HTTP client** (tfd `docs/design/syscalls.md` § HTTP): one API over `BootstrapNet`. Its shape is not designed yet.
- **FFI**, via C header import (tfd `docs/design/c-header-import.md`, a draft), to call libcurl.

The runner also needs streaming responses (server-sent events), JSON, child-process control for tools, and a Unix socket to chatd. Each is a tfd consumer requirement. tfd's backlog lists this order as a consumer, so those designs are shaped with it in mind.

## When unblocked

Write the mechanism and acceptance then, against the runner's behaviour at that tip: the RPC protocol, tool set, turn cap, progress timeout, and completion record. The existing subagent-async rows are the characterization tests the rewrite must pass unchanged.
