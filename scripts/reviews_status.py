#!/usr/bin/env python3
"""pi-config's ask-list over docs/reviews/, through agent-chat's registry core.

The views and flags are the core's (agent-chat:registry/ask_list.py). Reads the working tree,
or a git ref with --ref.
"""
import os
import sys

from agent_chat import ask_list, git_read

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if __name__ == "__main__":
    sys.exit(ask_list.main(sys.argv[1:], git_read.GitReader(ROOT)))
