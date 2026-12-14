/**
 * WO-jobs-extension: the two registered tools, the job files and the reaper's
 * jobs step (R1–R13). Every row uses a temp home through `_testSetJobsHome` /
 * `_testSetReaperHome`; no row reads the box's `~/.cache` or runs a model.
 * Long commands are `exec sleep 60`, killed by process group in teardown.
 *
 * Run: bin/test tests/background-jobs.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import jobsExtension from "../extensions/jobs.ts";
import { _testSetReaperHome, describePassRemovals, formatReport, summarizeReport } from "../extensions/lib/checkout-reaper.ts";
import {
	_testSetJobsHome,
	dropOldJobDirs,
	formatDuration,
	hasUnreportedRunningJob,
	jobDir,
	jobsRoot,
	readJob,
	readTail,
	reportFinishedJobs,
	sessionJobsDir,
	startJob,
} from "../extensions/lib/jobs.ts";
import { runReapPass } from "../extensions/subagent-async/reap-pass.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const DAY = 86_400_000;
let home: string;
const pids: number[] = [];
type Tool = { name: string; description: string; promptGuidelines?: string[]; parameters: { properties: Record<string, unknown>; required?: string[] }; execute: (...args: any[]) => Promise<any> };
type Send = { text: string; options?: { deliverAs?: string } };
type Handlers = Map<string, (event: any, ctx: any) => Promise<void>>;
const loaded: { handlers: Handlers; closed: boolean }[] = [];

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "pi-jobs-home-"));
	mkdirSync(join(home, "Developer", "wt"), { recursive: true });
	_testSetJobsHome(home);
	_testSetReaperHome(home);
});

afterEach(async () => {
	// A tool call can arm a real watcher now; no tick may outlive its test.
	for (const entry of loaded.splice(0)) {
		if (!entry.closed) await entry.handlers.get("session_shutdown")!(STOP, ctx());
	}
	_testSetJobsHome(undefined);
	_testSetReaperHome(undefined);
	for (const pid of pids.splice(0)) {
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			/* already gone */
		}
	}
	const root = join(home, ".cache", "pi-jobs");
	if (existsSync(root)) {
		for (const session of readdirSync(root)) {
			try {
				chmodSync(join(root, session), 0o700);
			} catch {
				/* not the chmod fixture */
			}
		}
	}
	rmSync(home, { recursive: true, force: true });
});

function loadTools(sends: Send[] = []): { tools: Map<string, Tool>; handlers: Handlers } {
	const tools = new Map<string, Tool>();
	const handlers: Handlers = new Map();
	const entry = { handlers, closed: false };
	const pi = {
		registerTool: (def: Tool) => tools.set(def.name, def),
		on: (name: string, handler: (event: any, ctx: any) => Promise<void>) => {
			handlers.set(name, async (event, ctx) => {
				await handler(event, ctx);
				if (name === "session_shutdown") entry.closed = true;
			});
		},
		sendUserMessage: async (text: string, options?: { deliverAs?: string }) => { sends.push({ text, options }); },
	};
	jobsExtension(pi as any);
	loaded.push(entry);
	return { tools, handlers };
}

/** Swap the timer for a hand-driven tick so no row waits a real second. */
function fakeTicker(): { tick: () => Promise<void>; delay: number; unref: boolean; clears: number; armed: number; restore: () => void } {
	const state = { tick: async () => undefined as unknown as void, delay: 0, unref: false, clears: 0, armed: 0 };
	const realSet = globalThis.setInterval;
	const realClear = globalThis.clearInterval;
	(globalThis as any).setInterval = (fn: () => Promise<void>, ms: number) => {
		const arm = { fn, cleared: false };
		state.armed++;
		state.tick = async () => {
			if (arm.cleared) throw new Error("tick from a cleared interval");
			await arm.fn();
		};
		state.delay = ms;
		return { unref: () => { state.unref = true; }, arm };
	};
	(globalThis as any).clearInterval = (id: any) => { state.clears++; if (id?.arm) id.arm.cleared = true; };
	state.restore = () => {
		globalThis.setInterval = realSet;
		globalThis.clearInterval = realClear;
	};
	return state;
}

const START = { type: "session_start", reason: "startup" };
const STOP = { type: "session_shutdown", reason: "quit" };

function ctx(sessionId = "sess-1", cwd = home): any {
	return { sessionManager: { getSessionId: () => sessionId, getCwd: () => cwd } };
}

function call(tool: Tool, params: Record<string, unknown>, sessionId = "sess-1"): Promise<any> {
	return tool.execute("call-1", params, undefined, undefined, ctx(sessionId));
}

async function waitFor(predicate: () => boolean, message = "timed out"): Promise<void> {
	const deadline = Date.now() + 1500;
	while (!predicate()) {
		if (Date.now() > deadline) throw new Error(message);
		await Bun.sleep(5);
	}
}

interface Fixture {
	id: string;
	dir: string;
	logPath: string;
}
function fixtureJob(session: string, id: string, log: string, exit?: string, ageMs = 0): Fixture {
	const dir = jobDir(session, id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "cmd"), "fixture command\n");
	writeFileSync(join(dir, "log"), log);
	if (exit !== undefined) writeFileSync(join(dir, "exit"), `${exit}\n`);
	if (ageMs > 0) {
		const when = Date.now() - ageMs;
		for (const name of readdirSync(dir)) utimesSync(join(dir, name), when / 1000, when / 1000);
		utimesSync(dir, when / 1000, when / 1000);
	}
	return { id, dir, logPath: join(dir, "log") };
}

function logLines(n: number): string {
	return Array.from({ length: n }, (_, i) => `line${i}`).join("\n") + "\n";
}

describe("bash_background", () => {
	it("R1 starts a 60-second command, returns at once, and keeps answering", async () => {
		const { tools } = loadTools();
		const before = Date.now();
		// One frozen second: a second job must still get a different id.
		setSystemTime(new Date("2026-12-14T00:00:00Z"));
		let result: any;
		let another: any;
		try {
			result = await call(tools.get("bash_background")!, { command: "exec sleep 60" });
			another = await call(tools.get("bash_background")!, { command: "printf second" });
		} finally {
			setSystemTime();
		}
		const elapsed = Date.now() - before;
		expect(result.isError).toBeUndefined();
		const match = result.content[0].text.match(/^job (\S+) started \(pid (\d+)\)$/m);
		expect(match).not.toBeNull();
		pids.push(Number(match![2]));
		const dir = jobDir("sess-1", match![1]);
		expect(match![1]).toMatch(/^\d{8}T\d{6}-[0-9a-f]{4}$/);
		expect(another.details.id).not.toBe(match![1]);
		expect(elapsed).toBeLessThan(1000);
		for (const file of ["cmd", "pid", "log"]) expect(existsSync(join(dir, file))).toBe(true);
		expect(readFileSync(join(dir, "pid"), "utf8")).toBe(`${match![2]}\n`);
		expect(existsSync(join(dir, "exit"))).toBe(false);
		expect(() => process.kill(Number(match![2]), 0)).not.toThrow();
		expect(result.content[0].text).toContain(`log ${join(dir, "log")}`);
		expect(result.content[0].text).toContain(`job_output id=${match![1]} for status`);
		expect(result.details).toEqual({ id: match![1], pid: Number(match![2]), logPath: join(dir, "log") });
		expect(join(dir, "log").startsWith(join(home, ".cache", "pi-jobs") + sep)).toBe(true);
	});

	it("an id retries when its first candidate dir already exists", async () => {
		const taken = jobDir("dup-session", "20261214T000001-0000");
		mkdirSync(taken, { recursive: true });
		const realRandom = Math.random;
		let calls = 0;
		Math.random = () => (calls++ === 0 ? 0 : 0.5);
		setSystemTime(new Date("2026-12-14T00:00:01Z"));
		try {
			const started = await startJob({ sessionId: "dup-session", command: "printf ok", cwd: home });
			expect(started.id).toBe("20261214T000001-8000");
			expect(existsSync(taken)).toBe(true);
			expect(readdirSync(taken)).toEqual([]);
		} finally {
			setSystemTime();
			Math.random = realRandom;
		}
	});

	it("R1b cwd defaults to the session cwd", async () => {
		const { tools } = loadTools();
		const started = await call(tools.get("bash_background")!, { command: "pwd" });
		const dir = jobDir("sess-1", started.details.id);
		await waitFor(() => existsSync(join(dir, "exit")));
		expect(readFileSync(join(dir, "log"), "utf8").trim()).toBe(home);
	});

	it("R1c the starting process exits while the job runs (child.unref)", async () => {
		const modulePath = join(import.meta.dir, "..", "extensions", "lib", "jobs.ts");
		const script = join(home, "unref-probe.ts");
		const pidFile = join(home, "unref.pid");
		writeFileSync(script, [
			`import { writeFileSync } from "node:fs";`,
			`import { startJob, _testSetJobsHome } from ${JSON.stringify(modulePath)};`,
			`_testSetJobsHome(process.argv[2]);`,
			`const job = await startJob({ sessionId: "unref-session", command: "exec sleep 60", cwd: process.argv[2] });`,
			`writeFileSync(process.argv[3], String(job.pid));`,
		].join("\n"));
		const before = Date.now();
		const child = Bun.spawn(["bun", script, home, pidFile], { stdout: "ignore", stderr: "ignore", env: childEnv() });
		await waitFor(() => existsSync(pidFile), "probe did not start a job");
		const pid = Number(readFileSync(pidFile, "utf8").trim());
		if (Number.isInteger(pid) && pid > 0) pids.push(pid);
		const outcome = await Promise.race([
			child.exited.then((code) => ({ code })),
			Bun.sleep(1500).then(() => ({ code: null })),
		]);
		if (outcome.code === null) {
			child.kill();
			if (Number.isInteger(pid) && pid > 0) {
				try {
					process.kill(-pid, "SIGKILL");
				} catch {
					/* already gone */
				}
			}
		}
		expect(Date.now() - before).toBeLessThan(1000);
		expect(outcome.code).toBe(0);
	});

	it("R9b a spawn error leaves no job dir behind", async () => {
		const { tools } = loadTools();
		const emptyPath = join(home, "empty-path");
		mkdirSync(emptyPath);
		const savedPath = process.env.PATH;
		process.env.PATH = emptyPath;
		try {
			const result = await call(tools.get("bash_background")!, { command: "printf never" });
			expect(result.isError).toBe(true);
			const match = result.content[0].text.match(/job (\d{8}T\d{6}-[0-9a-f]{4})/);
			expect(match).not.toBeNull();
			expect(existsSync(jobDir("sess-1", match![1]))).toBe(false);
		} finally {
			if (savedPath === undefined) delete process.env.PATH;
			else process.env.PATH = savedPath;
		}
	});

	it("R9 a missing cwd is an error and leaves no job dir", async () => {
		const { tools } = loadTools();
		const cwd = join(home, "no-such-cwd");
		const result = await call(tools.get("bash_background")!, { command: "printf ok", cwd });
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain(cwd);
		expect(existsSync(jobsRoot())).toBe(false);
	});

	it("R9c a regular file as cwd is an error and leaves no job dir", async () => {
		const { tools } = loadTools();
		const cwd = join(home, "not-a-dir");
		writeFileSync(cwd, "x\n");
		const result = await call(tools.get("bash_background")!, { command: "printf ok", cwd });
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain(`cwd "${cwd}" is not a directory`);
		expect(existsSync(jobsRoot())).toBe(false);
	});

	it("R12 a command with both quote kinds runs and its exit is reported", async () => {
		const { tools } = loadTools();
		const sent: string[] = [];
		const command = `sh -c 'echo "it'"'"'s"'`;
		const started = await call(tools.get("bash_background")!, { command });
		expect(started.isError).toBeUndefined();
		const id = started.details.id;
		const dir = jobDir("sess-1", id);
		expect(readFileSync(join(dir, "cmd"), "utf8")).toBe(`${command}\n`);
		await waitFor(() => existsSync(join(dir, "exit")), "job did not exit");
		expect(readJob({ sessionId: "sess-1", id })).toMatchObject({ state: "exited", code: 0 });
		expect(await reportFinishedJobs({ sessionId: "sess-1", send: async (text) => { sent.push(text); } })).toEqual([id]);
		expect(sent[0]).toMatch(/^\[job done\] \S+ exit=0 \(/);
		expect(readFileSync(join(dir, "log"), "utf8")).toContain("it's");
	});
});

describe("job_output", () => {
	it("R5 reports a non-zero exit in the notice and in job_output", async () => {
		const { tools } = loadTools();
		const started = await startJob({ sessionId: "sess-1", command: "exit 3", cwd: home });
		await waitFor(() => existsSync(join(started.dir, "exit")));
		const sent: string[] = [];
		await reportFinishedJobs({ sessionId: "sess-1", send: async (text) => { sent.push(text); } });
		expect(sent[0]).toMatch(/^\[job done\] \S+ exit=3 \(/);
		const out = await call(tools.get("job_output")!, { id: started.id });
		expect(out.content[0].text).toContain(`job ${started.id} exit=3 (`);
		expect(out.details).toMatchObject({ id: started.id, state: "exited", exit: 3, tail: 40 });
		const corrupt = fixtureJob("sess-1", "corrupt", "x\n", "oops");
		expect(() => readJob({ sessionId: "sess-1", id: "corrupt" })).toThrow(/bad exit/);
		expect(() => readJob({ sessionId: "sess-1", id: "corrupt" })).toThrow(/corrupt\/exit/);
		expect(() => readJob({ sessionId: "sess-1", id: "corrupt" })).toThrow(/oops/);
		expect(readFileSync(join(corrupt.dir, "exit"), "utf8")).toBe("oops\n");
	});

	it("R5b exit values decimal in 0..255, including leading zeros", async () => {
		const { tools } = loadTools();
		for (const [id, text, code] of [["limit", "255", 255], ["leading", "007", 7], ["space", " 7 ", 7]] as const) {
			fixtureJob("exit-session", id, "x\n", text);
			expect(readJob({ sessionId: "exit-session", id })).toMatchObject({ state: "exited", code });
		}
		const noNewline = fixtureJob("exit-session", "no-newline", "x\n");
		writeFileSync(join(noNewline.dir, "exit"), "7");
		expect(readJob({ sessionId: "exit-session", id: noNewline.id })).toMatchObject({ state: "exited", code: 7 });
		const tooBig = fixtureJob("exit-session", "over", "x\n", "256");
		expect(() => readJob({ sessionId: "exit-session", id: "over" })).toThrow(/bad exit/);
		expect(() => readJob({ sessionId: "exit-session", id: "over" })).toThrow(/over\/exit/);
		expect(() => readJob({ sessionId: "exit-session", id: "over" })).toThrow(/256/);
		const out = await call(tools.get("job_output")!, { id: "over" });
		expect(out.isError).toBe(true);
	});

	it("job_output renders the exit-to-cmd mtime gap", async () => {
		const { tools } = loadTools();
		const fixture = fixtureJob("duration-session", "d-1", "tail\n", "0");
		const start = Date.UTC(2026, 0, 1);
		utimesSync(join(fixture.dir, "cmd"), start / 1000, start / 1000);
		utimesSync(join(fixture.dir, "exit"), (start + 65_000) / 1000, (start + 65_000) / 1000);
		const sent: string[] = [];
		await reportFinishedJobs({ sessionId: "duration-session", send: async (text) => { sent.push(text); } });
		expect(sent[0].split("\n")[0]).toBe(`[job done] d-1 exit=0 (1m 5s) log=${fixture.logPath}`);
		const out = await call(tools.get("job_output")!, { id: fixture.id }, "duration-session");
		expect(out.content[0].text.split("\n")[0]).toBe("job d-1 exit=0 (1m 5s)");
	});

	it("R6 unknown and invalid ids are errors without creating paths", async () => {
		const { tools } = loadTools();
		for (const id of ["unknown", "../x", "a/b"]) {
			const out = await call(tools.get("job_output")!, { id });
			expect(out.isError).toBe(true);
			expect(out.content[0].text).toContain(id);
		}
		const unknown = await call(tools.get("job_output")!, { id: "unknown" });
		expect(unknown.content[0].text).toMatch(/jobs: no job unknown in this session/);
		for (const id of ["../x", "a/b"]) {
			const out = await call(tools.get("job_output")!, { id });
			expect(out.content[0].text).toMatch(/jobs: invalid job id/);
		}
		expect(() => sessionJobsDir("../x")).toThrow(/jobs: invalid session id/);
		expect(existsSync(join(home, "x"))).toBe(false);
		expect(existsSync(jobsRoot())).toBe(false);
	});

	it("R7 a job with no exit file is running, not failed", async () => {
		const { tools } = loadTools();
		const fixture = fixtureJob("sess-1", "running-1", "partial output\n");
		const out = await call(tools.get("job_output")!, { id: fixture.id });
		expect(out.isError).toBeUndefined();
		expect(out.content[0].text).toMatch(/^job running-1 running \(\d+(\.\d+)?s elapsed\)$/m);
		expect(out.details.state).toBe("running");
		expect(out.details.exit).toBeUndefined();
		expect(readJob({ sessionId: "sess-1", id: fixture.id })).toMatchObject({ state: "running" });
		expect((readJob({ sessionId: "sess-1", id: fixture.id }) as { elapsedMs: number }).elapsedMs).toBeGreaterThanOrEqual(0);
		expect(existsSync(join(fixture.dir, "exit"))).toBe(false);
		const timed = fixtureJob("sess-1", "timed-running", "x\n");
		utimesSync(join(timed.dir, "cmd"), 1_700_000_000, 1_700_000_000);
		expect(readJob({ sessionId: "sess-1", id: timed.id, now: 1_700_000_004_000 })).toMatchObject({ state: "running", elapsedMs: 4000 });
	});

	it("R10 tail defaults to 40, clamps to 1..1000, and rejects a non-integer", async () => {
		const { tools } = loadTools();
		fixtureJob("sess-1", "tail-job", logLines(45), "0");
		const tool = tools.get("job_output")!;
		const five = await call(tool, { id: "tail-job", tail: 5 });
		expect(five.content[0].text).toContain("--- last 5 lines ---");
		expect(five.content[0].text.split("\n").slice(-5)).toEqual(["line40", "line41", "line42", "line43", "line44"]);
		const defaulted = await call(tool, { id: "tail-job" });
		expect(defaulted.content[0].text).toContain("--- last 40 lines ---");
		expect(defaulted.details.tail).toBe(40);
		expect(await call(tool, { id: "tail-job", tail: 0 }).then((r) => r.details.tail)).toBe(1);
		expect(await call(tool, { id: "tail-job", tail: -5 }).then((r) => r.details.tail)).toBe(1);
		expect(await call(tool, { id: "tail-job", tail: 5000 }).then((r) => r.details.tail)).toBe(1000);
		const bad = await call(tool, { id: "tail-job", tail: 1.5 });
		expect(bad.isError).toBe(true);
		expect(bad.content[0].text).toContain("tail must be an integer");
	});

	it("a job dir with no cmd and an unreadable log are errors naming the job", async () => {
		const { tools } = loadTools();
		const dir = jobDir("sess-1", "no-cmd");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "log"), "orphan\n");
		const noCmd = await call(tools.get("job_output")!, { id: "no-cmd" });
		expect(noCmd.isError).toBe(true);
		expect(noCmd.content[0].text).toContain("no-cmd");
		expect(noCmd.content[0].text).toContain("has no cmd");
		const fixture = fixtureJob("sess-1", "unreadable", "secret\n", "0");
		chmodSync(fixture.logPath, 0o000);
		const unreadable = await call(tools.get("job_output")!, { id: "unreadable" });
		expect(unreadable.isError).toBe(true);
		expect(unreadable.content[0].text).toContain(fixture.logPath);
	});

	it("an unreadable exit is an error naming the file", async () => {
		const { tools } = loadTools();
		const fixture = fixtureJob("sess-1", "closed-exit", "x\n", "0");
		const exitPath = join(fixture.dir, "exit");
		chmodSync(exitPath, 0o000);
		try {
			const out = await call(tools.get("job_output")!, { id: fixture.id });
			expect(out.isError).toBe(true);
			expect(out.content[0].text).toContain("cannot read");
			expect(out.content[0].text).toContain(exitPath);
		} finally {
			chmodSync(exitPath, 0o600);
		}
	});
});

describe("reportFinishedJobs", () => {
	it("R2 reports one finished job once, with exactly its last 20 lines", async () => {
		const started = await startJob({
			sessionId: "sess-2",
			command: "i=0; while [ $i -lt 30 ]; do echo line$i; i=$((i+1)); done",
			cwd: home,
		});
		await waitFor(() => existsSync(join(started.dir, "exit")), "printf job did not exit");
		const sent: string[] = [];
		const ids = await reportFinishedJobs({
			sessionId: "sess-2",
			send: async (text) => {
				expect(existsSync(join(started.dir, "reported"))).toBe(true); // marked before send
				sent.push(text);
			},
		});
		expect(ids).toEqual([started.id]);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatch(new RegExp(`^\\[job done\\] ${started.id} exit=0 \\(\\d`));
		expect(sent[0]).toContain(`log=${started.logPath}`);
		expect(sent[0].split("\n").slice(1)).toEqual(Array.from({ length: 20 }, (_, i) => `line${10 + i}`));
		expect(existsSync(join(started.dir, "reported"))).toBe(true);
		expect(readFileSync(join(started.dir, "reported"), "utf8")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
	});

	it("R2b a dir without cmd is skipped and does not wedge later dirs", async () => {
		const orphan = jobDir("orphan-session", "a-orphan");
		mkdirSync(orphan, { recursive: true });
		writeFileSync(join(orphan, "log"), "x\n");
		writeFileSync(join(orphan, "exit"), "0\n");
		const good = fixtureJob("orphan-session", "b-good", "ok\n", "0");
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "orphan-session", send: async (text) => { sent.push(text); } })).toEqual([good.id]);
		expect(sent).toHaveLength(1);
		expect(existsSync(join(orphan, "reported"))).toBe(false);
	});

	it("R3 reports from fresh module state, with no tool call or session-start ctx", async () => {
		fixtureJob("idle-session", "done-1", logLines(3), "0", 2000);
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "idle-session", send: async (text) => { sent.push(text); } })).toEqual(["done-1"]);
		expect(sent).toHaveLength(1);
		expect(await reportFinishedJobs({ sessionId: "never-started", send: async () => { throw new Error("should not send"); } })).toEqual([]);
	});

	it("R4 a second reporter after a reload sends nothing more", async () => {
		const started = await startJob({ sessionId: "reload-session", command: "printf reloaded", cwd: home });
		await waitFor(() => existsSync(join(started.dir, "exit")));
		expect(await reportFinishedJobs({ sessionId: "reload-session", send: async () => undefined })).toEqual([started.id]);
		expect(hasUnreportedRunningJob("reload-session")).toBe(false);
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "reload-session", send: async (text) => { sent.push(text); } })).toEqual([]);
		expect(sent).toEqual([]);
	});

	it("R13b a send that throws leaves the job marked, so a later rescan sends nothing", async () => {
		const fixture = fixtureJob("retry-session", "retry-1", "hello\n", "0");
		await expect(reportFinishedJobs({ sessionId: "retry-session", send: () => { throw new Error("send failed"); } })).rejects.toThrow("send failed");
		expect(existsSync(join(fixture.dir, "reported"))).toBe(true);
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "retry-session", send: (text) => { sent.push(text); } })).toEqual([]);
		expect(sent).toEqual([]);
	});

	it("a running job is skipped by the reporter but is pending for the watcher", async () => {
		fixtureJob("mixed-session", "running-1", "partial\n");
		fixtureJob("mixed-session", "done-1", "done\n", "0");
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "mixed-session", send: async (text) => { sent.push(text); } })).toEqual(["done-1"]);
		expect(sent).toHaveLength(1);
		expect(hasUnreportedRunningJob("mixed-session")).toBe(true);
		expect(await reportFinishedJobs({ sessionId: "mixed-session", send: async () => undefined })).toEqual([]);
	});

	it("a bad exit blocks that job and every later job in the session", async () => {
		const bad = fixtureJob("bad-session", "a-bad", "x\n", "oops");
		const good = fixtureJob("bad-session", "b-good", "y\n", "0");
		await expect(reportFinishedJobs({ sessionId: "bad-session", send: async () => undefined })).rejects.toThrow(/bad exit/);
		expect(existsSync(join(bad.dir, "reported"))).toBe(false);
		expect(existsSync(join(good.dir, "reported"))).toBe(false);
	});

	it("several finished jobs report one notice each in name order", async () => {
		fixtureJob("many-session", "a-first", "a\n", "0");
		fixtureJob("many-session", "b-second", "b\n", "1");
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "many-session", send: async (text) => { sent.push(text); } })).toEqual(["a-first", "b-second"]);
		expect(sent.map((text) => text.split("\n")[0])).toEqual([
			`[job done] a-first exit=0 (${formatDuration(0)}) log=${jobDir("many-session", "a-first")}/log`,
			`[job done] b-second exit=1 (${formatDuration(0)}) log=${jobDir("many-session", "b-second")}/log`,
		]);
	});

	it("readTail drops the partial line at a 256 KiB boundary", async () => {
		const file = join(home, "big.log");
		writeFileSync(file, "A".repeat(300 * 1024) + "\nline1\nline2\n");
		expect(readTail(file, 3)).toEqual(["line1", "line2"]);
	});

	it("readTail keeps the first line when the window starts at a line start", async () => {
		const file = join(home, "boundary.log");
		const line = "B".repeat(256 * 1024);
		writeFileSync(file, `prelude\n${line}`);
		expect(readTail(file, 1)).toEqual([line]);
	});
});

describe("the reaper's jobs step", () => {
	it("R8 drops stale job dirs, keeps fresh ones, and reports it", async () => {
		const old1 = fixtureJob("old-session", "old-1", "done\n", "0", 8 * DAY);
		const old2 = fixtureJob("old-session", "old-2", "done\n", "0", 8 * DAY);
		const fresh = fixtureJob("fresh-session", "fresh-1", "working\n");
		const blockedSession = sessionJobsDir("blocked-session");
		const blocked = fixtureJob("blocked-session", "blocked-1", "done\n", "0", 8 * DAY);
		mkdirSync(blockedSession, { recursive: true });
		chmodSync(blockedSession, 0o500);

		const outcome = await runReapPass({ selfSessionId: "no-session" });
		expect(outcome.ran).toBe(true);
		expect(existsSync(old1.dir)).toBe(false);
		expect(existsSync(old2.dir)).toBe(false);
		expect(existsSync(fresh.dir)).toBe(true);
		expect(existsSync(join(fresh.dir, "log"))).toBe(true);
		expect(existsSync(sessionJobsDir("old-session"))).toBe(false);
		expect(existsSync(sessionJobsDir("blocked-session"))).toBe(true);
		expect(existsSync(blocked.dir)).toBe(true);
		expect(await dropOldJobDirs({ cutoffMs: Date.now(), root: join(home, "no-root") })).toEqual({ dropped: [], problems: [] });
		expect(outcome.report.jobsDropped).toEqual([old1.dir, old2.dir]);
		expect(outcome.report.problems.some((p) => p.includes(blocked.dir))).toBe(true);
		expect(formatReport(outcome.report)).toContain("job dirs dropped (2):");
		expect(formatReport(outcome.report)).toContain("~/.cache/pi-jobs/old-session/old-1");
		expect(describePassRemovals(outcome.report)).toContain("dropped 2 job dir(s)");
		expect(summarizeReport(outcome.report)).toContain("2 job dirs dropped");
	});

	it("the cutoff is inclusive at its exact value and exclusive just above it", async () => {
		const fixture = fixtureJob("boundary-session", "at-cutoff", "x\n", "0");
		const cutoff = Math.floor(statSync(join(fixture.dir, "exit")).mtimeMs);
		for (const name of readdirSync(fixture.dir)) utimesSync(join(fixture.dir, name), cutoff / 1000, cutoff / 1000);
		utimesSync(fixture.dir, cutoff / 1000, cutoff / 1000);
		await dropOldJobDirs({ cutoffMs: cutoff });
		expect(existsSync(fixture.dir)).toBe(false);
		const above = fixtureJob("fraction-session", "above-cutoff", "x\n", "0");
		const base = Math.floor(statSync(join(above.dir, "exit")).mtimeMs);
		const fractional = base + 0.4;
		for (const name of readdirSync(above.dir)) utimesSync(join(above.dir, name), fractional / 1000, fractional / 1000);
		utimesSync(above.dir, fractional / 1000, fractional / 1000);
		expect(statSync(join(above.dir, "exit")).mtimeMs).toBeGreaterThan(base);
		await dropOldJobDirs({ cutoffMs: base });
		expect(existsSync(above.dir)).toBe(true);
	});

	it("an unreadable session dir is a problem and stays", async () => {
		const session = sessionJobsDir("unreadable-session");
		fixtureJob("unreadable-session", "job-1", "x\n", "0", 8 * DAY);
		chmodSync(session, 0o000);
		try {
			const result = await dropOldJobDirs({ cutoffMs: Date.now() });
			expect(result.problems.some((p) => p.includes(session))).toBe(true);
			expect(existsSync(session)).toBe(true);
		} finally {
			chmodSync(session, 0o700);
		}
	});
});

describe("session_start, watcher and shutdown", () => {
	it("W1 session_start rescans a finished job once and wakes with followUp", async () => {
		const sends: Send[] = [];
		const { handlers } = loadTools(sends);
		const timer = fakeTicker();
		fixtureJob("wake-session", "done-1", "wake\n", "0");
		try {
			await handlers.get("session_start")!(START, ctx("wake-session"));
			expect(sends).toHaveLength(1);
			expect(sends[0].text).toMatch(/^\[job done\] done-1 exit=0 \(/);
			expect(sends[0].options).toEqual({ deliverAs: "followUp" });
			expect(timer.delay).toBe(0); // nothing pending: no interval
			await handlers.get("session_start")!({ ...START, reason: "reload" }, ctx("wake-session"));
			expect(sends).toHaveLength(1);
		} finally {
			timer.restore();
			await handlers.get("session_shutdown")!(STOP, ctx("wake-session"));
		}
	});

	it("R14 a dir without cmd is not a pending job for the watcher", async () => {
		const sends: Send[] = [];
		const { handlers } = loadTools(sends);
		const timer = fakeTicker();
		try {
			const orphan = jobDir("orphan-watch", "a-orphan");
			mkdirSync(orphan, { recursive: true });
			writeFileSync(join(orphan, "log"), "x\n");
			await handlers.get("session_start")!(START, ctx("orphan-watch"));
			expect(sends).toEqual([]);
			expect(timer.armed).toBe(0);
			const running = fixtureJob("orphan-watch", "b-running", "partial\n");
			await handlers.get("session_start")!({ ...START, reason: "reload" }, ctx("orphan-watch"));
			expect(timer.delay).toBe(1000);
			writeFileSync(join(running.dir, "exit"), "0\n");
			await timer.tick();
			expect(sends).toHaveLength(1);
			await timer.tick();
			expect(timer.clears).toBe(1);
		} finally {
			timer.restore();
			await handlers.get("session_shutdown")!(STOP, ctx("orphan-watch"));
		}
	});

	it("W2 the 1 s tick reports a job that finished after session_start, then clears", async () => {
		const sends: Send[] = [];
		const { handlers } = loadTools(sends);
		const timer = fakeTicker();
		try {
			const started = await startJob({ sessionId: "watch-session", command: "sleep 0.5", cwd: home });
			pids.push(started.pid);
			await handlers.get("session_start")!(START, ctx("watch-session"));
			expect(timer.delay).toBe(1000);
			expect(timer.unref).toBe(true);
			await waitFor(() => existsSync(join(started.dir, "exit")));
			await timer.tick();
			expect(sends).toHaveLength(1);
			expect(sends[0].options).toEqual({ deliverAs: "followUp" });
			await timer.tick();
			expect(sends).toHaveLength(1);
			expect(timer.clears).toBe(1);
		} finally {
			timer.restore();
			await handlers.get("session_shutdown")!(STOP, ctx("watch-session"));
		}
	});

	it("W2b a tick with an unreported running job does not clear the watcher", async () => {
		const sends: Send[] = [];
		const { handlers } = loadTools(sends);
		const timer = fakeTicker();
		try {
			const running = await startJob({ sessionId: "clear-session", command: "exec sleep 60", cwd: home });
			pids.push(running.pid);
			await handlers.get("session_start")!(START, ctx("clear-session"));
			expect(timer.delay).toBe(1000);
			await timer.tick();
			expect(sends).toHaveLength(0);
			expect(timer.clears).toBe(0);
		} finally {
			timer.restore();
			await handlers.get("session_shutdown")!(STOP, ctx("clear-session"));
		}
	});

	it("R13 a job started with no reload is reported once by the real tick, then clears", async () => {
		const sends: Send[] = [];
		const { tools, handlers } = loadTools(sends);
		const realClear = globalThis.clearInterval;
		let clears = 0;
		(globalThis as any).clearInterval = (id: any) => { clears++; return realClear(id); };
		try {
			await handlers.get("session_start")!(START, ctx());
			expect(sends).toHaveLength(0);
			const started = await call(tools.get("bash_background")!, { command: "printf tick-notice" });
			expect(started.isError).toBeUndefined();
			const id = started.details.id;
			const dir = jobDir("sess-1", id);
			await waitFor(() => existsSync(join(dir, "exit")));
			const until = Date.now() + 3000;
			while (sends.length === 0 && Date.now() < until) await Bun.sleep(5);
			expect(sends[0].options).toEqual({ deliverAs: "followUp" });
			expect(sends[0].text.startsWith(`[job done] ${id} exit=0 (`)).toBe(true);
			expect(sends[0].text).toContain(`log=${started.details.logPath}`);
			expect(readFileSync(join(dir, "log"), "utf8").trim()).toBe("tick-notice");
			const clearUntil = Date.now() + 3000;
			while (clears === 0 && Date.now() < clearUntil) await Bun.sleep(5);
			expect(clears).toBe(1); // the next tick finds nothing to report
			expect(sends).toHaveLength(1);
		} finally {
			globalThis.clearInterval = realClear;
			await handlers.get("session_shutdown")!(STOP, ctx());
		}
	});

	it("W4 a second job after the watcher clears arms a new tick", async () => {
		const sends: Send[] = [];
		const { tools, handlers } = loadTools(sends);
		const timer = fakeTicker();
		try {
			const first = await call(tools.get("bash_background")!, { command: "printf first" });
			expect(first.isError).toBeUndefined();
			await waitFor(() => existsSync(join(jobDir("sess-1", first.details.id), "exit")));
			await timer.tick();
			expect(sends).toHaveLength(1);
			await timer.tick();
			expect(timer.clears).toBe(1);
			const second = await call(tools.get("bash_background")!, { command: "printf second" });
			expect(second.isError).toBeUndefined();
			expect(timer.armed).toBe(2);
			expect(timer.delay).toBe(1000);
			await waitFor(() => existsSync(join(jobDir("sess-1", second.details.id), "exit")));
			await timer.tick();
			expect(sends).toHaveLength(2);
			expect(sends[1].text.startsWith(`[job done] ${second.details.id} exit=0 (`)).toBe(true);
		} finally {
			await handlers.get("session_shutdown")!(STOP, ctx());
			timer.restore();
		}
	});

	it("W5 a throwing tick keeps the watcher so the next tick can retry", async () => {
		const sends: Send[] = [];
		const { handlers } = loadTools(sends);
		const timer = fakeTicker();
		try {
			const running = fixtureJob("catch-session", "still-running", "partial\n");
			fixtureJob("catch-session", "bad-exit", "x\n");
			await handlers.get("session_start")!(START, ctx("catch-session"));
			expect(timer.delay).toBe(1000);
			writeFileSync(join(jobDir("catch-session", "bad-exit"), "exit"), "oops\n");
			await expect(timer.tick()).resolves.toBeUndefined();
			expect(timer.clears).toBe(0);
			expect(existsSync(join(jobDir("catch-session", "bad-exit"), "reported"))).toBe(false);
			writeFileSync(join(jobDir("catch-session", "bad-exit"), "exit"), "0\n");
			await timer.tick();
			expect(sends).toHaveLength(1);
			writeFileSync(join(running.dir, "exit"), "0\n");
			await timer.tick();
			expect(sends).toHaveLength(2);
			await timer.tick();
			expect(timer.clears).toBe(1);
		} finally {
			await handlers.get("session_shutdown")!(STOP, ctx("catch-session"));
			timer.restore();
		}
	});

	it("W3 session_shutdown clears a live watcher", async () => {
		const { handlers } = loadTools();
		const timer = fakeTicker();
		try {
			const started = await startJob({ sessionId: "stop-session", command: "exec sleep 60", cwd: home });
			pids.push(started.pid);
			await handlers.get("session_start")!(START, ctx("stop-session"));
			expect(timer.delay).toBe(1000);
			await handlers.get("session_shutdown")!(STOP, ctx("stop-session"));
			expect(timer.clears).toBe(1);
		} finally {
			timer.restore();
		}
	});
});

describe("surface and helpers", () => {
	it("R11 registers exactly two tools with the approved parameters", () => {
		const { tools } = loadTools();
		expect([...tools.keys()].sort()).toEqual(["bash_background", "job_output"]);
		expect(Object.keys(tools.get("bash_background")!.parameters.properties)).toEqual(["command", "cwd"]);
		expect(Object.keys(tools.get("job_output")!.parameters.properties)).toEqual(["id", "tail"]);
		expect(tools.get("bash_background")!.parameters.required).toEqual(["command"]);
		expect(tools.get("job_output")!.parameters.required).toEqual(["id"]);
		expect(tools.get("bash_background")!.description).toContain("two minutes");
		expect(tools.get("bash_background")!.promptGuidelines!.join(" ")).toContain("`bash`");
	});

	it("formats the four duration bands", () => {
		expect(formatDuration(400)).toBe("0.4s");
		expect(formatDuration(12_400)).toBe("12s");
		expect(formatDuration(63_400)).toBe("1m 3s");
		expect(formatDuration(2 * 3_600_000 + 5 * 60_000)).toBe("2h 5m");
		expect(formatDuration(-5)).toBe("0.0s");
		expect(formatDuration(1000)).toBe("1s");
		expect(formatDuration(60_000)).toBe("1m 0s");
		expect(formatDuration(3_600_000)).toBe("1h 0m");
	});
});
