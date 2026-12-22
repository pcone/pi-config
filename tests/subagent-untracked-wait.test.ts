/**
 * `untracked(sid)` waits on the child's `close`, not on a poll. It stands on one
 * ordering: spawn.ts's `close` handler logs the footer and deletes the running
 * record before its first `await`, so a listener added after the spawn sees the
 * record gone. Rows 1-4 drive the helper with an emitter for a child; row 5 pins
 * the ordering against a real spawn.
 *
 * Run: bun test tests/subagent-untracked-wait.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import subagentFactory, { _testRunning, resolveRunningSession } from "../extensions/subagent-async/index.ts";
import { scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { removeSpawnArtifacts, untracked } from "./helpers/subagent-lifecycle.ts";

/** Drain pending promise continuations. Microtasks only: no macrotask or timer runs. */
async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

function track(sid: string, proc: unknown): void {
	_testRunning.set(sid, { sessionId: sid, proc } as any);
}

describe("untracked, with an emitter for the child", () => {
	it("resolves at once for a session nothing tracks", async () => {
		await untracked(`subagent-${randomUUID()}`);
	});

	it("rejects for a tracked record with no child process: there is no close to wait on", async () => {
		const sid = `subagent-${randomUUID()}`;
		track(sid, null);
		try {
			await expect(untracked(sid)).rejects.toThrow("tracked without a child process");
		} finally {
			_testRunning.delete(sid);
		}
	});

	it("stays pending until the child closes, then resolves with the record gone", async () => {
		const sid = `subagent-${randomUUID()}`;
		const proc = new EventEmitter();
		proc.on("close", () => _testRunning.delete(sid)); // the extension's handler, registered first
		track(sid, proc);
		let settled = false;
		const waiting = untracked(sid).then(() => {
			settled = true;
		});
		try {
			await flushMicrotasks();
			expect(settled).toBe(false);
			proc.emit("close", 0);
			await waiting;
			expect(resolveRunningSession(sid)).toBeNull();
		} finally {
			proc.emit("close", 0);
			_testRunning.delete(sid);
			await waiting;
		}
	});

	it("rejects when the child closed and the record is still tracked", async () => {
		const sid = `subagent-${randomUUID()}`;
		const proc = new EventEmitter();
		track(sid, proc);
		const waiting = untracked(sid);
		try {
			proc.emit("close", 0);
			await expect(waiting).rejects.toThrow("still tracked after its child closed");
		} finally {
			_testRunning.delete(sid);
		}
	});
});

describe("untracked, with a real spawn", () => {
	let fixtureDir = "";
	let argv1Before: string | undefined;
	let restoreSubagentEnv: () => void = () => {};

	beforeAll(() => {
		restoreSubagentEnv = scrubSubagentEnv();
		fixtureDir = mkdtempSync(join(tmpdir(), "pi-untracked-"));
		const standIn = join(fixtureDir, "stand-in-pi.mjs");
		writeFileSync(standIn, "process.stdin.resume();\nsetInterval(() => {}, 1 << 30);\n" + STANDIN_EPILOGUE);
		argv1Before = process.argv[1];
		process.argv[1] = standIn;
	});

	afterAll(() => {
		if (argv1Before !== undefined) process.argv[1] = argv1Before;
		restoreSubagentEnv();
		rmSync(fixtureDir, { recursive: true, force: true });
	});

	it("5: at the child's close a listener added after the spawn sees the footer logged and the record gone", async () => {
		const tools = new Map<string, any>();
		const pi: any = testPi({
			events: { emit: () => {} },
			registerTool: (def: any) => tools.set(def.name, def),
			registerCommand: () => {},
			on: () => {},
			sendUserMessage: () => {},
			ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {} },
		});
		subagentFactory(pi);
		const ctx = {
			cwd: fixtureDir,
			ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
			model: { provider: "openrouter", id: "xiaomi/mimo-v2.6-flash" },
			sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "session-spawner" },
		};
		const res = await tools.get("subagent").execute("tc", { agent: "implement", task: "hold", cwd: fixtureDir, isolate: false }, undefined, undefined, ctx);
		const sid = /session: (subagent-[0-9a-f-]+)/.exec(res.content[0].text)?.[1];
		if (!sid) throw new Error(`spawn returned no session id:\n${res.content[0].text}`);
		try {
			const proc = resolveRunningSession(sid)!.proc;
			let atClose: { tracked: boolean; footer: boolean } | undefined;
			proc.once("close", () => {
				atClose = {
					tracked: resolveRunningSession(sid) !== null,
					footer: readFileSync(`/tmp/pi-subagent-${sid}.log`, "utf8").includes("turns, exit"),
				};
			});
			await tools.get("subagent_kill").execute("tk", { session_id: sid }, undefined, undefined, ctx);
			await untracked(sid);
			expect(atClose).toEqual({ tracked: false, footer: true });
		} finally {
			await untracked(sid);
			removeSpawnArtifacts(sid);
		}
	});
});
