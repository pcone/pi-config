#!/usr/bin/env python3
"""Reconstruct review histories per work order from pi session files, and count
them under two round units (docs/investigations/review-rounds.md).

A run is one `subagent` (fresh) or `subagent_resume` launch of a review-code or
review-tests seat that the harness started. Its verdict is the last verdict token
the reviewer wrote before its next launch. Runs group by (repo, WO-YYYY-NNN).

Units:
  per-kind  a run's round is 1 + earlier verdict-bearing runs of its kind;
            the first run whose round would be 4 is refused.
  cycle     runs whose spans overlap form one cycle (a parallel pair); a run
            that starts after every run of the current cycle has ended opens
            the next one. The first run in cycle 4 is refused.
  reject    a run launched after a rejection that ended since the current
            round began opens the next round. The first run in round 4 is
            refused, which is a stop at the third rejecting round.

Delivery is approximated by the reviewer's last message before its next launch.

Output: one TSV row per order with more than 3 rounds under either unit.
"""
import glob
import json
import os
import re
import subprocess
import sys
from collections import defaultdict

SESSIONS = sys.argv[1] if len(sys.argv) > 1 else "/home/agent/.pi/agent/sessions"
KINDS = {"review-code": "code", "review-code-deep": "code", "review-tests": "tests", "review-tests-deep": "tests"}
WO = re.compile(r"WO-\d{4}-\d{3}")
REPO = re.compile(r"(tfd|agent-chat|pi-config|pi-memory|infra)")
VERDICT = re.compile(r"(REJECT_AND_REWORK|APPROVED?_WITH_NOTES|APPROVED?)\b")
SID = re.compile(r"session: (subagent-[0-9a-f-]{36})")


def ts(s):
    return s or ""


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


def collect_runs():
    calls, results, kind_of, order_of = {}, {}, {}, {}
    # Only files with a subagent tool result can hold a launch.
    found = subprocess.run(["rg", "-l", "-F", '"toolName":"subagent', "--glob", "*.jsonl*", SESSIONS],
                           capture_output=True, text=True, check=False).stdout.split()
    for path in found:
        repo = None
        for d in lines(path):
            if d.get("type") == "session":
                m = REPO.search(d.get("cwd", ""))
                repo = m.group(1) if m else "?"
            if d.get("type") != "message":
                continue
            msg = d["message"]
            if msg.get("role") == "assistant" and isinstance(msg.get("content"), list):
                for p in msg["content"]:
                    if p.get("type") == "toolCall" and p.get("name") in ("subagent", "subagent_resume"):
                        calls[p["id"]] = (p["name"], p.get("arguments") or {}, d["timestamp"], repo)
            elif msg.get("role") == "toolResult" and msg.get("toolName") in ("subagent", "subagent_resume"):
                results[msg.get("toolCallId")] = text_of(msg.get("content"))
    runs = []
    for cid, (name, args, t, repo) in calls.items():
        res = results.get(cid, "")
        if not (res.startswith("Subagent started:") or res.startswith("Subagent resumed:")):
            continue  # refused or failed: no run
        m = SID.search(res)
        if not m:
            continue
        sid = m.group(1)
        agent = args.get("agent") or res.split(":", 1)[1].split("(")[0].strip()
        if name == "subagent":
            if agent not in KINDS:
                continue
            kind_of[sid] = KINDS[agent]
            w = WO.search(args.get("task", ""))
            order_of[sid] = (repo, w.group(0) if w else None)
        runs.append({"sid": sid, "agent": agent, "fresh": name == "subagent", "t": t, "task": args.get("task", "")})
    out = []
    for r in runs:
        if r["sid"] not in kind_of:
            if r["agent"] in KINDS:  # resume whose spawn is outside the window
                kind_of[r["sid"]] = KINDS[r["agent"]]
                w = WO.search(r["task"])
                order_of[r["sid"]] = (None, w.group(0) if w else None)
            else:
                continue
        r["kind"] = kind_of[r["sid"]]
        r["order"] = order_of[r["sid"]]
        out.append(r)
    return out


def attach_verdicts(runs):
    index = defaultdict(list)
    for path in glob.glob(f"{SESSIONS}/*/*.jsonl*"):
        m = re.search(r"_(subagent-[0-9a-f-]{36})\.jsonl", os.path.basename(path))
        if m:
            index[m.group(1)].append(path)
    by_sid = defaultdict(list)
    for r in runs:
        by_sid[r["sid"]].append(r)
    for sid, rs in by_sid.items():
        rs.sort(key=lambda r: r["t"])
        files = index[sid]
        texts = []
        for f in files:
            for d in lines(f):
                if d.get("type") == "message" and d["message"].get("role") == "assistant":
                    texts.append((d["timestamp"], text_of(d["message"].get("content"))))
        texts.sort()
        for i, r in enumerate(rs):
            hi = rs[i + 1]["t"] if i + 1 < len(rs) else "9999"
            window = [(t, x) for t, x in texts if r["t"] <= t < hi]
            r["end"] = window[-1][0] if window else r["t"]
            v = None
            for _, x in window:
                found = VERDICT.findall(x)
                if found:
                    v = found[-1]
            r["verdict"] = None if v is None else ("reject" if v.startswith("REJECT") else "approve")


def analyse(runs):
    orders = defaultdict(list)
    for r in runs:
        repo, wo = r["order"]
        if wo:
            orders[wo if repo is None else f"{repo}:{wo}"].append(r)
    # Fold resumes that lost their repo into the order that has one.
    merged = defaultdict(list)
    for key, rs in orders.items():
        wo = key.split(":")[-1]
        named = [k for k in orders if k.endswith(":" + wo)]
        merged[named[0] if named else key].extend(rs)
    rows = []
    for key, rs in merged.items():
        rs.sort(key=lambda r: r["t"])
        kind_n = defaultdict(int)
        cycle, cycle_end, cycles = 0, "", []
        refused_kind = refused_cycle = None
        rejects_before_kind = rejects_before_cycle = None
        rej_cycles = set()
        rround, rstart, refused_reject = 1, rs[0]["t"], None
        for i, r in enumerate(rs):
            if any(x["verdict"] == "reject" and rstart <= x["end"] <= r["t"] for x in rs[:i]):
                rround, rstart = rround + 1, r["t"]
            if rround > 3 and refused_reject is None:
                refused_reject = i
            if cycle == 0 or r["t"] >= cycle_end:
                cycle += 1
                cycle_end = r["end"]
            else:
                cycle_end = max(cycle_end, r["end"])
            r["cycle"] = cycle
            r["kind_round"] = kind_n[r["kind"]] + 1
            if r["kind_round"] > 3 and refused_kind is None:
                refused_kind, rejects_before_kind = i, len(rej_cycles)
            if cycle > 3 and refused_cycle is None:
                refused_cycle, rejects_before_cycle = i, len(rej_cycles)
            if r["verdict"] is not None:
                kind_n[r["kind"]] += 1
            if r["verdict"] == "reject":
                rej_cycles.add(cycle)
        max_kind = max(kind_n.values()) if kind_n else 0
        if max_kind <= 3 and cycle <= 3:
            continue
        rows.append({
            "order": key, "runs": len(rs), "resumes": sum(not r["fresh"] for r in rs),
            "no_verdict": sum(r["verdict"] is None for r in rs),
            "kind_rounds": max_kind, "cycles": cycle, "reject_cycles": len(rej_cycles),
            "rejects_before_kind_refusal": rejects_before_kind, "rejects_before_cycle_refusal": rejects_before_cycle,
            "cut_kind": 0 if refused_kind is None else len(rs) - refused_kind,
            "cut_cycle": 0 if refused_cycle is None else len(rs) - refused_cycle,
            "cut_reject": 0 if refused_reject is None else len(rs) - refused_reject,
            "reject_rounds": rround,
            "first": rs[0]["t"][:10], "last": rs[-1]["t"][:10],
            "seq": " ".join(f"{r['cycle']}{r['kind'][0]}{'R' if r['verdict']=='reject' else 'A' if r['verdict'] else '-'}" for r in rs),
        })
    return rows


def main():
    runs = collect_runs()
    attach_verdicts(runs)
    rows = analyse(runs)
    cols = ["order", "first", "last", "runs", "resumes", "no_verdict", "kind_rounds", "cycles", "reject_cycles",
            "reject_rounds",
            "rejects_before_kind_refusal", "rejects_before_cycle_refusal", "cut_kind", "cut_cycle", "cut_reject", "seq"]
    print("\t".join(cols))
    for row in sorted(rows, key=lambda r: r["first"]):
        print("\t".join(str(row[c]) for c in cols))
    print(f"# runs={len(runs)} orders_over_cap={len(rows)}", file=sys.stderr)


if __name__ == "__main__":
    main()
