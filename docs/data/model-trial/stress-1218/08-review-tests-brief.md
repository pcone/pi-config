## Worktree isolation
You are running inside an isolated git worktree at `/home/agent/Developer/wt/subagents/tfd-theta-332ba75bf887`, branched from `d789746c22f1`. Your cwd is the worktree root. Edits go to the worktree branch; the harness auto-commits uncommitted changes, removes the worktree, and keeps the branch for review.

If the task lists paths like `/Users/<owner>/<parent-repo>/foo/bar.rs`, strip the parent prefix and use `foo/bar.rs` as a repo-relative path. Never `cd` to an absolute parent-repo path — that bypasses isolation.

Review the **test rows of PR only** of WO-2026-607 at tip `d789746c2` (base `ff2819629`). K2 onward are not in this commit. Read the order in full (`work-orders/WO-2026-607-the-header-and-the-entry.md`, § Stages PR row and § Acceptance) and `~/Developer/pi-config/agents/review-tests.md`.

PR must ship: the differential row (word 0 = 32, word 1 = 32, `claim_header_word_bytes` = `pointer_bits/8`, and a stated reason the other widths are excluded at PR's tip plus which stage adds each), and a unit row pinning the funnel's four arm sizes with `Untyped` marked unexercised and cited to `Cage::alloc`'s reservation (`arena.rs:584-593`). **Every existing test must pass unchanged** — a changed expected output or a moved `.cases` row is a finding.

For each new row: show it red alone under its own revert (mutate the table word, run that row alone, restore) and paste the command and output. A row that passes either way pins nothing — say so if you find one. Also check the rows run through the real harness (`python3 tests/run_tests.py <row>`) and not an internal helper. Verdict vocabulary: APPROVE / APPROVE WITH FIXES / REJECT_AND_REWORK.