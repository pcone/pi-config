"""The one import path from pi-config's scripts to agent-chat's registry core.

Callers write `from agent_chat import ask_list`, so none can import the core before the
path is set. The core is agent-chat's `registry/`, reached through the link
`node_modules/agent-chat` (bin/setup makes it). Design: agent-chat:docs/design/registry.md.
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

import registry_format  # noqa: E402
import git_read  # noqa: E402
import ask_list  # noqa: E402
import blocks  # noqa: E402
