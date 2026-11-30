---
title: "MCP servers are tracked in this repo; chrome-devtools is the first one"
type: decision
status: accepted
date: 2026-11-30
---

# MCP servers in pi

**Ruling (owner, 2026-11-30).** Scott: "pi has mcp support now - can you set it up?" The answer
approves adding a user-level `mcp.json` to this repo and linking it into `~/.pi/agent`, which is how
every other tracked config file reaches pi.

**What holds now.** `mcp.json` at the repo root is the user-level server list, linked to
`~/.pi/agent/mcp.json` by `bin/setup`'s `AGENT_LINKS`. One server:

| server | command | exposure |
|---|---|---|
| `chrome-devtools` | `npx -y chrome-devtools-mcp@1.14.0 --headless --isolated --no-usage-statistics` | `codemode` (pi's default) |

**chrome-devtools mirrors the Claude Code entry.** The same package and flags are registered
user-scope in `~/.claude.json`, chosen there before this record; pi gets the same capability rather
than a second browser-automation stack. `--headless` and `--isolated` keep it off the owner's real
Chrome profile and off the screen. `--no-usage-statistics` is the package's own telemetry switch.

**Rejected: `@latest`.** It re-resolves the registry on every spawn, and a session's 33-tool set
could change under it. The version is pinned; bumping it is a deliberate edit here.

**Rejected: `direct` exposure.** 33 tool declarations ride on every request in every session,
including each subagent's, to serve calls a session makes occasionally.

**Rejected: `deferred` exposure.** `tool_search` buys the same reach as `codemode` through a second
discovery surface, and the browsing calls want scripting anyway: navigate, click, read console in one
script instead of four round trips. `codemode` is what pi activates by default for an MCP server, so
the entry names no exposure at all.

**`timeout: 180`.** `lighthouse_audit`, `performance_start_trace` and `take_heapsnapshot` run past
the 60 s default.

**baba is not registered here.** `extensions/baba` already gives pi `semantic_search` through the
daemon client, and `external-tools/009` keeps one implementation of the daemon protocol. The MCP
server exists for Claude Code, which has no extension surface.

**Cost, measured 2026-11-30.** One idle `chrome-devtools-mcp` process is ~24 MB RSS, held by every
pi process that starts a session, subagents included; Chrome itself starts on the first tool call,
not at session start. `pi mcp list` also runs the server for the check, so the file's cost is paid by
every command that lists servers.

**Verified.** `PI_CODING_AGENT_DIR=<tmp> pi mcp list` against this file: `chrome-devtools: connected,
33 tools (codemode)`, ~1.2 s warm. A server that fails to connect is reported and skipped, so a dead
`npx` degrades to no browser tools rather than a broken session.

**Open, owner.** Which further servers belong in the file (GitHub, Sentry, Figma, a Playwright MCP)
is unruled. Nothing else is added on speculation.
