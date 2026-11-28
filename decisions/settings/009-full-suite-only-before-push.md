---
title: "The full suite runs only before a push to the remote mainline; other test runs are targeted and optional"
type: decision
status: done
date: 2026-11-29
---

# The full suite runs only before a push to the remote mainline

**What:** The one hard testing rule is a green full suite on the exact tip before it is pushed to the remote mainline. Before that, a test run happens only when it helps the work, and it covers the rows the change can affect. Implementers and reviewers do not run the full suite; whoever pushes does. Stated in `APPEND_SYSTEM.md` § Testing, `agents/implement.md` § 3 and `agents/review-tests.md`.

**Ruling (owner, 2026-11-29, in the terminal):** "can we update our guidance on running tests permanently - the only hard rule should be full green before pushing to remote main, before then test runs only ever need to be done if they're useful for development, and they should probably be targeted to just the areas that might be affected".

**Supersedes:** the implementer's full-suite run before reporting done, and the same-day interim rule for the chat orders in `work-orders/WO-chat-test-runtime.md` ("A is good").

**What stands:** a new test row still shows the mutation that turns it red (§ Testing, *A test pins a behaviour only if it fails without it*), and [008](008-remote-moves-mid-run.md) still governs a remote that moves during the pre-push run.
