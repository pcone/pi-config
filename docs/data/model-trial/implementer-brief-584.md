Implement the work order `work-orders/WO-2026-584-return-carriers-ask-the-layout-class.md` in this checkout (a detached worktree of the tfd repo, at the commit the order was dispatched from). Read the order fully: it is the spec. Read your role checklist at /home/agent/Developer/pi-config/agents/implement.md and follow it.

Trial rules (these override anything in the checklist that conflicts):
- Commit your work locally in this worktree, as the commits you would hand to a reviewer. Never push, fetch, rebase onto a remote, or touch any other checkout.
- Do not use chat, peers, subagents or a reviewer. You are working alone. Never start, script or drive a `claude` process.
- Run the tests the change can affect (`python3 tests/run_tests.py <rows>`, `cargo test -p <crate>`). Do not run the full suite.
- When done, or if you stop with PLAN MISMATCH, PREMISE FALSIFIED or REFACTOR FIRST, end with a completion report: what you changed, the rows you added and the mutation that turns each red, and the order's acceptance rows with the evidence for each.
