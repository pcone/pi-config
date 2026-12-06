/**
 * The wrapper under pi's own dispatcher install (docs/design/model-proxy.md § Shape). pi installs undici's
 * fetch at start-up and keeps a fetch replaced after load, so the wrapper must stay `globalThis.fetch`
 * across pi's later `configureHttpDispatcher` calls. The probe runs under node, with pi's own
 * `http-dispatcher.js` and undici's fetch, so Bun's fetch is not what is under test.
 *
 * Run: env -u LIVE_MODEL_TESTS bun test tests/request-log-dispatcher.test.ts
 */
import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv } from "./helpers/subagent-env.ts";

const PROBE = join(import.meta.dir, "helpers", "request-log-dispatcher-probe.ts");

describe("request log under pi's dispatcher", () => {
	it("stays globalThis.fetch after configureHttpDispatcher, and logs undici's responses", () => {
		const dir = mkdtempSync(join(tmpdir(), "request-log-dispatcher-"));
		try {
			const r = spawnSync("node", [PROBE], { encoding: "utf-8", env: childEnv({ PI_REQUEST_LOG_DIR: dir }), timeout: 30_000 });
			expect(r.stderr.replace(/\(node:\d+\)[^\n]*\n?|\(Use `node[^\n]*\n?|ExperimentalWarning[^\n]*\n?/g, "")).toBe("");
			const out = JSON.parse(r.stdout.trim().split("\n").pop() as string);
			expect(out).toMatchObject({ undiciInstalled: true, wrapperInstalled: true, survives: true, bodyEqual: true, rate: [429, "RateLimitError"] });
			const kinds = (out.events as { ev: string; outcome?: string; status?: number; retryAfter?: string; model?: string }[]).map((e) => [e.ev, e.outcome ?? e.status]);
			expect(kinds.filter(([k]) => k === "start")).toHaveLength(3);
			expect(kinds).toContainEqual(["end", "aborted"]);
			expect(kinds).toContainEqual(["head", 429]);
			expect(out.events.find((e: { retryAfter?: string }) => e.retryAfter)?.retryAfter).toBe("4");
			expect(out.events.find((e: { model?: string }) => e.model)?.model).toBe("m1");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 40_000);
});
