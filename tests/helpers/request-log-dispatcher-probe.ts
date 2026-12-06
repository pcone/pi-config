/**
 * Run under node (pi's runtime) by tests/request-log-dispatcher.test.ts: pi's start-up order with
 * pi's own `configureHttpDispatcher` and undici's fetch. Prints one JSON line.
 *
 * Order in pi (`main.js`): configureHttpDispatcher (installs undici's fetch), extensions load,
 * configureHttpDispatcher again once the runtime exists.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { configureHttpDispatcher } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/http-dispatcher.js";
import requestLog from "../../extensions/request-log.ts";

const original = globalThis.fetch;
const body = Buffer.alloc(50_000, 7);
const server = createServer((req, res) => {
	if (req.url === "/rate") {
		res.writeHead(429, { "content-type": "application/json", "retry-after": "4" });
		res.end(JSON.stringify({ type: "error", error: { type: "RateLimitError", message: "slow" } }));
	} else if (req.url === "/stall") {
		res.writeHead(200);
		res.write("first");
	} else {
		res.writeHead(200);
		res.end(body);
	}
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const host = `127.0.0.1:${(server.address() as { port: number }).port}`;

configureHttpDispatcher(0);
const undiciFetch = globalThis.fetch;

const handlers = new Map<string, (...a: unknown[]) => unknown>();
requestLog({ on: (ev: string, h: (...a: unknown[]) => unknown) => handlers.set(ev, h) } as never);
handlers.get("session_start")?.({}, { ui: { notify() {} }, modelRegistry: { getAll: () => [{ provider: "anthropic", id: "m", baseUrl: `http://${host}` }] } });
const wrapper = globalThis.fetch;

configureHttpDispatcher(0);
configureHttpDispatcher(60_000);

const out: Record<string, unknown> = {
	undiciInstalled: undiciFetch !== original,
	wrapperInstalled: wrapper !== undiciFetch,
	survives: globalThis.fetch === wrapper,
};

const res = await globalThis.fetch(`http://${host}/ok`, { method: "POST", body: JSON.stringify({ model: "m1" }) });
out.bodyEqual = Buffer.compare(Buffer.from(await res.arrayBuffer()), body) === 0;
const rate = await globalThis.fetch(`http://${host}/rate`);
out.rate = [rate.status, (await rate.json() as { error: { type: string } }).error.type];
const ac = new AbortController();
const stall = await globalThis.fetch(`http://${host}/stall`, { signal: ac.signal });
const reader = (stall.body as ReadableStream<Uint8Array>).getReader();
await reader.read();
ac.abort();
await reader.read().catch(() => {});
await new Promise((r) => setTimeout(r, 100));

const dir = process.env.PI_REQUEST_LOG_DIR as string;
out.events = readdirSync(dir).flatMap((n) => readFileSync(join(dir, n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
console.log(JSON.stringify(out));
server.closeAllConnections();
server.close();
