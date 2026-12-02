#!/usr/bin/env python3
"""chat_turns — token cost and outcome of each chat-injected pi turn.

Reads the pi session logs (`~/.pi/agent/sessions/**/*.jsonl`) through
`session_log.iter_entries`. Read-only.

A turn runs from a user message to the next user message in the same session
file, and its tokens sum every assistant message in it. The chat extension
appends a `chat-injection` custom entry just before each `pi.sendUserMessage`,
so the user message after it starts a chat turn of that entry's kind (`direct`,
`thread` or `room`). A user message with no entry before it is kind `none`.

Outcome: `posted` if the turn calls `chat_send`; `no_action` if it calls no tool,
or only READ_TOOLS; `acted` otherwise. Tokens are uncached input, cache read and
output. `cacheWrite` is not summed.

An assistant message with `stopReason` `error` counts under the HTTP status that
leads its `errorMessage` (`429: …`, `502 Bad Gateway`). `other` means an error
message with no leading HTTP status (`terminated`, `Connection error.`).

`--since` and `--until` (UTC days, inclusive) bound each turn's start day: the
injection entry's timestamp, or the user message's for kind `none`. A reply after
midnight stays with its turn. Omitted, the window is open.

`--json` prints `{schema, turns, by_kind, errors, owner_messages}`. Without it,
a table per kind. Assistant messages before a file's first user message (four real
files open so) form a kind `none` turn starting at the first of them. A usage
object without a key, an injection entry with no user message after it, an
injection whose events mix kinds, an unknown kind, and an assistant message between
an injection and its user message stop the run (DataError), naming the file.

Fixtures under `testdata/chat_turns/`: `sessions/` (the selftest window is
2026-05-01 to 2026-05-02), `bad-usage/` (one usage object without `cacheRead`),
and `golden.json` (`build` over `sessions/` in that window).
"""
import argparse
import datetime
import json
import os
import re
import sys
from collections import Counter

import session_log

SCHEMA = 1
CHAT_INJECTION = "chat-injection"
OWNER = "owner"
CHAT_KINDS = ("direct", "thread", "room")
KINDS = CHAT_KINDS + ("none",)
OUTCOMES = ("posted", "no_action", "acted")
READ_TOOLS = frozenset({"read", "grep", "find", "ls", "chat_read", "chat_who"})
POST_TOOL = "chat_send"
TOKEN_KEYS = ("input", "cacheRead", "output")
STATUS_RE = re.compile(r"^(\d{3})\b")
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T")
HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, "testdata", "chat_turns")
SELFTEST_WINDOW = ("2026-05-01", "2026-05-02")


class DataError(Exception):
    """Input this reader cannot account for. The run stops and names it."""


def _injection(ent):
    """(kind, owner_sent, start) of a chat-injection entry."""
    data = ent.entry.get("data")
    events = data.get("events") if isinstance(data, dict) else None
    if not isinstance(events, list) or not events:
        raise DataError(f"{ent.path}: chat-injection entry has no events")
    kinds = set()
    owner = False
    for ev in events:
        if not isinstance(ev, dict) or not isinstance(ev.get("kind"), str) or not isinstance(ev.get("from"), str):
            raise DataError(f"{ent.path}: chat-injection event has no string from or kind")
        kinds.add(ev["kind"])
        owner = owner or ev["from"] == OWNER
    if len(kinds) != 1:
        raise DataError(f"{ent.path}: chat-injection events mix kinds {sorted(kinds)}")
    if not kinds <= set(CHAT_KINDS):
        raise DataError(f"{ent.path}: chat-injection kind {sorted(kinds)[0]!r} is not one of {CHAT_KINDS}")
    return kinds.pop(), owner, _timestamp(ent, ent.entry, "chat-injection entry")


def _timestamp(ent, entry, what):
    ts = entry.get("timestamp")
    if not isinstance(ts, str) or not DAY_RE.match(ts):
        raise DataError(f"{ent.path}: {what} has no ISO timestamp")
    return ts


def _user_text(ent, msg):
    content = msg.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = []
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                if not isinstance(block.get("text"), str):
                    raise DataError(f"{ent.path}: user text block has no string text")
                texts.append(block["text"])
        return "\n".join(texts)
    raise DataError(f"{ent.path}: user message content is neither a string nor a list")


def _new_turn(session, kind, start, owner, text):
    return {"session": session, "kind": kind, "start": start, "owner": owner, "text": text,
            "requests": 0, "input": 0, "cache_read": 0, "output": 0,
            "calls": [], "error_statuses": [], "after_error": 0}


def _finish(turn):
    names = turn.pop("calls")
    if POST_TOOL in names:
        turn["outcome"] = "posted"
    elif all(n in READ_TOOLS for n in names):
        turn["outcome"] = "no_action"
    else:
        turn["outcome"] = "acted"
    return turn


def read_turns(sessions_dir):
    """Every turn under `sessions_dir`, in file order, before the window filter."""
    turns = []
    cur = None
    pending = None        # (kind, owner, start) of a chat-injection entry, awaiting its user message
    prev_error = False    # the last assistant message stopped with an error
    cur_path = None
    counters = Counter()
    counters["entries_by_type"] = Counter()
    for ent in session_log.iter_entries(sessions_dir, counters):
        if ent.path != cur_path:
            if pending is not None:
                raise DataError(f"{cur_path}: chat-injection entry has no user message after it")
            if cur is not None:
                turns.append(cur)
                cur = None
            cur_path, prev_error = ent.path, False
        e = ent.entry
        if e.get("type") == "custom" and e.get("customType") == CHAT_INJECTION:
            if pending is not None:
                raise DataError(f"{ent.path}: two chat-injection entries with no user message between")
            pending = _injection(ent)
            continue
        msg = e.get("message")
        if e.get("type") != "message" or not isinstance(msg, dict):
            continue
        role = msg.get("role")
        if role == "user":
            if cur is not None:
                turns.append(cur)
            start = _timestamp(ent, e, "user message")
            if pending is None:
                cur = _new_turn(ent.sid, "none", start, False, _user_text(ent, msg))
            else:
                kind, owner, inj_start = pending
                cur = _new_turn(ent.sid, kind, inj_start, owner, _user_text(ent, msg))
                pending = None
            continue
        if role != "assistant":
            continue
        if pending is not None:
            raise DataError(f"{ent.path}: assistant message between a chat-injection entry and its user message")
        if cur is None:
            # Four real files open with assistant messages and no user message in the log.
            # Their turn has no prompt, so it is kind none and starts at its first reply.
            cur = _new_turn(ent.sid, "none", _timestamp(ent, e, "assistant message"), False, "")
        usage = msg.get("usage")
        if not isinstance(usage, dict):
            raise DataError(f"{ent.path}: assistant message has no usage object")
        for key in TOKEN_KEYS:
            if not isinstance(usage.get(key), int):
                raise DataError(f"{ent.path}: assistant usage has no integer {key!r}")
        cur["requests"] += 1
        cur["input"] += usage["input"]
        cur["cache_read"] += usage["cacheRead"]
        cur["output"] += usage["output"]
        if prev_error:
            cur["after_error"] += 1
        stop = msg.get("stopReason")
        prev_error = stop == "error"
        if prev_error:
            err = msg.get("errorMessage")
            if not isinstance(err, str):
                raise DataError(f"{ent.path}: assistant stopped with an error and no errorMessage")
            status = STATUS_RE.match(err)
            cur["error_statuses"].append(status.group(1) if status else "other")
        content = msg.get("content")
        if not isinstance(content, list):
            raise DataError(f"{ent.path}: assistant content is not a list")
        for block in content:
            if isinstance(block, dict) and block.get("type") == "toolCall":
                name = block.get("name")
                if not isinstance(name, str):
                    raise DataError(f"{ent.path}: toolCall has no string name")
                cur["calls"].append(name)
    if pending is not None:
        raise DataError(f"{cur_path}: chat-injection entry has no user message after it")
    if cur is not None:
        turns.append(cur)
    # A dropped line or file would leave a turn short of its tokens; the turns are not reported.
    if counters["bad_lines"]:
        raise DataError(f"{sessions_dir}: {counters['bad_lines']} unparseable session-log line(s)")
    if counters["files_unreadable"]:
        raise DataError(f"{sessions_dir}: {counters['files_unreadable']} unreadable session file(s)")
    return [_finish(t) for t in turns]


def build(sessions_dir, since=None, until=None):
    """The document `--json` prints, for the turns whose start day is in [since, until]."""
    by_kind = {k: {"turns": 0, "requests": 0, "input": 0, "cache_read": 0, "output": 0,
                   "posted": 0, "no_action": 0, "acted": 0, "posted_tokens": 0} for k in KINDS}
    by_status = {}
    after_error = {k: 0 for k in KINDS}
    owner_messages = []
    turns = []
    for t in read_turns(sessions_dir):
        if not session_log.in_window(session_log.entry_day(t["start"]), since, until):
            continue
        b = by_kind[t["kind"]]
        tokens = t["input"] + t["cache_read"] + t["output"]
        b["turns"] += 1
        b["requests"] += t["requests"]
        b["input"] += t["input"]
        b["cache_read"] += t["cache_read"]
        b["output"] += t["output"]
        b[t["outcome"]] += 1
        if t["outcome"] == "posted":
            b["posted_tokens"] += tokens
        for status in t["error_statuses"]:
            by_status.setdefault(status, {k: 0 for k in KINDS})[t["kind"]] += 1
        after_error[t["kind"]] += t["after_error"]
        if t["owner"]:
            owner_messages.append({"session": t["session"], "time": t["start"], "text": t["text"]})
        turns.append({k: t[k] for k in ("session", "kind", "start", "outcome", "requests",
                                        "input", "cache_read", "output",
                                        "error_statuses", "after_error")})
    for b in by_kind.values():
        tokens = b["input"] + b["cache_read"] + b["output"]
        b["tokens_per_turn"] = tokens / b["turns"] if b["turns"] else None
        posted_tokens = b.pop("posted_tokens")
        b["tokens_per_posted_turn"] = posted_tokens / b["posted"] if b["posted"] else None
    return {
        "schema": SCHEMA,
        "turns": turns,
        "by_kind": by_kind,
        "errors": {"by_status": dict(sorted(by_status.items())), "after_error": after_error},
        "owner_messages": owner_messages,
    }


def render(out):
    head = ("kind", "turns", "requests", "input", "cache_read", "output",
            "posted", "no_action", "acted", "tok/turn", "tok/posted")
    rows = [head]
    for k in KINDS:
        b = out["by_kind"][k]
        rows.append((k, b["turns"], b["requests"], b["input"], b["cache_read"], b["output"],
                     b["posted"], b["no_action"], b["acted"],
                     _num(b["tokens_per_turn"]), _num(b["tokens_per_posted_turn"])))
    widths = [max(len(str(r[i])) for r in rows) for i in range(len(head))]
    lines = ["  ".join(str(c).rjust(w) for c, w in zip(r, widths)) for r in rows]
    status = ", ".join(f"{s}={sum(v.values())}" for s, v in out["errors"]["by_status"].items()) or "none"
    lines.append(f"errors by status: {status}")
    lines.append(f"owner messages: {len(out['owner_messages'])}")
    return "\n".join(lines)


def _num(x):
    return "-" if x is None else f"{x:.1f}"


def _day(value, flag, ap):
    if value is None:
        return None
    try:
        return datetime.date.fromisoformat(value).isoformat()
    except ValueError:
        ap.error(f"{flag} wants YYYY-MM-DD, got {value!r}")


def selftest():
    """Run each row's check over the fixtures. Exit 0 when every check passes."""
    failures = []

    def case(name, fn):
        try:
            fn()
            print(f"PASS {name}")
        except AssertionError as exc:
            print(f"FAIL {name}: {exc}")
            failures.append(name)

    try:
        out = build(os.path.join(FIXTURES, "sessions"), *SELFTEST_WINDOW)
    except DataError as exc:
        print(f"FAIL fixtures read: {exc}")
        return 1

    A, B = "c0a00001-0000-0000-0000-000000000001", "c0a00002-0000-0000-0000-000000000002"
    C = "c0a00003-0000-0000-0000-000000000003"

    def one(kind, session=None, start=None):
        found = [t for t in out["turns"] if t["kind"] == kind
                 and (session is None or t["session"] == session)
                 and (start is None or t["start"] == start)]
        assert len(found) == 1, f"{len(found)} {kind} turns match, want 1"
        return found[0]

    def r6():
        t = one("direct", A)
        got = (t["requests"], t["input"], t["cache_read"], t["output"])
        assert got == (3, 180, 3300, 35), f"direct turn sums {got}, want (3, 180, 3300, 35)"
        n = one("none", A)
        got = (n["requests"], n["input"], n["cache_read"], n["output"])
        assert got == (2, 50, 1100, 6), f"human-prompt turn sums {got}, want (2, 50, 1100, 6)"

    def r7():
        assert one("direct", A)["outcome"] == "posted"
        assert one("none", A)["outcome"] == "no_action", "a read-only turn is not no_action"
        assert one("thread", A, "2026-05-01T11:00:00.000Z")["outcome"] == "no_action"
        assert one("room", A)["outcome"] == "acted", "a bash-only turn is not acted"
        assert one("room", B)["outcome"] == "posted"
        room = out["by_kind"]["room"]
        assert (room["posted"], room["acted"], room["no_action"]) == (1, 1, 0), room
        assert room["tokens_per_posted_turn"] == 683, room
        assert out["by_kind"]["direct"]["tokens_per_posted_turn"] == 3515, out["by_kind"]["direct"]
        assert out["by_kind"]["thread"]["tokens_per_posted_turn"] is None, out["by_kind"]["thread"]

    def r8():
        by = out["errors"]["by_status"]
        assert by.get("429", {}).get("thread") == 1, by
        assert by.get("502", {}).get("thread") == 1, f"'502 Bad Gateway' not under 502: {by}"
        assert by.get("other", {}).get("room") == 1, by
        assert "error" not in by, f"keyed on stopReason: {by}"
        # a8 follows a7's 429; a13 follows a11's "terminated" across the turn boundary; a14 follows a13.
        assert out["errors"]["after_error"]["thread"] == 3, out["errors"]

    def r9():
        sessions = {t["session"] for t in out["turns"]}
        assert C not in sessions, "a turn from 2026-04-30 is inside 2026-05-01..2026-05-02"
        assert one("room", B, "2026-05-02T23:50:00.000Z")["outcome"] == "posted", \
            "a turn started 2026-05-02 with a reply after midnight is missing"
        assert not [t for t in out["turns"] if t["start"].startswith("2026-05-03")], \
            "a turn started 2026-05-03 is inside an until of 2026-05-02"

    def r10():
        assert out["owner_messages"] == [{"session": A, "time": "2026-05-01T10:01:00.000Z",
                                          "text": "hi from owner"}], out["owner_messages"]

    def r12():
        try:
            build(os.path.join(FIXTURES, "corrupt"))
        except DataError as exc:
            assert "1 unparseable session-log line" in str(exc), str(exc)
            return
        raise AssertionError("a corrupt session line was read without error")

    def r11():
        with open(os.path.join(FIXTURES, "golden.json"), encoding="utf-8") as fh:
            golden = json.load(fh)
        assert json.loads(json.dumps(out, sort_keys=True)) == golden, "output differs from golden.json"
        try:
            build(os.path.join(FIXTURES, "bad-usage"))
        except DataError as exc:
            assert "cacheRead" in str(exc), str(exc)
            return
        raise AssertionError("a usage object without cacheRead was read without error")

    case("R6 a turn runs to the next user message and sums its assistant messages", r6)
    case("R7 posted, no_action and acted are split by calls; tokens divide by posted turns", r7)
    case("R8 a 429 counts under its status and kind, the next request as after_error", r8)
    case("R9 the window takes each turn's start day", r9)
    case("R10 owner_messages lists owner-sent injections only", r10)
    case("R11 golden JSON matches; a missing usage key is an error naming it", r11)
    case("R11b a corrupt session line stops the run, naming the count", r12)
    if failures:
        print(f"SELFTEST FAILED: {len(failures)} of 7 rows")
        return 1
    print("SELFTEST OK — all cases passed")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="chat_turns.py",
        description="Token cost and outcome of each chat-injected pi turn (read-only).")
    ap.add_argument("--since", metavar="YYYY-MM-DD", help="first UTC day of a turn's start (default: open)")
    ap.add_argument("--until", metavar="YYYY-MM-DD", help="last UTC day of a turn's start (default: open)")
    ap.add_argument("--json", action="store_true", help="print the JSON document")
    ap.add_argument("--selftest", action="store_true", help="run the fixture cases and exit")
    opts = ap.parse_args(argv)
    if opts.selftest:
        return selftest()
    since = _day(opts.since, "--since", ap)
    until = _day(opts.until, "--until", ap)
    if since and until and since > until:
        ap.error(f"--since {since} is after --until {until}")
    if not os.path.isdir(session_log.DEFAULT_SESSIONS):
        print(f"chat_turns: no session log root at {session_log.DEFAULT_SESSIONS}", file=sys.stderr)
        return 1
    try:
        out = build(session_log.DEFAULT_SESSIONS, since, until)
    except DataError as exc:
        print(f"chat_turns: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(out, sort_keys=True, indent=2) if opts.json else render(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
