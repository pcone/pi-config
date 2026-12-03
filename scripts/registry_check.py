#!/usr/bin/env python3
"""Check each docs/reviews/*.md item table against the registry's row rules.

The check is agent-chat's `check` verb: it prints `<file>: <message>` per error and exits 1 when
there is any. The rules are the core's (agent-chat:docs/design/registry.md § Invariants).
"""
import os

from agent_chat import client

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if __name__ == "__main__":
    client.exec_verb("check", "--root", ROOT)
