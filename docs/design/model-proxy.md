# Model proxy

A local HTTP proxy that every pi model request passes through. It paces each provider so that bursts from parallel sessions stay under the provider's rate limit, and it retries the provider's rate-limit errors itself. Rulings: `decisions/providers/002-model-proxy.md`.

## Shape

**Rule.** The proxy is one process on the box: a systemd user service, like chatd, whose code lives in pi-config. It listens on localhost only.

**Rule.** Each provider pi uses has its `baseUrl` in `~/.pi/agent/models.json` pointed at the proxy, under a path naming the provider. The proxy forwards the request to the provider's real address unchanged and streams the response back byte for byte. Request and response bodies, headers and auth pass through untouched, so every provider API (`anthropic-messages`, `openai-completions`, `openai-responses`) is the same work. A client that closes its connection cancels the upstream request.

Explanation: `httpProxy` was rejected. HTTPS through `HTTP_PROXY` is a CONNECT tunnel, so the proxy would see connections, not requests.

**Rule.** When the proxy is down, pi's requests fail and pi retries them; systemd restarts the proxy. pi never falls back to calling the provider directly: that would hide the outage and drop the limit.

**Rule.** The spend-pace hold stays inside pi (`docs/design/spend-pace.md` § The hold). It needs the request's class (owner, seat, subagent), which the proxy cannot see. The hold paces budget, the proxy paces rate: one gate per rule.

## Pacing

**Rule.** Each provider has its own queue and its own limit: at most `limit` requests start in any window of `WINDOW_MS` (1 s). Requests start in the order they arrive.

**Rule.** The limit adjusts by AIMD. It starts at `START` (4). After each window in which the limit was binding (a request waited) and no rate-limit error came back, it rises by `STEP` (1). On a rate-limit error it halves. It stays within `FLOOR` (1) and `CEILING` (20). The numbers are constants in the proxy's code, not settings.

Explanation: a PID controller was considered (owner 2026-12-06) and rejected for this signal. The only measurement is "rate-limit error or not", which is zero most of the time and arrives in bursts. An integral term winds up through quiet stretches and overshoots. AIMD is the standard controller for that signal. The limit rises only on binding windows, so light traffic does not push it to the ceiling.

**Rule.** A provider's `Retry-After` header on a rate-limit error pauses that provider's queue until the time it names.

## Rate-limit errors

**Rule.** A rate-limit error (HTTP 429) is not passed back at once. The proxy puts the request back at the head of its provider's queue and sends it again in turn, for up to `RETRY_FOR_MS` (60 s) from the first error. After that it passes the last error back to pi. A response that has started streaming is never retried.

**Rule.** Each rate-limit error is logged as one line: time, provider, model if the body names it, the limit, and the queue depth when the request was sent.

## Alert

**Rule.** A provider whose limit sits at `FLOOR`, or at `CEILING` while binding, for `PINNED_MS` (1 h) without a break sends the owner one chat line per episode, naming the provider, the end and how long. A limit pinned at either end says the bounds are wrong (owner 2026-12-06).
