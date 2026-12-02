#!/usr/bin/env python3
"""Print seat_burn.scan_sessions' records and counters as JSON.

usage: scan_driver.py <sessions_dir> <since> <until>

Run by tests/session-log.test.ts over seat_burn's fixture cases. It only
reads: the output is the pin for the session-log reader.
"""
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

import seat_burn  # noqa: E402


def main(argv):
    sessions_dir, since, until = argv
    q = Counter()
    q["entries_by_type"] = Counter()
    recs, spellings, routes = seat_burn.scan_sessions(sessions_dir, since, until, q)
    counters = {k: (dict(v) if isinstance(v, Counter) else v) for k, v in q.items()}
    out = {
        "recs": [r._asdict() for r in recs],
        "counters": counters,
        "spellings": {k: sorted(v) for k, v in spellings.items()},
        "routes": {k: sorted(v) for k, v in routes.items()},
    }
    json.dump(out, sys.stdout, sort_keys=True, indent=1)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main(sys.argv[1:])
