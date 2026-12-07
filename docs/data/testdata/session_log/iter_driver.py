#!/usr/bin/env python3
"""Print session_log.iter_entries' entries and counters as JSON.

usage: iter_driver.py <sessions_dir>

Run by tests/session-log.test.ts. Read-only.
"""
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

import session_log  # noqa: E402


def main(argv):
    (sessions_dir,) = argv
    counters = Counter()
    counters["entries_by_type"] = Counter()
    entries = [
        [e.sid, os.path.basename(e.path),
         None if e.entry is None else str(e.entry.get("type")),
         None if e.entry is None else e.entry.get("id"),
         e.line]
        for e in session_log.iter_entries(sessions_dir, counters)
    ]
    out = {
        "entries": entries,
        "counters": {k: (dict(v) if isinstance(v, Counter) else v) for k, v in counters.items()},
    }
    json.dump(out, sys.stdout, sort_keys=True, indent=1)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main(sys.argv[1:])
