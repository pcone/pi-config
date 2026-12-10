# Model request pacing

pi's model requests are to be paced machine-wide so that bursts from parallel sessions stay under each provider's limit. Pacing comes in two stages. The first logs every model request, to find which variable the provider limits. The second enforces a limit on that variable. Rulings: `decisions/providers/002-model-proxy.md`.

## Shape

**Rule.** A pi extension (`extensions/request-log.ts`) wraps `globalThis.fetch` when it loads. A request whose host is a paced provider's host goes through the wrapper. Every other request passes untouched.

**Rule.** The paced providers are `opencode-go`, `anthropic` and `openrouter`. Their hosts come from pi's model list: the host of each model's `baseUrl`, for every model of a paced provider.

**Rule.** Nothing rewrites a `baseUrl`. pi-ai picks request formats by searching `baseUrl` for a host (`openai-completions.js` `includes("opencode.ai")`, `anthropic-messages.js` `includes("api.anthropic.com")`), so a rewritten base changes requests.

Explanation: a local HTTP proxy in front of the providers was designed and dropped (owner 2026-12-06). It needed rewritten `baseUrl`s, a route table by API path, and a listener that sees every API key. Restarting it cut live streams, and another local user could bind its port while it was down. pi keeps a `globalThis.fetch` that an extension replaces after load (`http-dispatcher.js`, "preserve that deliberate override"), so the wrapper reaches every request, compaction included.

## Stage 1: the request log

**Rule.** The wrapper appends one JSON line per event to `~/.cache/pi-requests/<UTC date>.jsonl`, in one `appendFileSync` call per line:
- `start`: `t`, `pid`, `id` (unique per request), `host`, `path`, `model` (the request body's `model` field, absent when there is none).
- `head`: `id`, `t`, `status`. On a 429 it adds the body's error `type` and `message`, cut to 200 characters, and any `retry-after` header as `retryAfter`.
- `end`: `id`, `t`, `outcome`: `done` when the body is read to its end, `cancelled` when the reader stops early (pi-ai's SDKs do so after a stream's final event), `aborted` when the request's signal aborts, or `failed`, which adds the error's message as `error`.

**Rule.** `$PI_REQUEST_LOG_DIR` unset is `~/.cache/pi-requests`. Set to empty or whitespace it is an error naming the variable, never a directory relative to cwd; the wrapper reports it once and the request goes on. Any other value is used unchanged.

**Rule.** The wrapper never changes a request or a response, and never waits. A failure to write the log is reported once per process as an error notice, and the request goes on.

**Rule.** `bin/request-log` reads the log and reports, per provider and per model: requests in flight (peak, and at each 429), the start rate over the last 1 s and 60 s at each 429, and 429s by hour of day. It counts quota 429s (pi-ai's non-retryable provider-limit pattern: `GoUsageLimitError`, `insufficient_quota`) apart from rate 429s.

**Rule.** The daily sweep deletes log files older than 14 days (`bin/scratch-sweep`).

## Stage 2: enforcement

Stage 2 is designed from a week of the log. It enforces a limit on the variable the log shows binding, through a permit service on a `0700` Unix socket that the wrapper asks before each request. The service sees no keys and no bodies. A quota 429 passes straight back. Only a rate 429 adjusts the limit.
