/** A fake provider upstream, a temp log dir and the request-log extension on a fake pi, for the request-log rows. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import requestLog from "../../extensions/request-log.ts";
import { REQUEST_LOG_DIR_ENV, type LogEvent } from "../../extensions/lib/request-log/index.ts";

export const BODY = new Uint8Array(70_000).map((_, i) => (i * 31 + 7) % 256);
export const RATE_BODY = JSON.stringify({ type: "error", error: { type: "RateLimitError", message: `slow ${"x".repeat(300)}` } });

export function startUpstream() {
	let release: () => void = () => {};
	const gate = new Promise<void>((r) => (release = r));
	const server = Bun.serve({
		port: 0,
		async fetch(req) {
			const path = new URL(req.url).pathname;
			if (path === "/ok") {
				return new Response(
					new ReadableStream({
						async start(c) {
							for (let i = 0; i < BODY.length; i += 10_000) {
								c.enqueue(BODY.slice(i, i + 10_000));
								await Bun.sleep(1);
							}
							c.close();
						},
					}),
					{ headers: { "content-type": "application/octet-stream" } },
				);
			}
			if (path === "/rate") return new Response(RATE_BODY, { status: 429, headers: { "retry-after": "3", "content-type": "application/json" } });
			if (path === "/stall") {
				return new Response(
					new ReadableStream({
						async start(c) {
							c.enqueue(new TextEncoder().encode("first"));
							await gate;
							c.close();
						},
					}),
				);
			}
			if (path === "/v1/chat/completions") {
				const sse = (o: object) => `data: ${JSON.stringify(o)}\n\n`;
				const chunk = { id: "1", object: "chat.completion.chunk" };
				const text = sse({ ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }] });
				const stop = sse({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
				return new Response(`${text}${stop}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
			}
			return new Response("not found", { status: 404 });
		},
	});
	return { server, host: `127.0.0.1:${server.port}`, url: (p: string) => `http://127.0.0.1:${server.port}${p}`, release };
}

export type Notice = { text: string; level: string };

/** The extension on a fake pi, started on `host`'s provider model. The caller restores `globalThis.fetch` with `restore`. */
export function loadExtension(host: string, notices: Notice[] = []) {
	const savedFetch = globalThis.fetch;
	const handlers = new Map<string, (...a: any[]) => unknown>();
	requestLog({ on: (ev: string, h: (...a: any[]) => unknown) => handlers.set(ev, h) } as never);
	const ctx = {
		ui: { notify: (text: string, level: string) => notices.push({ text, level }) },
		modelRegistry: { getAll: () => [{ provider: "opencode-go", id: "m", baseUrl: `http://${host}/v1` }] },
	};
	handlers.get("session_start")?.({}, ctx);
	return { wrapper: globalThis.fetch, restore: () => void (globalThis.fetch = savedFetch) };
}

export function tempLogDir(): { dir: string; cleanup: () => void } {
	const dir = mkdtempSync(join(tmpdir(), "request-log-test-"));
	const prev = process.env[REQUEST_LOG_DIR_ENV];
	process.env[REQUEST_LOG_DIR_ENV] = dir;
	return {
		dir,
		cleanup: () => {
			if (prev === undefined) delete process.env[REQUEST_LOG_DIR_ENV];
			else process.env[REQUEST_LOG_DIR_ENV] = prev;
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

export function readLog(dir: string): LogEvent[] {
	return readdirSync(dir)
		.sort()
		.flatMap((n) => readFileSync(join(dir, n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogEvent));
}

export async function waitFor<T>(f: () => T | undefined | false, ms = 3000): Promise<T> {
	const until = Date.now() + ms;
	for (;;) {
		const v = f();
		if (v) return v;
		if (Date.now() > until) throw new Error("waitFor timed out");
		await Bun.sleep(5);
	}
}
