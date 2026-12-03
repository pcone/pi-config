#!/usr/bin/env python3
"""pi-config's ask-list over docs/reviews/, through agent-chat's registry core (`ask-list`).

The views and flags are the core's (agent-chat:docs/design/registry.md § The command line). Reads
the working tree, or a git ref with --ref.
"""
import os
import sys

from agent_chat import client

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if __name__ == "__main__":
    client.exec_verb("ask-list", "--root", ROOT, "--prog", "reviews_status", *sys.argv[1:])
