"""The one import path from pi-config's scripts to agent-chat's registry core.

The core is agent-chat's TypeScript CLI, `registry/cli.ts`, reached through the link
`node_modules/agent-chat` (bin/setup makes it). `client` is the stub that finds `bun` and
spawns the CLI's verbs. Design: agent-chat:docs/design/registry.md § The command line.
"""
import os
import sys

# A literal, so bin/sibling-imports can follow the import to the core. Keep it one.
LINK = "node_modules/agent-chat/registry"

_registry = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), LINK)
if not os.path.isdir(_registry):
    sys.exit(f"agent_chat: {_registry} is missing or dangling; "
             "run bin/setup, which links it to ~/Developer/agent-chat")
sys.path.insert(0, _registry)

import client  # noqa: E402

