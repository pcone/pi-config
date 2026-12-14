/**
 * WO-jobs-extension: the two registered tools, the job files and the reaper's
 * jobs step (R1–R12). Every row uses a temp home through `_testSetJobsHome` /
 * `_testSetReaperHome`; no row reads the box's `~/.cache` or runs a model.
 * Long commands are `exec sleep 60`, killed by process group in teardown.
 *
 * Run: bin/test tests/background-jobs.test.ts
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import jobsExtension from "../extensions/jobs.ts";
import { _testSetReaperHome, describePassRemovals, formatReport, summarizeReport } from "../extensions/lib/checkout-reaper.ts";
import {
	_testSetJobsHome,
	formatDuration,
	hasUnreportedRunningJob,
	jobDir,
	jobsRoot,
	readJob,
	reportFinishedJobs,
	sessionJobsDir,
	startJob,
} from "../extensions/lib/jobs.ts";
import { runReapPass } from "../extensions/subagent-async/reap-pass.ts";

const DAY = 86_400_000;
let home: string;
const pids: number[] = [];
type Tool = { name: string; description: string; promptGuidelines?: string[]; parameters: { properties: Record<string, unknown> }; execute: (...args: any[]) => Promise<any> };

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "pi-jobs-home-"));
	mkdirSync(join(home, "Developer", "wt"), { recursive: true });
	_testSetJobsHome(home);
	_testSetReaperHome(home);
});

afterEach(() => {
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

function loadTools(send: (text: string) => Promise<void> = async () => undefined): { tools: Map<string, Tool>; handlers: Map<string, (event: any, ctx: any) => Promise<void>> } {
	const tools = new Map<string, Tool>();
	const handlers = new Map<string, (event: any, ctx: any) => Promise<void>>();
	const pi = {
		registerTool: (def: Tool) => tools.set(def.name, def),
		on: (name: string, handler: (event: any, ctx: any) => Promise<void>) => handlers.set(name, handler),
		sendUserMessage: async (text: string) => send(text),
	};
	jobsExtension(pi as any);
	return { tools, handlers };
}

function ctx(sessionId = "sess-1", cwd = home): any {
	return { sessionManager: { getSessionId: () => sessionId, getCwd: () => cwd } };
}

function call(tool: Tool, params: Record<string, unknown>, sessionId = "sess-1"): Promise<any> {
	return tool.execute("call-1", params, undefined, undefined, ctx(sessionId));
}

async function waitFor(predicate: () => boolean, message = "timed out"): Promise<void> {
	const deadline = Date.now() + 600;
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
		const result = await call(tools.get("bash_background")!, { command: "exec sleep 60" });
		const elapsed = Date.now() - before;
		expect(result.isError).toBeUndefined();
		const match = result.content[0].text.match(/^job (\S+) started \(pid (\d+)\)$/m);
		expect(match).not.toBeNull();
		pids.push(Number(match![2]));
		const dir = jobDir("sess-1", match![1]);
		expect(elapsed).toBeLessThan(1000);
		for (const file of ["cmd", "pid", "log"]) expect(existsSync(join(dir, file))).toBe(true);
		expect(existsSync(join(dir, "exit"))).toBe(false);
		expect(() => process.kill(Number(match![2]), 0)).not.toThrow();
		expect(result.content[0].text).toContain(`log ${join(dir, "log")}`);
		expect(result.content[0].text).toContain(`job_output id=${match![1]} for status`);
		expect(result.details).toEqual({ id: match![1], pid: Number(match![2]), logPath: join(dir, "log") });
		expect(join(dir, "log").startsWith(join(home, ".cache", "pi-jobs") + sep)).toBe(true);
	});

	it("R9 a missing cwd is an error and leaves no job dir", async () => {
		const { tools } = loadTools();
		const cwd = join(home, "no-such-cwd");
		const result = await call(tools.get("bash_background")!, { command: "printf ok", cwd });
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain(cwd);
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
		expect(() => readJob({ sessionId: "sess-1", id: "corrupt" })).toThrow(/corrupt/);
		expect(readFileSync(join(corrupt.dir, "exit"), "utf8")).toBe("oops\n");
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
		expect(await call(tool, { id: "tail-job", tail: 5000 }).then((r) => r.details.tail)).toBe(1000);
		const bad = await call(tool, { id: "tail-job", tail: 1.5 });
		expect(bad.isError).toBe(true);
		expect(bad.content[0].text).toContain("tail must be an integer");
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
		const ids = await reportFinishedJobs({ sessionId: "sess-2", send: async (text) => { sent.push(text); } });
		expect(ids).toEqual([started.id]);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatch(new RegExp(`^\\[job done\\] ${started.id} exit=0 \\(\\d`));
		expect(sent[0]).toContain(`log=${started.logPath}`);
		expect(sent[0].split("\n").slice(1)).toEqual(Array.from({ length: 20 }, (_, i) => `line${10 + i}`));
		expect(existsSync(join(started.dir, "reported"))).toBe(true);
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

	it("R4b a failed send removes the marker so the next report retries", async () => {
		const fixture = fixtureJob("retry-session", "retry-1", "hello\n", "0");
		await expect(reportFinishedJobs({ sessionId: "retry-session", send: async () => { throw new Error("send failed"); } })).rejects.toThrow("send failed");
		expect(existsSync(join(fixture.dir, "reported"))).toBe(false);
		const sent: string[] = [];
		expect(await reportFinishedJobs({ sessionId: "retry-session", send: async (text) => { sent.push(text); } })).toEqual(["retry-1"]);
		expect(sent).toHaveLength(1);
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
		expect(existsSync(blocked.dir)).toBe(true);
		expect(outcome.report.jobsDropped).toEqual([old1.dir, old2.dir]);
		expect(outcome.report.problems.some((p) => p.includes(blocked.dir))).toBe(true);
		expect(formatReport(outcome.report)).toContain("job dirs dropped (2):");
		expect(formatReport(outcome.report)).toContain("~/.cache/pi-jobs/old-session/old-1");
		expect(describePassRemovals(outcome.report)).toContain("dropped 2 job dir(s)");
		expect(summarizeReport(outcome.report)).toContain("2 job dirs dropped");
	});
});

describe("surface and helpers", () => {
	it("R11 registers exactly two tools with the approved parameters", () => {
		const { tools } = loadTools();
		expect([...tools.keys()].sort()).toEqual(["bash_background", "job_output"]);
		expect(Object.keys(tools.get("bash_background")!.parameters.properties)).toEqual(["command", "cwd"]);
		expect(Object.keys(tools.get("job_output")!.parameters.properties)).toEqual(["id", "tail"]);
		expect(tools.get("bash_background")!.description).toContain("two minutes");
		expect(tools.get("bash_background")!.promptGuidelines!.join(" ")).toContain("`bash`");
	});

	it("formats the four duration bands", () => {
		expect(formatDuration(400)).toBe("0.4s");
		expect(formatDuration(12_400)).toBe("12s");
		expect(formatDuration(63_400)).toBe("1m 3s");
		expect(formatDuration(2 * 3_600_000 + 5 * 60_000)).toBe("2h 5m");
		expect(formatDuration(-5)).toBe("0.0s");
	});
});
