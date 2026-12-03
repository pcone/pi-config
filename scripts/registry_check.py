#!/usr/bin/env python3
"""Check each docs/reviews/*.md item table against the registry's row rules.

Prints `<file>: <message>` per error and exits 1 when there is any. The rules are the
core's (agent-chat:docs/design/registry.md § Invariants).
"""
import os
import sys

from agent_chat import blocks, git_read, registry_format

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def file_errors(reader, path):
    """`[message]` for one review file: parse errors (which include each priority cell, checked by
    `parse_items`), then each row's rules, then the ids, then each open row's block and options."""
    text = reader.text(path)
    rows, errors = registry_format.parse_items(text)
    found = list(errors)
    for row in rows:
        found.extend(message for _code, message in registry_format.row_errors(row))
    found.extend(message for _code, message in registry_format.duplicate_id_errors(rows))
    found.extend(message for _code, message in blocks.open_block_errors(text, rows))
    return found


def main(root):
    reader = git_read.GitReader(root)
    paths = reader.files()
    if not paths:
        # An absent or empty directory would pass every check, so it is an error.
        print(f"registry_check: no review files in {os.path.join(root, registry_format.REVIEWS_DIR)}",
              file=sys.stderr)
        return 1
    failed = False
    for path in paths:
        for message in file_errors(reader, path):
            print(f"{path}: {message}")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(ROOT))
