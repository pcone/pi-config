---
title: "Settings file configuration"
type: decision-index
status: active
date: 2026-07-15
---

| # | Decision | Status |
|---|---|---|
| 001 | Split settings.json into tracked and local-only parts | deferred |
| 002 | Rule placement by scope — repo-independent process rules live in APPEND_SYSTEM.md | done |
| 003 | Claude Code subagents default to Haiku; Opus is escalation | done |
| 004 | Writing guidance draws on Gopen & Swan, Diátaxis and tested examples | done |
| 005 | One install script for a checkout, on macOS and Debian | done |
| 006 | The suite runs on the Debian box: five rows that were macOS-only | done |
| 007 | Fixes trend complexity down toward the from-scratch design (owner 2026-10-27) | done |
| 008 | When the remote moves during a pre-push run, re-check only what the new commits can affect (owner 2026-11-23) | done |
| 009 | The full suite runs only before a push to the remote mainline; other test runs are targeted and optional (owner 2026-11-29) | done |
| 011 | Disk guard: session-independent alarm, sccache cap, cargo-target sweep, Fable sweep deletes its checkouts | accepted |
| 013 | The suite's row timeout is set by the shared bun test preload, with a fail-hard env lever | accepted |
