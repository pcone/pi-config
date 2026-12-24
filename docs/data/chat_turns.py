#!/usr/bin/env python3
"""chat_turns — token cost and outcome of each chat-injected pi turn.

Reads the pi session logs (`~/.pi/agent/sessions/**/*.jsonl`) through
`session_log.iter_entries`. Read-only.

A turn runs from a user message to the next user message in the same session
file, and its tokens sum every assistant message in it. The chat extension
appends a `chat-injection` custom entry after each `pi.sendUserMessage`, and pi
persists the injected user message later, so entries and their user messages
can interleave. A user message starts the turn of the pending entry whose event
ids each appear as the event id of a label in its text; a `thread $root`
reference in a label is not an event id. That turn has the entry's kind
(`direct`, `thread` or `room`). A user message that claims no entry is kind
`none`. Assistant messages before the claiming message belong to the turn
already running.

A turn's `from` and `room` are the sorted senders and rooms of its entry's events.
`by_room` and `by_sender` count a turn once under each of its senders and rooms, so
their turn counts can sum to more than `by_kind`. A turn of kind `none` has no entry;
its `from` and `room` are `["none"]`, and `by_room` and `by_sender` key it under `"none"`.
A room or sender named `none` stops the run (DataError), since it would share that key.

Outcome: `posted` if the turn calls `chat_send`; `no_action` if it calls no tool,
or only READ_TOOLS; `acted` otherwise. Tokens are uncached input, cache read and
output. `cacheWrite` is not summed.

An assistant message with `stopReason` `error` counts under the HTTP status that
leads its `errorMessage` (`429: …`, `502 Bad Gateway`). `other` means an error
message with no leading HTTP status (`terminated`, `Connection error.`).

`--since` and `--until` (UTC days, inclusive) bound each turn's start day: the
injection entry's timestamp, or the user message's for kind `none`. A reply after
midnight stays with its turn. Omitted, the window is open.

`--json` prints `{schema, turns, by_kind, by_room, by_sender, errors, owner_messages,
incomplete_turns, lost_outside_turns}`. Without it,
a table per kind. Assistant messages before a file's first user message (four real
files open so) form a kind `none` turn starting at the first of them. A usage
object without a key, an injection whose events mix kinds, an unknown kind, and a user
message holding the own event ids of two pending entries or part of one stop the run (DataError),
naming the file. An entry no user message claims by the end of its file is not an error:
`--json` counts it under `errors.unclaimed` by kind, for the entries whose start day is in
the window. Two causes: the session never received the injection (the process exited
before its `message_start`), or an invite, whose label has no event id before agent-chat's
label fix.

A bad session-log line (unparseable, or not a JSON object) damages only the turn it falls in.
A bad line adds 1 to the `lost_lines` of the turn open in its file and of the next turn to start
there: it cannot be placed within or between turns, and between turns it may be the next turn's
chat injection, whose loss would count that turn as kind none. `build` leaves
a turn in the window with `lost_lines` above 0 out of `turns`, every total and `owner_messages`,
and lists it under `incomplete_turns` as `{session, start, lost_lines}`. A bad line with no
open turn and no later turn in its file counts in `lost_outside_turns`, a corpus-wide count.

Fixtures under `testdata/chat_turns/`: `sessions/` (the selftest window is
2026-05-01 to 2026-05-02), `bad-usage/` (one usage object without `cacheRead`),
`corrupt/` (one unparseable line inside a turn), `lost/` (bad lines before a
file's first turn, inside a turn in the window, and inside a turn before it),
`lost-inner/` (two bad lines in one turn, and a non-object line in another),
`lost-between/` (a lost injection between turns), `queued/` (two queued entries),
`interleaved/` (a human prompt between an entry and its user message),
`ambiguous/` (one user message holding two entries' ids), `unclaimed/` (one
entry no message claims), `multi/` (one entry with three events from two senders
and two rooms), `thread-ref/` (a reply's `thread $root` matches a pending root),
`labels/` (owner room, thread and broadcast labels, a peer direct label and a
body mention), `split/` (part of one entry's ids), and `golden.json` (`build`
over `sessions/` in that window).
"""
import argparse
import contextlib
import datetime
import io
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
NONE_KEY = "none"
OUTCOMES = ("posted", "no_action", "acted")
READ_TOOLS = frozenset({"read", "grep", "find", "ls", "chat_read", "chat_who"})
POST_TOOL = "chat_send"
TOKEN_KEYS = ("input", "cacheRead", "output")
STATUS_RE = re.compile(r"^(\d{3})\b")
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T")
# One mailLabel label at the start of a line: sender, its own event id, then optional thread and
# broadcast fields. A `thread $root` field names the root, not the delivered event.
LABEL_OWN_ID_RE = re.compile(
    r"^\[(?:owner|peer:[^ ,]+)(?: in [^\]\n]*)?, ([^,\]\s]+)"
    r"(?:, thread [^,\]\s]+)?"
    r"(?:, broadcast, \d+ (?:reply|replies) from \d+ (?:session|sessions))?\]",
    re.M,
)
HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, "testdata", "chat_turns")
SELFTEST_WINDOW = ("2026-05-01", "2026-05-02")


class DataError(Exception):
    """Input this reader cannot account for. The run stops and names it."""


def _injection(ent):
    """A pending entry: its kind, whether the owner sent it, its start, and its event ids."""
    data = ent.entry.get("data")
    events = data.get("events") if isinstance(data, dict) else None
    if not isinstance(events, list) or not events:
        raise DataError(f"{ent.path}: chat-injection entry has no events")
    kinds = set()
    owner = False
    ids = []
    senders = set()
    rooms = set()
    for ev in events:
        if not isinstance(ev, dict) or not all(isinstance(ev.get(k), str) for k in ("id", "from", "room", "kind")):
            raise DataError(f"{ent.path}: chat-injection event has no string id, from, room or kind")
        if NONE_KEY in (ev["from"], ev["room"]):
            raise DataError(f"{ent.path}: chat-injection event names {NONE_KEY!r} as its sender or room, "
                            f"the key of turns with no entry")
        kinds.add(ev["kind"])
        owner = owner or ev["from"] == OWNER
        ids.append(ev["id"])
        senders.add(ev["from"])
        rooms.add(ev["room"])
    if len(kinds) != 1:
        raise DataError(f"{ent.path}: chat-injection events mix kinds {sorted(kinds)}")
    if not kinds <= set(CHAT_KINDS):
        raise DataError(f"{ent.path}: chat-injection kind {sorted(kinds)[0]!r} is not one of {CHAT_KINDS}")
    return {"kind": kinds.pop(), "owner": owner,
            "start": _timestamp(ent, ent.entry, "chat-injection entry"), "ids": ids,
            "from": sorted(senders), "room": sorted(rooms)}


def _label_ids(text):
    """The own event ids of the `mailLabel` labels in a user message; `thread $root` references are not included."""
    return {m.group(1) for m in LABEL_OWN_ID_RE.finditer(text)}


def _claim(path, pending, text):
    """The pending entry whose own event ids all appear in a user message's labels, removed; else None.

    The ids come from the `[… , $id …]` labels that `mailLabel` puts in the injected text. A
    `thread $root` reference names the root, not the delivered event. An own id of one entry in a
    message that does not hold all of that entry's ids, or own ids of two entries in one message,
    is a DataError: the match cannot say which turn the message starts.
    """
    ids = _label_ids(text)
    hits = [p for p in pending if any(i in ids for i in p["ids"])]
    if len(hits) > 1:
        found = [i for p in hits for i in p["ids"]]
        raise DataError(f"{path}: one user message holds event ids of two chat-injection entries: {found}")
    if not hits:
        return None
    entry = hits[0]
    missing = [i for i in entry["ids"] if i not in ids]
    if missing:
        raise DataError(f"{path}: a chat-injection entry's event ids are split across user messages; "
                        f"missing from this one: {missing}")
    pending.remove(entry)
    return entry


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


def _new_turn(session, start, text, claimed):
    """A turn for the entry `claimed` starts, or a kind-none turn when `claimed` is None."""
    return {"session": session, "kind": claimed["kind"] if claimed else "none",
            "start": start, "owner": claimed["owner"] if claimed else False, "text": text,
            "from": claimed["from"] if claimed else [NONE_KEY],
            "room": claimed["room"] if claimed else [NONE_KEY],
            "requests": 0, "input": 0, "cache_read": 0, "output": 0,
            "calls": [], "error_statuses": [], "after_error": 0, "lost_lines": 0}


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
    """Every turn under `sessions_dir`, in file order, before the window filter; the entries no
    user message claimed; and the bad lines before any file's first turn."""
    turns = []
    cur = None
    pending = []          # chat-injection entries of the current file, not yet claimed by a user message
    unclaimed = []        # entries that ended their file unclaimed
    prev_error = False    # the last assistant message stopped with an error
    cur_path = None
    lost_outside = 0      # bad lines with no turn open and no later turn in their file
    carry = 0             # bad lines since the last turn start, owed to the next turn in the file
    orphan = 0            # of those, the ones no open turn took
    counters = Counter()
    counters["entries_by_type"] = Counter()
    for ent in session_log.iter_entries(sessions_dir, counters):
        if ent.path != cur_path:
            lost_outside += orphan
            carry = orphan = 0
            unclaimed.extend(pending)
            pending.clear()
            if cur is not None:
                turns.append(cur)
                cur = None
            cur_path, prev_error = ent.path, False
        if ent.entry is None:
            # A bad line cannot be placed within or between turns, so it marks both the open turn
            # and the next turn in its file: it may be the next turn's injection or user message.
            if cur is None:
                orphan += 1
            else:
                cur["lost_lines"] += 1
            carry += 1
            continue
        e = ent.entry
        if e.get("type") == "custom" and e.get("customType") == CHAT_INJECTION:
            pending.append(_injection(ent))
            continue
        msg = e.get("message")
        if e.get("type") != "message" or not isinstance(msg, dict):
            continue
        role = msg.get("role")
        if role == "user":
            if cur is not None:
                turns.append(cur)
            start = _timestamp(ent, e, "user message")
            text = _user_text(ent, msg)
            claimed = _claim(ent.path, pending, text)
            cur = _new_turn(ent.sid, start if claimed is None else claimed["start"], text, claimed)
            cur["lost_lines"] += carry
            carry = orphan = 0
            continue
        if role != "assistant":
            continue
        if cur is None:
            # Four real files open with assistant messages and no user message in the log.
            # Their turn has no prompt, so it is kind none and starts at its first reply.
            cur = _new_turn(ent.sid, _timestamp(ent, e, "assistant message"), "", None)
            cur["lost_lines"] += carry
            carry = orphan = 0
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
    unclaimed.extend(pending)
    if cur is not None:
        turns.append(cur)
    # An unreadable file would leave its turns short of their tokens, so the run stops.
    if counters["files_unreadable"]:
        raise DataError(f"{sessions_dir}: {counters['files_unreadable']} unreadable session file(s)")
    lost_outside += orphan
    return [_finish(t) for t in turns], unclaimed, lost_outside


def _bucket():
    return {"turns": 0, "requests": 0, "input": 0, "cache_read": 0, "output": 0,
            "posted": 0, "no_action": 0, "acted": 0, "posted_tokens": 0}


def _add(b, t):
    tokens = t["input"] + t["cache_read"] + t["output"]
    b["turns"] += 1
    b["requests"] += t["requests"]
    b["input"] += t["input"]
    b["cache_read"] += t["cache_read"]
    b["output"] += t["output"]
    b[t["outcome"]] += 1
    if t["outcome"] == "posted":
        b["posted_tokens"] += tokens


def _close(b):
    tokens = b["input"] + b["cache_read"] + b["output"]
    b["tokens_per_turn"] = tokens / b["turns"] if b["turns"] else None
    posted_tokens = b.pop("posted_tokens")
    b["tokens_per_posted_turn"] = posted_tokens / b["posted"] if b["posted"] else None
    return b


def build(sessions_dir, since=None, until=None):
    """The document `--json` prints, for the turns whose start day is in [since, until]."""
    by_kind = {k: _bucket() for k in KINDS}
    by_room = {}
    by_sender = {}
    by_status = {}
    after_error = {k: 0 for k in KINDS}
    owner_messages = []
    unclaimed = {k: 0 for k in CHAT_KINDS}
    turns = []
    incomplete = []
    found, left, lost_outside = read_turns(sessions_dir)
    for t in found:
        if not session_log.in_window(session_log.entry_day(t["start"]), since, until):
            continue
        if t["lost_lines"]:
            incomplete.append({"session": t["session"], "start": t["start"], "lost_lines": t["lost_lines"]})
            continue
        _add(by_kind[t["kind"]], t)
        for room in t["room"]:
            _add(by_room.setdefault(room, _bucket()), t)
        for sender in t["from"]:
            _add(by_sender.setdefault(sender, _bucket()), t)
        for status in t["error_statuses"]:
            by_status.setdefault(status, {k: 0 for k in KINDS})[t["kind"]] += 1
        after_error[t["kind"]] += t["after_error"]
        if t["owner"]:
            owner_messages.append({"session": t["session"], "time": t["start"], "text": t["text"]})
        turns.append({k: t[k] for k in ("session", "kind", "start", "outcome", "requests",
                                        "input", "cache_read", "output",
                                        "error_statuses", "after_error", "from", "room")})
    for entry in left:
        if session_log.in_window(session_log.entry_day(entry["start"]), since, until):
            unclaimed[entry["kind"]] += 1
    return {
        "schema": SCHEMA,
        "turns": turns,
        "by_kind": {k: _close(b) for k, b in by_kind.items()},
        "by_room": {k: _close(b) for k, b in sorted(by_room.items())},
        "by_sender": {k: _close(b) for k, b in sorted(by_sender.items())},
        "errors": {"by_status": dict(sorted(by_status.items())), "after_error": after_error, "unclaimed": unclaimed},
        "owner_messages": owner_messages,
        "incomplete_turns": incomplete,
        "lost_outside_turns": lost_outside,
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
    lines.append(f"unclaimed entries: {sum(out['errors']['unclaimed'].values())}")
    if out["incomplete_turns"]:
        lines.append(f"incomplete turns (lost lines, left out of the totals): {len(out['incomplete_turns'])}")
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
    rows = []

    def case(name, fn):
        rows.append(name)
        try:
            fn()
            print(f"PASS {name}")
        except (AssertionError, DataError) as exc:
            print(f"FAIL {name}: {exc}")
            failures.append(name)

    try:
        out = build(os.path.join(FIXTURES, "sessions"), *SELFTEST_WINDOW)
    except DataError as exc:
        print(f"FAIL fixtures read: {exc}")
        return 1

    A, B = "c0a00001-0000-0000-0000-000000000001", "c0a00002-0000-0000-0000-000000000002"
    C = "c0a00003-0000-0000-0000-000000000003"
    C1 = "c0c00001-0000-0000-0000-000000000001"
    N1 = "c0n00001-0000-0000-0000-000000000001"
    LOST_IN = "c0l00001-0000-0000-0000-000000000001"   # 2026-05-01, in the selftest window
    LOST_OLD = "c0l00002-0000-0000-0000-000000000002"  # 2026-04-30, before it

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
                                          "text": "[owner, ev-a1] hi from owner"}], out["owner_messages"]

    def r11b():
        doc = build(os.path.join(FIXTURES, "corrupt"))
        want = [{"session": C1, "start": "2026-05-01T10:01:00.000Z", "lost_lines": 1}]
        assert doc["incomplete_turns"] == want, doc["incomplete_turns"]
        assert doc["turns"] == [] and doc["lost_outside_turns"] == 0, doc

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

    def r_queued():
        turns, _, _ = read_turns(os.path.join(FIXTURES, "queued"))
        assert [t["kind"] for t in turns] == ["none", "direct", "thread"], \
            f"kinds {[t['kind'] for t in turns]}, want none, direct, thread"
        assert turns[0]["requests"] == 2, \
            f"the assistant messages between the entries are the running turn's: {turns[0]['requests']} requests"
        assert turns[1]["outcome"] == "posted" and turns[2]["outcome"] == "no_action", \
            [t["outcome"] for t in turns]

    def r_interleaved():
        turns, _, _ = read_turns(os.path.join(FIXTURES, "interleaved"))
        assert [t["kind"] for t in turns] == ["none", "direct"], f"kinds {[t['kind'] for t in turns]}"
        assert turns[0]["text"] == "fix the typo" and turns[0]["outcome"] == "no_action", turns[0]
        assert turns[1]["text"].startswith("[owner, ev-h1]") and turns[1]["outcome"] == "posted", turns[1]

    def r_ambiguous():
        try:
            build(os.path.join(FIXTURES, "ambiguous"))
        except DataError as exc:
            msg = str(exc)
            assert "2026-05-01T10-00-00-000Z_c0m00001" in msg, msg
            assert "ev-a1" in msg and "ev-a2" in msg, msg
            return
        raise AssertionError("a user message holding two entries' event ids was read without error")

    case("R6 a turn runs to the next user message and sums its assistant messages", r6)
    case("R7 posted, no_action and acted are split by calls; tokens divide by posted turns", r7)
    case("R8 a 429 counts under its status and kind, the next request as after_error", r8)
    case("R9 the window takes each turn's start day", r9)
    case("R10 owner_messages lists owner-sent injections only", r10)
    case("R11 golden JSON matches; a missing usage key is an error naming it", r11)
    case("R11b a corrupt session line makes its turn incomplete; the run does not stop", r11b)
    def r_unclaimed():
        saved = session_log.DEFAULT_SESSIONS
        session_log.DEFAULT_SESSIONS = os.path.join(FIXTURES, "unclaimed")
        try:
            with contextlib.redirect_stdout(io.StringIO()) as buf:
                code = main(["--json"])
        finally:
            session_log.DEFAULT_SESSIONS = saved
        assert code == 0, f"exit {code}, want 0"
        doc = json.loads(buf.getvalue())
        assert doc["errors"]["unclaimed"]["direct"] == 1, doc["errors"]["unclaimed"]

    case("R12 two queued entries claim their user messages by event id; the messages between stay in the running turn", r_queued)
    case("R13 a human prompt between an entry and its user message is kind none; the entry claims its own message", r_interleaved)
    case("R14 a user message holding event ids of two entries is a DataError naming the file and the ids", r_ambiguous)
    case("R15 an entry no user message claims is counted under unclaimed.direct; the run exits 0", r_unclaimed)

    def bucket(d, key):
        return {k: d[key][k] for k in ("turns", "requests", "input", "cache_read", "output",
                                       "posted", "no_action", "acted")}

    def r16():
        by_room = out["by_room"]
        assert sorted(by_room) == ["c-ops", "general", "none", "owner"], sorted(by_room)
        want = {
            "owner": (1, 3, 180, 3300, 35, 1, 0, 0),
            "none": (1, 2, 50, 1100, 6, 0, 1, 0),
            "c-ops": (2, 4, 20, 0, 2, 0, 2, 0),
            "general": (2, 4, 105, 630, 16, 1, 0, 1),
        }
        for room, cols in want.items():
            got = tuple(bucket(by_room, room).values())
            assert got == cols, f"by_room[{room!r}] {got}, want {cols}"
        assert by_room["general"]["tokens_per_posted_turn"] == 683, by_room["general"]

    def r17():
        by_sender = out["by_sender"]
        assert sorted(by_sender) == ["none", "owner", "scout"], sorted(by_sender)
        want = {
            "owner": (1, 3, 180, 3300, 35, 1, 0, 0),
            "none": (1, 2, 50, 1100, 6, 0, 1, 0),
            "scout": (4, 8, 125, 630, 18, 1, 2, 1),
        }
        for sender, cols in want.items():
            got = tuple(bucket(by_sender, sender).values())
            assert got == cols, f"by_sender[{sender!r}] {got}, want {cols}"

    def r18():
        multi = build(os.path.join(FIXTURES, "multi"))
        assert len(multi["turns"]) == 1, multi["turns"]
        t = multi["turns"][0]
        assert (t["from"], t["room"]) == (["lark", "scout"], ["c-ops", "general"]), (t["from"], t["room"])
        # Three events, two senders, two rooms: each key counts the turn once, not once per event.
        for name, keys in (("by_sender", ["lark", "scout"]), ("by_room", ["c-ops", "general"])):
            assert sorted(multi[name]) == keys, f"{name} keys {sorted(multi[name])}, want {keys}"
            for key in keys:
                assert multi[name][key]["turns"] == 1, f"{name}[{key!r}] {multi[name][key]}"
                assert multi[name][key]["posted"] == 1, f"{name}[{key!r}] {multi[name][key]}"
                assert multi[name][key]["tokens_per_posted_turn"] == 18, f"{name}[{key!r}] {multi[name][key]}"
        assert multi["by_kind"]["room"]["turns"] == 1, multi["by_kind"]["room"]

    case("R16 by_room sums each room's turns, requests, tokens and outcomes; a kind-none turn is keyed none", r16)
    case("R17 by_sender sums each sender's turns, requests, tokens and outcomes; a kind-none turn is keyed none", r17)
    case("R18 a turn with events from two senders and two rooms counts once under each; a repeated sender counts once", r18)

    def r19():
        # A bad line inside turn A marks A and the next turn B; turn C after them still counts.
        lost = build(os.path.join(FIXTURES, "lost"), *SELFTEST_WINDOW)
        want = [{"session": LOST_IN, "start": "2026-05-01T10:01:00.000Z", "lost_lines": 2},
                {"session": LOST_IN, "start": "2026-05-01T10:05:00.000Z", "lost_lines": 1}]
        assert lost["incomplete_turns"] == want, lost["incomplete_turns"]
        assert lost["by_kind"]["direct"]["turns"] == 0, "the incomplete direct turn is in by_kind"
        assert [t["start"] for t in lost["turns"]] == ["2026-05-01T10:09:00.000Z"], [t["start"] for t in lost["turns"]]
        t = lost["by_kind"]["thread"]
        got = (t["turns"], t["requests"], t["input"], t["cache_read"], t["output"], t["no_action"])
        assert got == (1, 1, 7, 40, 3, 1), f"thread turn sums {got}, want (1, 1, 7, 40, 3, 1)"
        # The incomplete turns are owner-sent, so they are left out of owner_messages and the owner keys too.
        owner = [m["time"] for m in lost["owner_messages"]]
        assert owner == ["2026-05-01T10:09:00.000Z"], f"owner_messages times {owner}, want only the complete turn"
        assert lost["by_sender"]["owner"]["turns"] == 1, lost["by_sender"]["owner"]
        assert lost["by_room"]["owner"]["turns"] == 1, lost["by_room"]["owner"]

    def r20():
        # A bad line before a file's first turn marks that turn (it may be its injection); only a bad line
        # with no open turn and no later turn in its file counts outside. The count is corpus-wide.
        assert build(os.path.join(FIXTURES, "lost"))["lost_outside_turns"] == 1
        lost = build(os.path.join(FIXTURES, "lost"), *SELFTEST_WINDOW)
        assert lost["lost_outside_turns"] == 1, lost["lost_outside_turns"]
        assert lost["incomplete_turns"][0]["lost_lines"] == 2, lost["incomplete_turns"]

    def r21():
        # A turn before the window with a lost line is not listed; the list is in file order.
        whole = build(os.path.join(FIXTURES, "lost"))
        assert [x["session"] for x in whole["incomplete_turns"]] == [LOST_OLD, LOST_IN, LOST_IN], whole["incomplete_turns"]
        windowed = build(os.path.join(FIXTURES, "lost"), *SELFTEST_WINDOW)
        assert [x["session"] for x in windowed["incomplete_turns"]] == [LOST_IN, LOST_IN], windowed["incomplete_turns"]

    case("R19 a bad line inside a turn makes that turn and the next incomplete; a later turn still counts", r19)
    case("R20 a bad line before a file's first turn marks it; one with no turn after it counts in lost_outside_turns", r20)
    case("R21 an incomplete turn outside the window is not listed; incomplete_turns is in file order", r21)

    def r22():
        # Two bad lines in one turn count twice there, and the next turn carries them too;
        # a non-object JSON line inside a turn is a bad line.
        doc = build(os.path.join(FIXTURES, "lost-inner"))
        want = [{"session": N1, "start": "2026-05-01T12:01:00.000Z", "lost_lines": 2},
                {"session": N1, "start": "2026-05-01T12:05:00.000Z", "lost_lines": 3}]
        assert doc["incomplete_turns"] == want, doc["incomplete_turns"]
        assert doc["turns"] == [] and doc["by_kind"]["direct"]["turns"] == 0, doc["by_kind"]["direct"]

    case("R22 two bad lines in one turn give lost_lines 2; a non-object JSON line inside a turn is a bad line", r22)

    def r23():
        # A lost injection between turns: the next turn is listed incomplete, never counted as kind none.
        doc = build(os.path.join(FIXTURES, "lost-between"))
        assert [x["start"] for x in doc["incomplete_turns"]] == ["2026-05-01T13:01:00.000Z", "2026-05-01T13:05:00.000Z"], doc["incomplete_turns"]
        assert doc["by_kind"]["none"]["turns"] == 0, doc["by_kind"]["none"]

    case("R23 a bad line between turns marks the next turn, so a lost injection never counts as kind none", r23)

    def r24():
        # A thread reply's label names its root after `thread`; that reference must not claim another
        # pending entry whose own event id is the root's id (the real Dec 20 broadcast pair).
        doc = build(os.path.join(FIXTURES, "thread-ref"))
        got = [(t["kind"], t["start"], t["from"], t["room"]) for t in doc["turns"]]
        want = [("room", "2026-05-01T14:01:00.000Z", ["scout"], ["c-ops"]),
                ("room", "2026-05-01T14:01:01.000Z", ["scout"], ["c-ops"])]
        assert got == want, f"turns {got}, want {want}"
        assert doc["errors"]["unclaimed"] == {"direct": 0, "thread": 0, "room": 0}, doc["errors"]["unclaimed"]

    case("R24 a thread label's root reference does not claim the pending root entry; each message claims its own", r24)

    def r25():
        # Owner room/thread/broadcast labels, a peer direct label, plural broadcast counts, and a
        # pending event id mentioned only in the body prose each claim only their own entry.
        doc = build(os.path.join(FIXTURES, "labels"))
        got = [(t["kind"], t["start"], t["from"], t["room"], t["outcome"]) for t in doc["turns"]]
        want = [
            ("thread", "2026-05-01T15:01:00.000Z", ["owner"], ["#peers"], "no_action"),
            ("room", "2026-05-01T15:01:01.000Z", ["owner"], ["#peers"], "no_action"),
            ("direct", "2026-05-01T15:01:02.000Z", ["scout"], ["direct"], "no_action"),
            ("room", "2026-05-01T15:01:03.000Z", ["scout"], ["#c-ops"], "posted"),
        ]
        assert got == want, f"turns {got}, want {want}"
        assert doc["errors"]["unclaimed"] == {"direct": 0, "thread": 0, "room": 0}, doc["errors"]["unclaimed"]

    case("R25 owner room/thread/broadcast and peer direct labels claim their own entries; a body mention does not", r25)

    def r26():
        # One entry with two event ids, claimed by a message holding only the first label.
        try:
            build(os.path.join(FIXTURES, "split"))
        except DataError as exc:
            msg = str(exc)
            assert "c0s00001" in msg, msg
            assert "ev-s2" in msg, msg
            return
        raise AssertionError("a user message holding part of one entry's event ids was read without error")

    case("R26 an entry's own ids split across user messages is a DataError naming the file and the missing id", r26)
    if failures:
        print(f"SELFTEST FAILED: {len(failures)} of {len(rows)} rows")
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
