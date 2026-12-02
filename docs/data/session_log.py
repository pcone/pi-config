"""Reader for pi session logs (`~/.pi/agent/sessions/**/*.jsonl`).

`iter_entries` is the one walk and parse. seat_burn.py and chat_turns.py consume
it. Entries come out in file order, per file, with the parse and dedupe counted
in the caller's counters.
"""
import json
import os
from collections import namedtuple

DEFAULT_SESSIONS = os.path.join(os.path.expanduser("~"), ".pi", "agent", "sessions")

# One parsed entry: the file it came from, the session id, the entry dict.
Entry = namedtuple("Entry", "path sid entry")


def entry_day(timestamp):
    """UTC day, `YYYY-MM-DD`, of an entry timestamp; "" when the entry has none."""
    return (timestamp or "")[:10]


def in_window(day, since, until):
    """Whether `day` lies in [since, until]. A None bound is open."""
    return (since is None or day >= since) and (until is None or day <= until)


def session_id_from_filename(filename):
    """`<iso-timestamp>_<session-id>.jsonl` -> session id."""
    base = filename[: -len(".jsonl")]
    return base.split("_", 1)[1] if "_" in base else base


def iter_entries(sessions_dir, counters):
    """Yield an `Entry` for each parsed entry of each session file under `sessions_dir`.

    Tolerates the whole real corpus shape: `*.pre-*` backups (skipped), unknown
    entry types (yielded; the caller decides), and unparseable lines (counted,
    never fatal). A replayed assistant message id is yielded once, its first copy
    only; the rest count as `dup_ids_dropped`. `counters` is the caller's Counter,
    with an `entries_by_type` Counter.
    """
    for dirpath, dirnames, filenames in os.walk(sessions_dir):
        dirnames.sort()
        for name in sorted(filenames):
            if ".pre-" in name:
                counters["files_skipped_pre"] += 1
                continue
            if not name.endswith(".jsonl"):
                continue
            counters["files_scanned"] += 1
            sid = session_id_from_filename(name)
            path = os.path.join(dirpath, name)
            try:
                fh = open(path, encoding="utf-8", errors="replace")
            except OSError:
                counters["files_unreadable"] += 1
                continue
            seen_ids = set()
            with fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        entry = json.loads(line)
                    except ValueError:
                        counters["bad_lines"] += 1
                        continue
                    if not isinstance(entry, dict):
                        counters["bad_lines"] += 1
                        continue
                    etype = entry.get("type")
                    counters["entries_by_type"][str(etype)] += 1
                    msg = entry.get("message")
                    if etype == "message" and isinstance(msg, dict) and msg.get("role") == "assistant":
                        entry_id = entry.get("id")
                        if entry_id:
                            # Replay/branching duplicates one entry id 2-4x; the
                            # first copy wins and the rest are data-quality noise.
                            if entry_id in seen_ids:
                                counters["dup_ids_dropped"] += 1
                                continue
                            seen_ids.add(entry_id)
                    yield Entry(path, sid, entry)
