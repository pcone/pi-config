"""Rows for scripts/review_rounds_history.py (docs/investigations/review-rounds.md).

Run: python3 -m pytest -q scripts/test_review_rounds_history.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import review_rounds_history as h  # noqa: E402


def run(sid, kind, repo, wo, t, end, verdict):
    return {"sid": sid, "agent": f"review-{kind}", "kind": kind, "fresh": True,
            "order": (repo, wo), "t": t, "end": end, "verdict": verdict, "task": ""}


def test_same_id_in_two_repos_is_two_histories():
    runs = [
        run("subagent-a", "code", "tfd", "WO-2026-099", "2026-12-01T01", "2026-12-01T02", "reject"),
        run("subagent-b", "code", "tfd", "WO-2026-099", "2026-12-01T03", "2026-12-01T04", "reject"),
        run("subagent-c", "code", "pi-config", "WO-2026-099", "2026-12-01T05", "2026-12-01T06", "reject"),
        run("subagent-d", "code", "pi-config", "WO-2026-099", "2026-12-01T07", "2026-12-01T08", "reject"),
    ]
    # Each repo's history has two runs, under the cap on every unit: no row.
    assert [r for r in h.analyse(runs) if r["runs"] == 4] == []


def test_concurrent_rejections_close_one_round():
    # A and B start in round 1. A's rejection closes round 1, so C opens round 2.
    # B's rejection lands after C started; it is round 1's, so D stays in round 2.
    runs = [
        run("subagent-a", "code", "tfd", "WO-2026-098", "2026-12-01T01", "2026-12-01T05", "reject"),
        run("subagent-b", "tests", "tfd", "WO-2026-098", "2026-12-01T02", "2026-12-01T08", "reject"),
        run("subagent-c", "code", "tfd", "WO-2026-098", "2026-12-01T06", "2026-12-01T07", "approve"),
        run("subagent-d", "tests", "tfd", "WO-2026-098", "2026-12-01T09", "2026-12-01T10", "approve"),
    ]
    # Three more code approvals push the per-kind unit over 3, so the order gets a row.
    for i, t in enumerate(("11", "13", "15")):
        runs.append(run(f"subagent-e{i}", "code", "tfd", "WO-2026-098", f"2026-12-01T{t}",
                        f"2026-12-01T{int(t) + 1}", "approve"))
    rows = [r for r in h.analyse(runs) if r["order"].endswith("WO-2026-098")]
    assert len(rows) == 1
    assert rows[0]["reject_rounds"] == 2


def test_only_the_verdict_line_of_the_final_message_counts(tmp_path, monkeypatch):
    sid = "subagent-00000000-0000-0000-0000-000000000001"
    d = tmp_path / "--x--"
    d.mkdir()
    final = ("**Verdict:** APPROVED\n\n"
             "A REJECT_AND_REWORK would follow only if the fixture changed.")
    entries = [
        {"type": "message", "timestamp": "2026-12-01T02",
         "message": {"role": "assistant", "content": [{"type": "text", "text": "Checking. REJECT_AND_REWORK is possible."}]}},
        {"type": "message", "timestamp": "2026-12-01T03",
         "message": {"role": "assistant", "content": [{"type": "text", "text": final}]}},
    ]
    (d / f"2026-12-01T00_{sid}.jsonl").write_text("\n".join(json.dumps(e) for e in entries))
    monkeypatch.setattr(h, "SESSIONS", str(tmp_path))
    r = {"sid": sid, "agent": "review-code", "kind": "code", "fresh": True,
         "order": ("tfd", "WO-2026-097"), "t": "2026-12-01T01", "task": ""}
    h.attach_verdicts([r])
    assert r["verdict"] == "approve"
