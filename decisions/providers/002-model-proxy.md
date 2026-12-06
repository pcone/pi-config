---
title: "A local proxy paces every pi provider by AIMD and retries rate-limit errors"
type: decision
status: accepted
date: 2026-12-06
---

# A local proxy paces every pi provider

**Superseded in part (owner 2026-12-06, at the terminal):** "go with recommended for the proxy". After a plan review (`~/Developer/notes/model-proxy/plan-review-2026-12-06.md`) he was offered (a) the proxy with its fixes or (b) a fetch wrapper in a pi extension plus a permit service on a Unix socket, recommended (b); and (a) log first, then confirm what the provider limits, recommended, or (b) enforce 4/s now. Holding now: a fetch wrapper, no proxy, no `baseUrl` rewrite; stage 1 logs every request, and enforcement is designed from a week of the log (`docs/design/model-proxy.md`). AIMD, the bounds, the retry and the pinned alert wait for stage 2.

Why: the review found the proxy would treat quota 429s as rate 429s, hang on an hours-long `Retry-After`, halve to the floor on one burst, refuse OpenRouter's catalog request, cut streams on restart and expose keys on a local port. pi's traffic averages about 0.09 requests a second, so a 4/s limit would rarely bind: the limited variable may be concurrency or tokens.

**What:** pi's model requests go through one local proxy (`docs/design/model-proxy.md`). Each provider has its own queue and a limit per second that adjusts by AIMD, bounded 1 to 20 and starting at 4. The proxy retries rate-limit errors for up to a minute. A limit pinned at either bound for an hour alerts the owner.

**Why:** on 2026-12-05 opencode-go returned "Rate limit exceeded" across about seven sessions at once while every quota window was far from full. Bursts of parallel subagents, not spend, hit the limit.

**Rulings (owner, in chat):**
- 2026-12-06, relayed by pi-config-qa: "We need to start throttling time between requests to pi system somehow… System wide*"; then "a system wide throttle for opencode go requests that holds them in a queue to avoid more than n in a given window being sent (or some other approach that achieves the same thing if you have ideas)"; then "Doesn't make more sense to implement this as an http proxy?"
- $md9UC0TDkPlK8Ck7xcI8Dn99xCjckHAoDPEcw8KS8KM: "Can we proxy all model providers in pi that we get requests for, separate state for each. I'm thinking we do a dynamically adjusting throttle, pid controller style?"
- $Qz_Z0mPemkktJFU92-Xys7LNJxzv-JN6esM53SajrtA: "Yeah agree on all recommendations. If we're hard boxing the boundaries of the window like that can we also add an alert if it sits at either end of the window for long periods of time - that would suggest our estimates are off". The recommendations he agreed to:
  - a proxy, not a hook in each pi process;
  - a systemd user service whose code is in pi-config;
  - fail rather than fall back to direct when the proxy is down;
  - rate-limit logging in the first landing;
  - fixed constants, not live settings;
  - the spend-pace hold stays in pi;
  - AIMD rather than PID, starting at 4/s, floor 1, ceiling 20;
  - the proxy retries rate-limit errors itself for about a minute.
- $LONjEOQkP2Cv_hPYoaAQO58FL8ZHw1shlux_EXWXvmY: "Haven't been using open router much recently but it's definitely going to be used occasionally so makes sense to proxy it too". The proxied providers are opencode-go, anthropic and openrouter.

**Recorder's reading:** "for long periods" is read as one hour without a break. "At the ceiling" counts only while the limit is binding: with light traffic the limit does not rise.

**Rejected:**
- A hook in `before_provider_request`. It cannot see compaction, which does not pass through that hook, and it needs separate work to see the errors.
- A cap on requests in flight. It bounds simultaneity, not rate.
- PID. Its only input here would be a sparse error signal, so the integral term winds up.
- `httpProxy`. It tunnels HTTPS with CONNECT, so the proxy would never see a request.
- A fallback to direct calls. It hides the outage.

**Reopening triggers:** the alert fires (the bounds are wrong); a provider limits by tokens rather than requests (pace tokens instead).
