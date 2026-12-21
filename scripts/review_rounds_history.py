#!/usr/bin/env python3
"""Replay reviewer runs per work order from pi session files, and count them
under candidate round units (docs/investigations/review-rounds.md).

A run is one `subagent` (fresh) or `subagent_resume` launch of a review-code or
review-tests seat that the harness started, inside the launch-date window. Its
verdict is the last labelled verdict ("Verdict:", "Round-2 verdict:", or a
"Verdict" heading) in the reviewer's final message before its next launch; a
verdict token in prose does not count. Runs group by (repo, WO-YYYY-NNN), never
by the id alone.

Units:
  per-kind   a run's round is 1 + earlier verdict-bearing runs of its kind.
  tip        a run's round is the ordinal of the first distinct commit its task
             names; runs whose task names no commit are reported, not guessed.
  ledger     `ledger_reduce`, the reducer the proposed ledger uses: a run takes
             the open round at admission; a delivered rejection closes the
             round of the run that delivered it; the next admission after a
             close opens the following round.
For each unit the first run whose round would be 4 is the refusal point.

Replan boundaries come from the order records (`--records repo=PATH@REF`): a
dispatch whose `wo_blob` differs from the previous dispatch starts a segment.
An order without a record has unknown boundaries and is labelled so.

Usage:
  review_rounds_history.py [--sessions DIR] [--since YYYY-MM-DD] [--until YYYY-MM-DD]
                           [--records repo=PATH@REF ...] [--split]
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
from collections import Counter, defaultdict

SESSIONS = "/home/agent/.pi/agent/sessions"
CAP = 3
KINDS = {"review-code": "code", "review-code-deep": "code", "review-tests": "tests", "review-tests-deep": "tests"}
WO = re.compile(r"WO-\d{4}-\d{3}")
REPO = re.compile(r"(tfd|agent-chat|pi-config|pi-memory|infra)")
SID = re.compile(r"session: (subagent-[0-9a-f-]{36})")
TIP = re.compile(r"`([0-9a-f]{7,40})`")
TOKEN = r"(REJECT_AND_REWORK|APPROVED?_WITH_NOTES|APPROVED?)\b"
# A labelled verdict: "Verdict:", "Round-2 verdict:", "Verdict delivered:", with any markup.
VERDICT_LINE = re.compile(r"\bverdict(?:\s+delivered)?[\s*_]*:[\s*_`]*" + TOKEN, re.I)
VERDICT_HEAD = re.compile(r"^[\s#*_]*(?:final\s+|overall\s+|round[- ]\d+\s+)?verdict[\s*_:]*$\n+[\s*_`]*" + TOKEN, re.I | re.M)


def lines(path):
    with open(path, errors="replace") as fh:
        for raw in fh:
            try:
                yield json.loads(raw)
            except ValueError:
                continue


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


def final_verdict(text):
    """'reject' / 'approve' from the last verdict line of a final message, else None."""
    found = [(m.start(), m.group(1)) for m in VERDICT_LINE.finditer(text)]
    found += [(m.start(), m.group(1)) for m in VERDICT_HEAD.finditer(text)]
    if not found:
        return None
    token = max(found)[1].upper()
    return "reject" if token.startswith("REJECT") else "approve"


def session_repo(path):
    """The repo of a session file's header cwd. A rotated `.historyN` file has no
    header; its live file (the same name without the suffix) holds it."""
    for d in lines(re.sub(r"\.history\d+$", "", path)):
        if d.get("type") == "session":
            m = REPO.search(d.get("cwd", ""))
            return m.group(1) if m else "?"
    return "?"


def collect_runs(sessions, since, until):
    calls, results = {}, {}
    found = subprocess.run(["rg", "-l", "-F", '"toolName":"subagent', "--glob", "*.jsonl*", sessions],
                           capture_output=True, text=True, check=False).stdout.split()
    for path in found:
        repo, caller = session_repo(path), os.path.basename(path)
        for d in lines(path):
            if d.get("type") != "message":
                continue
            msg = d["message"]
            if msg.get("role") == "assistant" and isinstance(msg.get("content"), list):
                for p in msg["content"]:
                    if p.get("type") == "toolCall" and p.get("name") in ("subagent", "subagent_resume"):
                        calls[p["id"]] = (p["name"], p.get("arguments") or {}, d["timestamp"], repo, caller)
            elif msg.get("role") == "toolResult" and msg.get("toolName") in ("subagent", "subagent_resume"):
                results[msg.get("toolCallId")] = text_of(msg.get("content"))
    spawned = {}
    runs = []
    for cid, (name, args, t, repo, caller) in sorted(calls.items(), key=lambda kv: kv[1][2]):
        if not (since <= t[:10] <= until):
            continue
        res = results.get(cid, "")
        m = SID.search(res)
        if not m or not (res.startswith("Subagent started:") or res.startswith("Subagent resumed:")):
            continue  # refused or failed: no run
        sid = m.group(1)
        agent = args.get("agent") or res.split(":", 1)[1].split("(")[0].strip()
        if agent not in KINDS:
            continue
        task = args.get("task", "")
        w = WO.search(task)
        if name == "subagent":
            spawned[sid] = (repo, w.group(0) if w else None)
        order = spawned.get(sid) or (repo, w.group(0) if w else None)
        tip = TIP.search(task)
        runs.append({"sid": sid, "agent": agent, "kind": KINDS[agent], "fresh": name == "subagent",
                     "t": t, "task": task, "order": order, "tip": tip.group(1)[:7] if tip else None,
                     "direct_seat": "subagent-" not in caller})
    return runs


def attach_verdicts(runs, sessions=None):
    index = defaultdict(list)
    for path in glob.glob(f"{sessions or SESSIONS}/*/*.jsonl*"):
        m = re.search(r"_(subagent-[0-9a-f-]{36})\.jsonl", os.path.basename(path))
        if m:
            index[m.group(1)].append(path)
    by_sid = defaultdict(list)
    for r in runs:
        by_sid[r["sid"]].append(r)
    for sid, rs in by_sid.items():
        rs.sort(key=lambda r: r["t"])
        texts = []
        for f in index[sid]:
            for d in lines(f):
                if d.get("type") == "message" and d["message"].get("role") == "assistant":
                    x = text_of(d["message"].get("content"))
                    if x.strip():
                        texts.append((d["timestamp"], x))
        texts = sorted(set(texts))
        for i, r in enumerate(rs):
            hi = rs[i + 1]["t"] if i + 1 < len(rs) else "9999"
            window = [(t, x) for t, x in texts if r["t"] <= t < hi]
            r["end"] = window[-1][0] if window else r["t"]
            r["verdict"] = final_verdict(window[-1][1]) if window else None


def ledger_reduce(events, cap=CAP):
    """The proposed ledger's reducer. `events`: ('admit', run_id) and
    ('outcome', run_id, verdict) in delivery order. Returns
    (round per admitted run, the first refused run id or None)."""
    open_round, closed, tag, refused = 1, set(), {}, None
    for ev in events:
        if ev[0] == "admit":
            if open_round in closed:
                open_round += 1
            tag[ev[1]] = open_round
            if open_round > cap and refused is None:
                refused = ev[1]
        elif ev[0] == "outcome" and ev[2] == "reject":
            closed.add(tag[ev[1]])
    return tag, refused


def history_events(rs):
    ev = []
    for i, r in enumerate(rs):
        ev.append((r["t"], 1, ("admit", i)))
        if r.get("verdict") is not None:
            ev.append((r["end"], 0, ("outcome", i, r["verdict"])))  # a delivery at the same instant precedes a launch
    return [e for _, _, e in sorted(ev, key=lambda e: (e[0], e[1]))]


def units(rs):
    rs.sort(key=lambda r: r["t"])
    tag, refused_ledger = ledger_reduce(history_events(rs))
    kind_n, refused_kind = defaultdict(int), None
    tips, refused_tip, no_tip = [], None, 0
    for i, r in enumerate(rs):
        r["ledger_round"] = tag[i]
        r["kind_round"] = kind_n[r["kind"]] + 1
        if r["kind_round"] > CAP and refused_kind is None:
            refused_kind = i
        if r["verdict"] is not None:
            kind_n[r["kind"]] += 1
        tip = r.get("tip")
        if tip is None:
            no_tip += 1
        elif tip not in tips:
            tips.append(tip)
            if len(tips) > CAP and refused_tip is None:
                refused_tip = i
    return {
        "kind_rounds": max(kind_n.values()) if kind_n else 0,
        "tip_rounds": len(tips), "no_tip": no_tip,
        "reject_rounds": max(tag.values()) if tag else 0,
        "rejections": sum(r["verdict"] == "reject" for r in rs),
        "refused": {"kind": refused_kind, "tip": refused_tip, "ledger": refused_ledger},
    }


def histories(runs, boundaries=None):
    """(repo, id) -> runs, split at replan boundaries when given: key 'repo:id#n', '#?' when unknown."""
    out = defaultdict(list)
    for r in runs:
        repo, wo = r["order"]
        if not wo:
            continue
        key = f"{repo}:{wo}"
        if boundaries is not None:
            cuts = boundaries.get(key)
            key += "#?" if cuts is None else f"#{sum(c <= r['t'] for c in cuts)}"
        out[key].append(r)
    return out


def analyse(runs, boundaries=None):
    rows = []
    for key, rs in histories(runs, boundaries).items():
        u = units(rs)
        if max(u["kind_rounds"], u["tip_rounds"], u["reject_rounds"]) <= CAP:
            continue
        rows.append({"order": key, "runs": len(rs), "resumes": sum(not r["fresh"] for r in rs),
                     "no_verdict": sum(r["verdict"] is None for r in rs), **u,
                     "first": rs[0]["t"][:10], "last": rs[-1]["t"][:10],
                     "seq": " ".join(f"{r['ledger_round']}{r['kind'][0]}"
                                     f"{'R' if r['verdict'] == 'reject' else 'A' if r['verdict'] else '-'}" for r in rs)})
    return rows


def record_boundaries(specs):
    """--records repo=PATH@REF -> {'repo:WO-…': [dispatch times where the blob changed]} for every record."""
    out = {}
    for spec in specs:
        repo, rest = spec.split("=", 1)
        path, ref = rest.rsplit("@", 1)
        names = subprocess.run(["git", "-C", path, "ls-tree", "--name-only", ref, "work-orders/records/"],
                               capture_output=True, text=True, check=True).stdout.split()
        for name in names:
            m = WO.search(name)
            if not m:
                continue
            text = subprocess.run(["git", "-C", path, "show", f"{ref}:{name}"],
                                  capture_output=True, text=True, check=True).stdout
            dispatches = re.findall(r"^## dispatch — (\S+)\nwo_blob: ([0-9a-f]+)", text, re.M)
            cuts, prev = [], None
            for t, blob in dispatches:
                if prev is not None and blob != prev:
                    cuts.append(t.replace("Z", ""))
                prev = blob
            out[f"{repo}:{m.group(0)}"] = cuts
    return out


def compare(rows):
    """Where per-kind and tip stop against the ledger reducer, in runs."""
    agg = {u: Counter() for u in ("kind", "tip")}
    for row in rows:
        n = row["runs"]
        led = row["refused"]["ledger"]
        led = n if led is None else led
        for u in agg:
            x = row["refused"][u]
            x = n if x is None else x
            agg[u]["same" if x == led else "earlier" if x < led else "later"] += 1
    return agg


def no_reject_loops(runs, boundaries=None):
    """Same-kind runs within one ledger round: re-runs no rejection paid for."""
    lengths, by_verdict = Counter(), Counter()
    for rs in histories(runs, boundaries).values():
        units(rs)
        groups = defaultdict(list)
        for r in rs:
            groups[(r["ledger_round"], r["kind"])].append(r)
        for g in groups.values():
            if len(g) > 1:
                lengths[len(g)] += 1
                for prev in g[:-1]:
                    by_verdict[prev["verdict"] or "no verdict"] += 1
    return lengths, by_verdict


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sessions", default=SESSIONS)
    ap.add_argument("--since", default="2026-11-08")
    ap.add_argument("--until", default="2026-12-21")
    ap.add_argument("--records", action="append", default=[])
    ap.add_argument("--split", action="store_true", help="split histories at record blob changes")
    a = ap.parse_args()
    runs = collect_runs(a.sessions, a.since, a.until)
    attach_verdicts(runs, a.sessions)
    bounds = record_boundaries(a.records) if a.records else None
    rows = analyse(runs, bounds if a.split else None)
    cols = ["order", "first", "last", "runs", "resumes", "no_verdict", "rejections", "kind_rounds", "tip_rounds",
            "no_tip", "reject_rounds", "seq"]
    print("\t".join(cols))
    for row in sorted(rows, key=lambda r: r["first"]):
        print("\t".join(str(row[c]) for c in cols))
    keyed = histories(runs)
    err = sys.stderr
    print(f"# window {a.since}..{a.until}: runs={len(runs)} orders={len(keyed)} "
          f"no_order={sum(1 for r in runs if not r['order'][1])} "
          f"no_verdict={sum(r['verdict'] is None for r in runs)} direct_seat={sum(r['direct_seat'] for r in runs)} "
          f"no_tip={sum(r['tip'] is None for r in runs)}", file=err)
    if bounds is not None:
        have = [k for k in keyed if k in bounds]
        print(f"# records: {len(have)} of {len(keyed)} orders have one; "
              f"{sum(1 for k in have if bounds[k])} show a blob change", file=err)
    print(f"# over cap: {len(rows)}; stop vs ledger reducer: {dict((u, dict(c)) for u, c in compare(rows).items())}",
          file=err)
    lengths, by_verdict = no_reject_loops(runs, bounds if a.split else None)
    print(f"# same-kind re-runs in one ledger round: groups by length {dict(sorted(lengths.items()))}; "
          f"verdict of the run re-run {dict(by_verdict)}", file=err)


if __name__ == "__main__":
    main()
