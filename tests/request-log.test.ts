/**
 * The request log's wrapper (docs/design/model-proxy.md § Stage 1): a fake upstream on port 0, a temp
 * log dir through PI_REQUEST_LOG_DIR, the extension on a fake pi. No provider is reached.
 *
 * Run: env -u LIVE_MODEL_TESTS bun test tests/request-log.test.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { completeSimple, getModels } from "@earendil-works/pi-ai/compat";
import { UnusableEnvPathError } from "../extensions/lib/env-path.ts";
import { createLoggingFetch, pacedHosts, requestLogDir } from "../extensions/lib/request-log/index.ts";
import type { EndEvent, HeadEvent, StartEvent } from "../extensions/lib/request-log/index.ts";
import { BODY, loadExtension, type Notice, readLog, startUpstream, tempLogDir, waitFor } from "./helpers/request-log-harness.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

let up: ReturnType<typeof startUpstream>;
let logDir: ReturnType<typeof tempLogDir>;
let ext: ReturnType<typeof loadExtension> | undefined;
let notices: Notice[];

beforeEach(() => {
	up = startUpstream();
	logDir = tempLogDir();
	notices = [];
});
afterEach(() => {
	ext?.restore();
	ext = undefined;
	up.release();
	up.server.stop(true);
	logDir.cleanup();
});

const ofKind = <T extends { ev: string }>(events: { ev: string }[], ev: T["ev"]) => events.filter((e) => e.ev === ev) as unknown as T[];

describe("request log wrapper", () => {
	it("logs start, head and end of a paced host; the response body is byte-identical", async () => {
		ext = loadExtension(up.host, notices);
		const req = JSON.stringify({ model: "deepseek-x", messages: [] });
		const res = await fetch(up.url("/ok?key=secret"), { method: "POST", body: req });
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/octet-stream");
		const got = new Uint8Array(await res.arrayBuffer());
		expect(got.length).toBe(BODY.length);
		expect(Buffer.compare(Buffer.from(got), Buffer.from(BODY))).toBe(0);

		await waitFor(() => readLog(logDir.dir).some((e) => e.ev === "end"));
		const events = readLog(logDir.dir);
		expect(events.map((e) => e.ev)).toEqual(["start", "head", "end"]);
		const [start, head, end] = events as [StartEvent, HeadEvent, EndEvent];
		expect(start).toMatchObject({ host: up.host, path: "/ok", model: "deepseek-x", pid: process.pid });
		expect(JSON.stringify(start)).not.toContain("secret");
		expect(head).toMatchObject({ id: start.id, status: 200 });
		expect(end).toMatchObject({ id: start.id, outcome: "done" });
		expect(head.type).toBeUndefined();
	});

	it("omits model when the body has none, and logs a GET", async () => {
		ext = loadExtension(up.host, notices);
		await (await fetch(up.url("/ok"))).arrayBuffer();
		const start = await waitFor(() => readLog(logDir.dir).find((e) => e.ev === "start")) as StartEvent;
		expect("model" in start).toBe(false);
	});

	it("does not log a host outside the paced set", async () => {
		const other = startUpstream();
		try {
			ext = loadExtension(up.host, notices);
			const res = await fetch(other.url("/ok"));
			expect((await res.arrayBuffer()).byteLength).toBe(BODY.length);
			await Bun.sleep(30);
			expect(readLog(logDir.dir)).toEqual([]);
		} finally {
			other.server.stop(true);
		}
	});

	it("logs a 429 with type, message cut to 200, and retry-after; the caller still reads the whole body", async () => {
		ext = loadExtension(up.host, notices);
		const res = await fetch(up.url("/rate"));
		expect(res.status).toBe(429);
		const text = await res.text();
		expect(JSON.parse(text).error.message).toHaveLength(305);

		await waitFor(() => readLog(logDir.dir).some((e) => e.ev === "end"));
		const events = readLog(logDir.dir);
		expect(events.map((e) => e.ev)).toEqual(["start", "head", "end"]);
		const head = ofKind<HeadEvent>(events, "head")[0] as HeadEvent;
		expect(head).toMatchObject({ status: 429, type: "RateLimitError", retryAfter: "3" });
		expect(head.message).toHaveLength(200);
		expect(head.message?.startsWith("slow x")).toBe(true);
	});

	it("logs aborted when the signal aborts mid-stream", async () => {
		ext = loadExtension(up.host, notices);
		const ac = new AbortController();
		const res = await fetch(up.url("/stall"), { signal: ac.signal });
		const reader = (res.body as ReadableStream<Uint8Array>).getReader();
		expect((await reader.read()).done).toBe(false);
		ac.abort();
		// The caller reads nothing more: the end follows the signal, not a read.
		const end = await waitFor(() => readLog(logDir.dir).find((e) => e.ev === "end")) as EndEvent;
		expect(end.outcome).toBe("aborted");
		expect(ofKind(readLog(logDir.dir), "end")).toHaveLength(1);
	});

	it("logs aborted when the signal was already aborted before the request", async () => {
		ext = loadExtension(up.host, notices);
		const ac = new AbortController();
		ac.abort();
		await expect(fetch(up.url("/ok"), { signal: ac.signal })).rejects.toBeDefined();
		const end = await waitFor(() => readLog(logDir.dir).find((e) => e.ev === "end")) as EndEvent;
		expect(end.outcome).toBe("aborted");
	});

	it("logs cancelled when the reader stops early", async () => {
		ext = loadExtension(up.host, notices);
		const res = await fetch(up.url("/stall"));
		const reader = (res.body as ReadableStream<Uint8Array>).getReader();
		await reader.read();
		await reader.cancel();
		const end = await waitFor(() => readLog(logDir.dir).find((e) => e.ev === "end")) as EndEvent;
		expect(end.outcome).toBe("cancelled");
	});

	it("logs failed with the message when the connection fails before a head", async () => {
		ext = loadExtension(up.host, notices);
		const url = up.url("/ok");
		up.server.stop(true);
		await expect(fetch(url)).rejects.toBeDefined();
		const events = await waitFor(() => {
			const e = readLog(logDir.dir);
			return e.some((x) => x.ev === "end") && e;
		});
		expect(events.map((e) => e.ev)).toEqual(["start", "end"]);
		expect(events[1]).toMatchObject({ outcome: "failed" });
		expect((events[1] as EndEvent).error).toBeTruthy();
	});

	it("a log write failure does not fail the request and notifies once", async () => {
		// A file where the log dir should be: every append fails.
		const blocker = join(mkdtempSync(join(logDir.dir, "b-")), "file");
		writeFileSync(blocker, "x");
		process.env.PI_REQUEST_LOG_DIR = blocker;
		ext = loadExtension(up.host, notices);
		for (let i = 0; i < 3; i++) {
			const res = await fetch(up.url("/ok"));
			expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), Buffer.from(BODY))).toBe(0);
		}
		await Bun.sleep(30);
		expect(notices).toHaveLength(1);
		expect(notices[0]).toMatchObject({ level: "error" });
		expect(notices[0]?.text).toStartWith("request log: ");
	});

	it("logs a pi-ai call made with no fetch option, the call compaction makes", async () => {
		// compaction.js `completeSummarization` calls completeSimple with signal, apiKey, headers, env and sessionId, no fetch.
		ext = loadExtension(up.host, notices);
		const model = (getModels("opencode-go") as { api: string; baseUrl: string }[]).find((m) => m.api === "openai-completions");
		const msg = await completeSimple({ ...model, baseUrl: `http://${up.host}/v1` } as never, { messages: [{ role: "user", content: "x", timestamp: 0 }] } as never, { apiKey: "k" });
		expect(JSON.stringify(msg.content)).toContain("hi");
		const events = await waitFor(() => {
			const e = readLog(logDir.dir);
			return e.some((x) => x.ev === "end") && e;
		});
		expect(events.map((e) => e.ev)).toEqual(["start", "head", "end"]);
		expect(events[0]).toMatchObject({ path: "/v1/chat/completions", model: expect.any(String) });
	});

	it("wraps once when the extension loads twice", async () => {
		const first = loadExtension(up.host, notices);
		const second = loadExtension(up.host, notices);
		ext = { wrapper: second.wrapper, restore: () => (second.restore(), first.restore()) };
		await (await fetch(up.url("/ok"))).arrayBuffer();
		await waitFor(() => readLog(logDir.dir).some((e) => e.ev === "end"));
		expect(ofKind(readLog(logDir.dir), "start")).toHaveLength(1);
	});
});

describe("request log wrapper order", () => {
	it("writes a 429's head before its end when the body closes under both readers", async () => {
		const written: string[] = [];
		let close = () => {};
		const body = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new TextEncoder().encode(JSON.stringify({ error: { type: "RateLimitError", message: "slow" } })));
				close = () => c.close();
			},
		});
		const f = createLoggingFetch({
			inner: (async () => new Response(body, { status: 429 })) as never,
			hosts: () => new Set(["h"]),
			write: (e) => void written.push(e.ev),
		});
		const res = await f("http://h/x");
		const text = res.text();
		await Bun.sleep(5);
		close();
		await text;
		await Bun.sleep(20);
		expect(written).toEqual(["start", "head", "end"]);
	});
});

describe("pacedHosts", () => {
	it("takes the baseUrl host of each paced provider's models only", () => {
		const hosts = pacedHosts([
			{ provider: "opencode-go", id: "a", baseUrl: "https://opencode.ai/zen/go/v1" },
			{ provider: "anthropic", id: "b", baseUrl: "https://api.anthropic.com" },
			{ provider: "openrouter", id: "c", baseUrl: "https://openrouter.ai/api/v1" },
			{ provider: "runpod", id: "d", baseUrl: "https://api.runpod.ai" },
		]);
		expect([...hosts].sort()).toEqual(["api.anthropic.com", "opencode.ai", "openrouter.ai"]);
	});

	it("throws on a paced model with no usable baseUrl", () => {
		expect(() => pacedHosts([{ provider: "anthropic", id: "b" }])).toThrow("anthropic/b has no baseUrl");
		expect(() => pacedHosts([{ provider: "anthropic", id: "b", baseUrl: "nope" }])).toThrow("unparsable");
	});
});

describe("requestLogDir — the PI_REQUEST_LOG_DIR rule", () => {
	const BLANK = "PI_REQUEST_LOG_DIR is set but empty";

	it("blank throws naming the variable; unset is the default; a set value is unchanged", () => {
		const restore = setEnvForRow("PI_REQUEST_LOG_DIR", "");
		try {
			expect(() => requestLogDir()).toThrow(BLANK);
			expect(() => requestLogDir()).toThrow(UnusableEnvPathError);
			process.env.PI_REQUEST_LOG_DIR = "   ";
			expect(() => requestLogDir()).toThrow(BLANK);
			expect(() => requestLogDir()).toThrow(UnusableEnvPathError);
			delete process.env.PI_REQUEST_LOG_DIR;
			expect(requestLogDir()).toBe(join(homedir(), ".cache", "pi-requests"));
			process.env.PI_REQUEST_LOG_DIR = "/tmp/x";
			expect(requestLogDir()).toBe("/tmp/x");
			process.env.PI_REQUEST_LOG_DIR = " /tmp/x ";
			expect(requestLogDir()).toBe(" /tmp/x ");
		} finally {
			restore();
		}
	});

	it("a relative value is used unchanged", () => {
		const restore = setEnvForRow("PI_REQUEST_LOG_DIR", "rel/logs");
		try {
			expect(requestLogDir()).toBe("rel/logs");
		} finally {
			restore();
		}
	});

	it("a blank override is reported once and the request still succeeds", async () => {
		const home = mkdtempSync(join(tmpdir(), "request-log-home-"));
		const restoreHome = setEnvForRow("HOME", home);
		const restore = setEnvForRow("PI_REQUEST_LOG_DIR", "");
		try {
			ext = loadExtension(up.host, notices);
			for (let i = 0; i < 2; i++) {
				const res = await fetch(up.url("/ok"));
				expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), Buffer.from(BODY))).toBe(0);
			}
			await Bun.sleep(30);
			expect(notices).toHaveLength(1);
			expect(notices[0]).toMatchObject({ level: "error" });
			expect(notices[0]?.text).toStartWith("request log: ");
			expect(notices[0]?.text).toContain("PI_REQUEST_LOG_DIR is set but empty");
		} finally {
			restore();
			restoreHome();
			rmSync(home, { recursive: true, force: true });
		}
	});
});
