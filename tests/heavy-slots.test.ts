/**
 * Tests for bin/heavy and bin/heavy_slot.py, the machine-wide heavy-job core tokens
 * (WO-2026-079 for the lock; WO-heavy-usage-log for the log; WO-heavy-sharing for tokens).
 *
 * Rows of WO-2026-079:
 *   1. one core serialises two runs; the second names the holder
 *   2. SIGKILL of the holder frees its tokens at once
 *   3. a nested call under HEAVY_SLOT_HELD does not wait
 *   4. exit status and stdout pass through
 * Rows of WO-heavy-usage-log: "usage row N". Rows of WO-heavy-sharing § Acceptance rows, stage 1:
 * "sharing row N".
 *
 * Each test sets HOME to a fresh temp dir, so lock and log files under ~/.cache never
 * touch the real machine-wide ones. A row that needs a job's own cgroup scope starts the
 * job from outside heavy.slice (heavytest.slice), so bin/heavy makes the job a scope.
 */
import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";

const BIN = join(import.meta.dir, "..", "bin");
const HEAVY = join(BIN, "heavy");
const USER_RUNTIME = `/run/user/${process.getuid?.() ?? 0}`;
const SYSTEMD_RUN = Bun.which("systemd-run") ?? "/usr/bin/systemd-run";
const TIMEOUT = 30_000;
const MB = 1024 * 1024;

let home: string;
let slotDir: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "heavy-test-"));
	slotDir = join(home, ".cache", "heavy-slots");
	makeTokens(slotDir, 8); // the fixture bin/setup gives a box: a take never creates a token file (#65)
});

/** The token files bin/setup creates for `n` cores. */
function makeTokens(dir: string, n: number) {
	mkdirSync(dir, { recursive: true });
	for (let i = 0; i < n; i++) writeFileSync(join(dir, `core-${i}.lock`), "");
}

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

/** A hermetic env: HOME is the test's temp dir; extra vars override the inherited ones. */
function hermeticEnv(extra: Record<string, string>): Record<string, string> {
	const env: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home };
	delete env.HEAVY_SLOT_HELD;
	delete env.HEAVY_CORES;
	delete env.HEAVY_CORES_HELD;
	delete env.HEAVY_SLOTS;
	// The test preload points XDG_RUNTIME_DIR at a temp dir, which hides the user bus that bin/heavy's systemd-run needs.
	env.XDG_RUNTIME_DIR = USER_RUNTIME;
	Object.assign(env, extra);
	return env;
}

/** Spawn `heavy -- <args>` with a hermetic env; extra vars override the inherited ones. */
function heavy(args: string[], extra: Record<string, string> = {}) {
	return Bun.spawn(["python3", "-I", HEAVY, "--", ...args], {
		env: hermeticEnv(extra),
		stdout: "pipe",
		stderr: "pipe",
	});
}

/** As `heavy`, from outside heavy.slice, so the job gets a scope of its own. */
function heavyOwnScope(args: string[], extra: Record<string, string> = {}) {
	return Bun.spawn(
		[SYSTEMD_RUN, "--user", "--scope", "--quiet", "--slice=heavytest.slice", "--", "python3", "-I", HEAVY, "--", ...args],
		{ env: hermeticEnv(extra), stdout: "pipe", stderr: "pipe" },
	);
}

async function waitFor(cond: () => boolean, timeoutMs = 10_000): Promise<void> {
	const end = Date.now() + timeoutMs;
	while (!cond()) {
		if (Date.now() > end) throw new Error("waitFor timed out");
		await Bun.sleep(50);
	}
}

/** Read up to the first newline, leaving the rest of the stream unread. */
async function readFirstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let buf = "";
	while (!buf.includes("\n")) {
		const { value, done } = await reader.read();
		if (done) break;
		buf += decoder.decode(value, { stream: true });
	}
	reader.releaseLock();
	return buf.split("\n")[0];
}

const jobsDir = () => join(slotDir, "jobs");
/** The month file a usage line goes to now, as _usage_path names it (UTC). */
const usagePath = () => join(slotDir, `usage-${new Date().toISOString().slice(0, 7)}.jsonl`);
/** The usage month files, newest first: the order the stage-4 reader reads them in. */
const usageFiles = () =>
	existsSync(slotDir)
		? readdirSync(slotDir)
				.filter((f) => /^usage-\d{4}-\d{2}\.jsonl$/.test(f))
				.sort()
				.reverse()
		: [];
/** Published job records only; `.tmp-job-<pid>.lock` is the in-flight staging name. */
const jobFiles = () =>
	existsSync(jobsDir()) ? readdirSync(jobsDir()).filter((f) => /^job-\d+\.lock$/.test(f)) : [];
/** The info of the first job file that has one. */
const jobInfo = (): { pid: number; cgroup: string | null; kind: string; command: string[]; entered: number; start: number } =>
	JSON.parse(readFileSync(join(jobsDir(), jobFiles()[0]), "utf8"));
const jobInfoWritten = () => jobFiles().some((f) => readFileSync(join(jobsDir(), f), "utf8") !== "");

/** The usage log's lines, parsed: each month file newest first, each file's lines in order. */
function usageRecords(): Record<string, unknown>[] {
	return usageFiles().flatMap((f) =>
		readFileSync(join(slotDir, f), "utf8")
			.split("\n")
			.filter((l) => l !== "")
			.map((l) => JSON.parse(l)),
	);
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** SIGKILL a test-owned pid. A holder that printed no pid leaves 0, and kill(0) signals the whole process group. */
function killIfLive(pid: number): void {
	if (!(pid > 0)) return;
	try {
		process.kill(pid, "SIGKILL");
	} catch {
		// already gone
	}
}

/** Run Python (stdlib heavy_slot importable) in this suite's cgroup, hermetic env; resolves with its result. */
async function py(code: string, extra: Record<string, string> = {}) {
	const run = Bun.spawn(["python3", "-I", "-c", `import sys\nsys.path.insert(0, ${JSON.stringify(BIN)})\nimport heavy_slot as h\n${code}`], {
		env: hermeticEnv(extra),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, status] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
	return { out, err, status };
}

/**
 * A job in its own process that holds tokens through `slot()` and obeys commands on stdin:
 * `widen`, `narrow` and `quit`. It prints `held <HEAVY_CORES_HELD> <CARGO_BUILD_JOBS> <RUST_TEST_THREADS>`
 * once admitted, then one line per command.
 */
class Driver {
	private reader: ReadableStreamDefaultReader<Uint8Array>;
	private buf = "";
	private proc: ReturnType<typeof Bun.spawn>;
	constructor(extra: Record<string, string>, opts?: { reportWaiting?: boolean }) {
		const code = [
			"import sys, os, subprocess",
			`sys.path.insert(0, ${JSON.stringify(BIN)})`,
			"import heavy_slot as h",
			...(opts?.reportWaiting
				? [
						"_real_reg = h._register_waiter",
						"def _reg_and_signal(pid):",
						"    fd = _real_reg(pid)",
						'    print("waiting", flush=True)',
						"    return fd",
						"h._register_waiter = _reg_and_signal",
					]
				: []),
			'with h.slot(["driver"]):',
			'    print("held", os.environ["HEAVY_CORES_HELD"], os.environ["CARGO_BUILD_JOBS"], os.environ["RUST_TEST_THREADS"], flush=True)',
			"    for line in sys.stdin:",
			"        cmd = line.strip()",
			'        if cmd == "widen": print("widen", str(h.widen()).lower(), flush=True)',
			'        elif cmd == "yield": print("yield", str(h.yield_one()).lower(), flush=True)',
			'        elif cmd == "waiters": print("waiters", h._live_waiters(), flush=True)',
			'        elif cmd == "narrow": h.narrow(); print("narrow", flush=True)',
			'        elif cmd == "child": print("child", subprocess.run(["sh", "-c", "echo $HEAVY_CORES_HELD $CARGO_BUILD_JOBS $RUST_TEST_THREADS"], capture_output=True, text=True).stdout.strip(), flush=True)',
			'        elif cmd == "quit": break',
		].join("\n");
		this.proc = Bun.spawn(["python3", "-I", "-c", code], { env: hermeticEnv(extra), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
		this.reader = (this.proc.stdout as ReadableStream<Uint8Array>).getReader();
	}
	private pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
	/** The next output line, or null when none arrives within `ms`. */
	async line(ms = 10_000): Promise<string | null> {
		const decoder = new TextDecoder();
		const end = Date.now() + ms;
		while (!this.buf.includes("\n")) {
			const left = end - Date.now();
			if (left <= 0) return null;
			// One read stays in flight across timeouts, so a late chunk is never dropped.
			this.pending ??= this.reader.read();
			const next = await Promise.race([this.pending, Bun.sleep(left).then(() => null)]);
			if (next === null) return null;
			this.pending = null;
			if (next.done) break;
			this.buf += decoder.decode(next.value, { stream: true });
		}
		const i = this.buf.indexOf("\n");
		const line = this.buf.slice(0, i);
		this.buf = this.buf.slice(i + 1);
		return line;
	}
	async send(cmd: string): Promise<string | null> {
		(this.proc.stdin as import("bun").FileSink).write(cmd + "\n");
		(this.proc.stdin as import("bun").FileSink).flush();
		return this.line();
	}
	async quit() {
		(this.proc.stdin as import("bun").FileSink).write("quit\n");
		(this.proc.stdin as import("bun").FileSink).end();
		await this.proc.exited;
	}
}

describe("bin/heavy", () => {
	it("the job fixtures ignore an unpublished .tmp-job staging record", () => {
		mkdirSync(jobsDir(), { recursive: true });
		writeFileSync(join(jobsDir(), ".tmp-job-999998.lock"), '{"pid":999998}');
		expect(jobInfoWritten()).toBe(false);
		writeFileSync(join(jobsDir(), "job-999999.lock"), '{"pid":999999}');
		expect(jobInfoWritten()).toBe(true);
		expect(jobInfo().pid).toBe(999999);
	});

	it(
		"row 1: one core serialises two runs, and the second names the holder",
		async () => {
			const t0 = Date.now();
			const first = heavy(["sleep", "2"], { HEAVY_CORES: "1" });
			await waitFor(jobInfoWritten);
			const second = heavy(["sleep", "2"], { HEAVY_CORES: "1" });

			expect(await first.exited).toBe(0);
			expect(await second.exited).toBe(0);
			expect(Date.now() - t0).toBeGreaterThanOrEqual(4000);

			const err = await new Response(second.stderr).text();
			expect(err).toContain("heavy: waiting for a core out of 1, longest holder pid");
			expect(err).toContain("sleep 2");
		},
		TIMEOUT,
	);

	it(
		"row 2: SIGKILL of the holder frees its tokens at once",
		async () => {
			// exec makes the printed pid the sleep itself, so the test can reap it.
			const holder = heavy(["sh", "-c", "echo $$; exec sleep 60"], { HEAVY_CORES: "1" });
			const childPid = Number(await readFirstLine(holder.stdout));
			try {
				await waitFor(jobInfoWritten);
				const holderPid = jobInfo().pid;
				process.kill(holderPid, "SIGKILL");
				await holder.exited;

				const t0 = Date.now();
				const next = heavy(["true"], { HEAVY_CORES: "1" });
				expect(await next.exited).toBe(0);
				expect(Date.now() - t0).toBeLessThan(5000);
			} finally {
				killIfLive(childPid);
			}
		},
		TIMEOUT,
	);

	it("the holder cleanup never signals the process group for a missing pid", () => {
		const sent: [number, string | number][] = [];
		const spy = spyOn(process, "kill").mockImplementation(((pid: number, signal?: string | number) => {
			sent.push([pid, signal ?? 0]);
			return true;
		}) as typeof process.kill);
		try {
			killIfLive(0); // the holder printed no pid: Number("") is 0
			killIfLive(-1);
			killIfLive(Number.NaN);
			expect(sent).toEqual([]);
			killIfLive(4242);
			expect(sent).toEqual([[4242, "SIGKILL"]]);
		} finally {
			spy.mockRestore();
		}
	});

	it(
		"row 3: a nested call under HEAVY_SLOT_HELD does not wait",
		async () => {
			const holder = heavy(["sleep", "5"], { HEAVY_CORES: "1" });
			let holderDone = false;
			holder.exited.then(() => {
				holderDone = true;
			});
			await waitFor(jobInfoWritten);

			const nested = heavy(["echo", "nested"], { HEAVY_SLOT_HELD: "0", HEAVY_CORES: "1" });
			expect(await nested.exited).toBe(0);
			expect(holderDone).toBe(false);
			expect(await new Response(nested.stdout).text()).toBe("nested\n");

			expect(await holder.exited).toBe(0);
		},
		TIMEOUT,
	);

	it(
		"row 4: exit status and stdout pass through",
		async () => {
			const run = heavy(["sh", "-c", "echo out; exit 7"], { HEAVY_CORES: "1" });
			const out = await new Response(run.stdout).text();
			const err = await new Response(run.stderr).text();
			expect(await run.exited).toBe(7);
			expect(out).toBe("out\n");
			expect(err).toBe("");
		},
		TIMEOUT,
	);

	it(
		"HEAVY_CORES unset refuses the run, naming the variable, and runs nothing (owner ruling 2026-12-15, #58)",
		async () => {
			const marker = join(home, "ran");
			const run = heavy(["touch", marker]);
			expect(await run.exited).not.toBe(0);
			expect(await new Response(run.stderr).text()).toContain("HEAVY_CORES is unset");
			expect(existsSync(marker)).toBe(false);
		},
		TIMEOUT,
	);

	// Owner ruling 2026-12-15 (#63): a malformed HEAVY_SLOT_HELD is refused; a valid index nests.
	for (const [label, value] of [
		["a non-integer", "bogus"],
		["an empty value", ""],
		["a negative index", "-1"],
		["an index at the core count", "8"],
	] as const) {
		it(
			`HEAVY_SLOT_HELD of ${label} refuses the run, naming the variable, and runs nothing (#63)`,
			async () => {
				const marker = join(home, "ran");
				const run = heavy(["touch", marker], { HEAVY_SLOT_HELD: value, HEAVY_CORES: "8" });
				expect(await run.exited).not.toBe(0);
				expect(await new Response(run.stderr).text()).toContain("HEAVY_SLOT_HELD must be a token index below HEAVY_CORES=8");
				expect(existsSync(marker)).toBe(false);
			},
			TIMEOUT,
		);
	}

	it(
		"HEAVY_SLOT_HELD at the top token index nests without waiting (#63 guard: the valid side stays presence-based)",
		async () => {
			const holder = heavy(["sleep", "3"], { HEAVY_CORES: "8" });
			await waitFor(jobInfoWritten);
			const nested = heavy(["echo", "nested"], { HEAVY_SLOT_HELD: "7", HEAVY_CORES: "8" });
			expect(await nested.exited).toBe(0);
			expect(await new Response(nested.stdout).text()).toBe("nested\n");
			expect(await holder.exited).toBe(0);
		},
		TIMEOUT,
	);

	// Usage-log rows (WO-heavy-usage-log); numbered apart from the rows above.
	it(
		"usage row 1 and sharing row 11: a run appends one line with every field, outcome ok",
		async () => {
			const run = heavy(["echo", "hi"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);

			const records = usageRecords();
			expect(records).toHaveLength(1);
			const rec = records[0];
			const fields = [
				"start", "waited_s", "held_s", "user_s", "sys_s", "mem_peak_bytes", "anon_peak_bytes",
				"load1", "pid", "cwd", "command", "kind", "cores_start", "cores_max", "jobs_at_start", "outcome",
			];
			expect(Object.keys(rec).sort()).toEqual([...fields].sort());
			expect(rec.outcome).toBe("ok");
			expect(rec.cores_start).toBe(1);
			expect(rec.cores_max).toBe(1);
			expect(rec.jobs_at_start).toBe(1);
			expect(typeof rec.anon_peak_bytes).toBe("number");
			expect(rec.kind).toMatch(/: echo$/);
			expect(rec.command).toEqual(["echo", "hi"]);
		},
		TIMEOUT,
	);

	it(
		"usage row 2: the child's CPU time is counted",
		async () => {
			// CPU time, not wall time: under load a wall-time loop gets less CPU than it runs for.
			const busy = "import time\nwhile time.process_time() < 0.3: pass";
			const run = heavy(["python3", "-c", busy], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);

			const [rec] = usageRecords();
			expect((rec.user_s as number) + (rec.sys_s as number)).toBeGreaterThanOrEqual(0.25);
		},
		TIMEOUT,
	);

	it(
		"usage row 7: an orphaned grandchild's CPU is counted",
		async () => {
			// The job waits for the orphan's marker file, so the orphan's CPU falls inside the slot.
			const busy = "python3 -c 'import time\nwhile time.process_time() < 0.4: pass'";
			// `((…) &)`: the inner subshell is orphaned at once, so sh never reaps the busy loop.
			const script = `((${busy}; touch "$HOME/orphan-done") &); until [ -f "$HOME/orphan-done" ]; do sleep 0.05; done`;
			const run = heavy(["sh", "-c", script], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);

			const [rec] = usageRecords();
			expect((rec.user_s as number) + (rec.sys_s as number)).toBeGreaterThanOrEqual(0.35);
		},
		TIMEOUT,
	);

	it(
		"usage row 8: the job's peak memory is logged",
		async () => {
			const alloc = "b = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(b), 4096): b[i] = 1";
			const run = heavy(["python3", "-c", alloc], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);

			const [rec] = usageRecords();
			expect(rec.mem_peak_bytes as number).toBeGreaterThanOrEqual(200 * 1024 * 1024);
		},
		TIMEOUT,
	);

	it(
		"usage row 3: a run that waited on a held core logs waited_s",
		async () => {
			const holder = heavy(["sleep", "1.5"], { HEAVY_CORES: "1" });
			await waitFor(jobInfoWritten);
			const waiter = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await holder.exited).toBe(0);
			expect(await waiter.exited).toBe(0);

			const rec = usageRecords().find((r) => JSON.stringify(r.command) === '["true"]');
			expect(rec).toBeDefined();
			expect(rec!.waited_s as number).toBeGreaterThanOrEqual(1);
		},
		TIMEOUT,
	);

	it(
		"usage row 4: a nested run under HEAVY_SLOT_HELD logs no line",
		async () => {
			// The outer job's child runs bin/heavy nested; only the outer job's line exists.
			const outer = heavy(["python3", "-I", HEAVY, "--", "true"], { HEAVY_CORES: "1" });
			expect(await outer.exited).toBe(0);

			const records = usageRecords();
			expect(records).toHaveLength(1);
			expect(records[0].command).toEqual(["python3", "-I", HEAVY, "--", "true"]);
		},
		TIMEOUT,
	);

	it(
		"usage row 5: a raising body logs outcome raised and the exception reaches the caller",
		async () => {
			const r = await py(
				['try:', '    with h.slot(["boom"]):', '        raise ValueError("boom")', 'except ValueError as e:', '    print("reached", e)'].join("\n"),
				{ HEAVY_CORES: "1" },
			);
			expect(r.status).toBe(0);
			expect(r.out).toBe("reached boom\n");

			const [rec] = usageRecords();
			expect(rec.outcome).toBe("raised");
		},
		TIMEOUT,
	);

	it(
		"usage row 9: a slot holder outside heavy.slice is refused, naming its cgroup",
		async () => {
			const r = await py('h._job_cgroup(read=lambda: "0::/user.slice/elsewhere.scope\\n")');
			expect(r.status).not.toBe(0);
			expect(r.err).toContain("elsewhere.scope");
		},
		TIMEOUT,
	);

	it(
		"usage row 6: an unwritable log fails the run and names the path",
		async () => {
			// A directory where this month's file belongs makes the append fail.
			mkdirSync(usagePath(), { recursive: true });
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).not.toBe(0);
			expect(await new Response(run.stderr).text()).toContain(usagePath());
		},
		TIMEOUT,
	);

	// Owner ruling 2026-12-15 (#80): a failed usage write keeps the command's status, else it fails the run.
	it(
		"a failed usage write keeps a non-zero command status and prints the write error (#80)",
		async () => {
			mkdirSync(usagePath(), { recursive: true });
			const run = heavy(["sh", "-c", "exit 7"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(7);
			expect(await new Response(run.stderr).text()).toContain(`heavy: usage log not written: `);
		},
		TIMEOUT,
	);

	it(
		"a failed usage write with a zero command status exits 1 and prints the write error (#80)",
		async () => {
			mkdirSync(usagePath(), { recursive: true });
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(1);
			expect(await new Response(run.stderr).text()).toContain("heavy: usage log not written: ");
		},
		TIMEOUT,
	);

	it(
		"a failed usage write does not mask a raised body exception (#80)",
		async () => {
			mkdirSync(usagePath(), { recursive: true });
			const r = await py(
				['try:', '    with h.slot(["boom"]):', '        raise ValueError("boom")', 'except ValueError as e:', '    print("reached", e)'].join("\n"),
				{ HEAVY_CORES: "1" },
			);
			expect(r.status).toBe(0);
			expect(r.out).toBe("reached boom\n");
			expect(r.err).toContain("heavy: usage log not written: ");
		},
		TIMEOUT,
	);

	it(
		"a failed usage write does not replace a body's non-zero SystemExit (#80)",
		async () => {
			mkdirSync(usagePath(), { recursive: true });
			const r = await py('with h.slot(["x"]):\n    raise SystemExit(7)', { HEAVY_CORES: "1" });
			expect(r.status).toBe(7);
			expect(r.err).toContain("heavy: usage log not written: ");
		},
		TIMEOUT,
	);

	// Owner ruling 2026-12-15 (#77): the usage log is one file per UTC month, and the
	// pre-monthly usage.jsonl moves to the month of its last line.
	it(
		"usage month: a run writes its line to usage-<UTC month>.jsonl, not usage.jsonl",
		async () => {
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			const r = await py("print(h._usage_path(), end='')", { HEAVY_CORES: "1" });
			expect(r.out).toBe(usagePath());
			expect(existsSync(join(slotDir, "usage.jsonl"))).toBe(false);
			expect(usageRecords()).toHaveLength(1);
		},
		TIMEOUT,
	);

	it(
		"usage month: usage.jsonl moves to the month of its last line, and its lines stay in order",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const legacy = join(slotDir, "usage.jsonl");
			const body =
				[
					JSON.stringify({ start: Date.UTC(2000, 0, 5) / 1000, outcome: "ok" }),
					JSON.stringify({ start: Date.UTC(2001, 0, 15, 12) / 1000, outcome: "ok" }),
				].join("\n") + "\n";
			writeFileSync(legacy, body);
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(existsSync(legacy)).toBe(false);
			expect(readFileSync(join(slotDir, "usage-2001-01.jsonl"), "utf8")).toBe(body);
			expect(usageRecords()).toHaveLength(3);
		},
		TIMEOUT,
	);

	it(
		"usage month: an empty usage.jsonl takes the current month",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const legacy = join(slotDir, "usage.jsonl");
			writeFileSync(legacy, "");
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(existsSync(legacy)).toBe(false);
			expect(usageFiles()).toEqual([basename(usagePath())]);
			expect(usageRecords()).toHaveLength(1);
		},
		TIMEOUT,
	);

	it(
		"usage month: both existing: the legacy lines are appended after the month file's lines, and usage.jsonl is gone",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const legacy = join(slotDir, "usage.jsonl");
			const target = join(slotDir, "usage-2001-01.jsonl");
			const body = JSON.stringify({ start: Date.UTC(2001, 0, 15) / 1000, outcome: "ok" }) + "\n";
			writeFileSync(legacy, body);
			writeFileSync(target, "kept\n");
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(existsSync(legacy)).toBe(false);
			expect(readFileSync(target, "utf8")).toBe("kept\n" + body);
		},
		TIMEOUT,
	);

	it(
		"usage month: a leftover usage.jsonl.retiring-* from a crashed retire is folded first",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const leftover = join(slotDir, "usage.jsonl.retiring-99999");
			const body = JSON.stringify({ start: Date.UTC(2001, 0, 15) / 1000, outcome: "ok" }) + "\n";
			writeFileSync(leftover, body);
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(existsSync(leftover)).toBe(false);
			expect(readFileSync(join(slotDir, "usage-2001-01.jsonl"), "utf8")).toBe(body);
			expect(usageRecords()).toHaveLength(2);
		},
		TIMEOUT,
	);

	it(
		"usage month: a leftover whose lines the month file already holds (a crash after fsync) adds none",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const lineA = JSON.stringify({ start: Date.UTC(2001, 0, 15) / 1000, outcome: "ok", pid: 1 });
			const lineB = JSON.stringify({ start: Date.UTC(2001, 0, 16) / 1000, outcome: "ok", pid: 2 });
			const month = join(slotDir, "usage-2001-01.jsonl");
			writeFileSync(month, `${lineA}\n${lineB}\n`);
			writeFileSync(join(slotDir, "usage.jsonl.retiring-99999"), `${lineA}\n${lineB}\n`);
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(existsSync(join(slotDir, "usage.jsonl.retiring-99999"))).toBe(false);
			expect(readFileSync(month, "utf8")).toBe(`${lineA}\n${lineB}\n`);
		},
		TIMEOUT,
	);

	it(
		"usage month: a month file that ends mid-line gets a newline before a folded leftover's lines",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const lineA = JSON.stringify({ start: Date.UTC(2001, 0, 15) / 1000, outcome: "ok", pid: 1 });
			const month = join(slotDir, "usage-2001-01.jsonl");
			writeFileSync(month, '{"start": 9');
			writeFileSync(join(slotDir, "usage.jsonl.retiring-99999"), `${lineA}\n`);
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(0);
			expect(readFileSync(month, "utf8")).toBe(`{"start": 9\n${lineA}\n`);
		},
		TIMEOUT,
	);

	it(
		"usage month: a usage.jsonl whose last line is not JSON fails the run, naming the file",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const legacy = join(slotDir, "usage.jsonl");
			writeFileSync(legacy, "not json\n");
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(1);
			expect(await new Response(run.stderr).text()).toContain(legacy);
			expect(readFileSync(legacy, "utf8")).toBe("not json\n");
		},
		TIMEOUT,
	);

	it(
		"usage month: a usage.jsonl whose last line has no start fails the run, naming the file",
		async () => {
			mkdirSync(slotDir, { recursive: true });
			const legacy = join(slotDir, "usage.jsonl");
			writeFileSync(legacy, "{}\n");
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			expect(await run.exited).toBe(1);
			expect(await new Response(run.stderr).text()).toContain(legacy);
			expect(existsSync(legacy)).toBe(true);
		},
		TIMEOUT,
	);
});

describe("core tokens and the fair share (WO-heavy-sharing)", () => {
	it(
		"sharing row 1: a lone job under HEAVY_CORES=4 holds 4 tokens and its children see 4",
		async () => {
			const job = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await job.line()).toBe("held 4 4 4");
			} finally {
				await job.quit();
			}
			expect(usageRecords()[0].cores_start).toBe(4);
		},
		TIMEOUT,
	);

	it(
		"sharing row 2: a second job starts with 1 token when the first holds all 4, and 2 once the first returns 2",
		async () => {
			const a = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await a.line()).toBe("held 4 4 4");
				// One token back: the waiting job starts with that one.
				const b = new Driver({ HEAVY_CORES: "4" });
				try {
					expect(await b.line(1500)).toBeNull();
					expect(await a.send("narrow")).toBe("narrow");
					expect(await b.line()).toBe("held 1 1 1");
				} finally {
					await b.quit();
				}
				// Two tokens back: a job starting now takes its share of 2.
				expect(await a.send("widen")).toBe("widen true");
				expect(await a.send("narrow")).toBe("narrow");
				expect(await a.send("narrow")).toBe("narrow");
				const c = new Driver({ HEAVY_CORES: "4" });
				try {
					expect(await c.line()).toBe("held 2 2 2");
				} finally {
					await c.quit();
				}
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"sharing row 3: widen() grants up to the share and refuses past it",
		async () => {
			const a = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await a.line()).toBe("held 4 4 4");
				expect(await a.send("narrow")).toBe("narrow");
				expect(await a.send("narrow")).toBe("narrow");
				const b = new Driver({ HEAVY_CORES: "4" });
				try {
					expect(await b.line()).toBe("held 2 2 2"); // two jobs on 4 cores: a share of 2 each
					expect(await a.send("narrow")).toBe("narrow"); // a holds 1; one token is free
					expect(await b.send("widen")).toBe("widen false"); // b is at its share, though a token is free
					expect(await a.send("widen")).toBe("widen true"); // a is below its share
					expect(await a.send("widen")).toBe("widen false"); // at the share, and nothing is free
				} finally {
					await b.quit();
				}
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"sharing row 4: narrow() frees a token that a waiting job then takes",
		async () => {
			const a = new Driver({ HEAVY_CORES: "2" });
			try {
				expect(await a.line()).toBe("held 2 2 2");
				const b = new Driver({ HEAVY_CORES: "2" });
				try {
					expect(await b.line(1500)).toBeNull();
					expect(await a.send("narrow")).toBe("narrow");
					expect(await b.line()).toBe("held 1 1 1");
				} finally {
					await b.quit();
				}
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"sharing row 12: a child spawned after narrow() or widen() inherits the share the job holds then (#76)",
		async () => {
			const a = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await a.line()).toBe("held 4 4 4");
				expect(await a.send("narrow")).toBe("narrow");
				expect(await a.send("narrow")).toBe("narrow");
				expect(await a.send("child")).toBe("child 2 2 2"); // the start share is 4; this job holds 2
				expect(await a.send("widen")).toBe("widen true");
				expect(await a.send("child")).toBe("child 3 3 3");
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"narrow() refuses to release a job's last token",
		async () => {
			const r = await py('with h.slot(["x"]):\n    h.narrow()', { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain("last core token");
		},
		TIMEOUT,
	);

	it(
		"widen() outside a slot() raises",
		async () => {
			const r = await py("h.widen()");
			expect(r.status).not.toBe(0);
			expect(r.err).toContain("widen() needs a slot()");
		},
		TIMEOUT,
	);

	it(
		"a slot() whose job record is gone at exit still releases its token",
		async () => {
			const code = [
				"import os",
				"try:",
				'    with h.slot(["x"]):',
				"        os.unlink(h._job_path(os.getpid()))",
				"except FileNotFoundError as e:",
				'    print("raised", type(e).__name__)',
				"token = h._take_token(1)",
				'print("free", token is not None)',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim().split("\n")).toEqual(["raised FileNotFoundError", "free True"]);
		},
		TIMEOUT,
	);

	it(
		"a child forked inside slot() does not keep the tokens after the job ends",
		async () => {
			// The child signals after fork() returns there (its after_in_child handler has
			// closed the inherited token fds), then blocks so it outlives the job.
			const code = [
				"import os",
				"ready_r, ready_w = os.pipe()",
				"r, w = os.pipe()",
				'with h.slot(["x"]):',
				"    pid = os.fork()",
				"    if pid == 0:",
				"        os.close(ready_r)",
				"        os.close(w)",
				'        os.write(ready_w, b"1")',
				"        os.close(ready_w)",
				"        os.read(r, 1)",
				"        os._exit(0)",
				"    os.close(ready_w)",
				"    os.close(r)",
				'    assert os.read(ready_r, 1) == b"1"',
				"    os.close(ready_r)",
				"token = h._take_token(1)",
				'print("free", token is not None, flush=True)',
				"os.close(w)",
				"os.waitpid(pid, 0)",
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("free True");
		},
		TIMEOUT,
	);

	it(
		"a forked child that leaves slot() leaves the parent's job record and usage line alone",
		async () => {
			// The child returns out of the block normally, so slot()'s teardown runs in it, then exits.
			const code = [
				"import os",
				"me = os.getpid()",
				"child = None",
				"def run():",
				"    global child",
				'    with h.slot(["x"]):',
				"        child = os.fork()",
				"        if child == 0:",
				"            return",
				"        os.waitpid(child, 0)",
				'        print("record", os.path.exists(h._job_path(me)), flush=True)',
				"run()",
				"if os.getpid() != me:",
				"    os._exit(0)",
				'print("usage", sum(1 for _ in open(h._usage_path())), flush=True)',
				'print("free", h._take_token(1) is not None, flush=True)',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.out.trim().split("\n")).toEqual(["record True", "usage 1", "free True"]);
			expect(r.status).toBe(0);
		},
		TIMEOUT,
	);
});

describe("job_kind (WO-heavy-sharing § Mechanism 5)", () => {
	it(
		"sharing row 5: one kind across worktrees and test names; cargo subcommands differ; programs are covered",
		async () => {
			const git = (cwd: string, ...args: string[]) => {
				const r = Bun.spawnSync(["git", "-C", cwd, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
				if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
			};
			const main = join(home, "widgets-main");
			const other = join(home, "widgets-other");
			mkdirSync(main, { recursive: true });
			git(main, "init", "-q");
			git(main, "remote", "add", "origin", "https://example.com/acme/widgets.git");
			git(main, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x");
			git(main, "worktree", "add", "-q", other);
			const nowhere = join(home, "not-a-repo");
			mkdirSync(nowhere);
			// No origin: the main checkout's directory names the repo, from a worktree too.
			const bare = join(home, "gadgets");
			const bareWt = join(home, "gadgets-wt");
			mkdirSync(bare, { recursive: true });
			git(bare, "init", "-q");
			git(bare, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x");
			git(bare, "worktree", "add", "-q", bareWt);
			const sub = join(other, "deep", "er");
			mkdirSync(sub, { recursive: true });

			const cases: [string[], string][] = [
				[["tests/run_tests.py", "alpha"], main],
				[[join(other, "tests/run_tests.py"), "--jobs", "2", "beta/gamma"], other],
				[["python3", "tests/run_tests.py", "--list"], other],
				[["env", "-u", "CARGO_TARGET_DIR", "TFD_SEAL=1", "python3", "scripts/ratchet.py"], main],
				[["/home/x/.cargo/bin/cargo", "build", "-p", "codegen"], main],
				[["cargo", "+nightly", "clippy", "--workspace"], other],
				[["cargo", "test", "-q", "--target-dir", "/tmp/a"], other],
				[["bun", "test", "tests/a.test.ts", "-t", "name"], main],
				[["bun", "test", "--parallel=3"], other],
				[["python3", "-c", "print(1)"], main],
				[["ls", "-l", "/tmp"], nowhere],
				[["make"], bare],
				[["make"], bareWt],
				[["make"], sub],
			];
			const r = await py(
				`import json\nprint(json.dumps([h.job_kind(argv, cwd) for argv, cwd in json.loads(${JSON.stringify(JSON.stringify(cases))})]))`,
			);
			expect(r.status).toBe(0);
			expect(JSON.parse(r.out)).toEqual([
				"widgets: run_tests.py",
				"widgets: run_tests.py",
				"widgets: run_tests.py",
				"widgets: ratchet.py",
				"widgets: cargo build",
				"widgets: cargo clippy",
				"widgets: cargo test",
				"widgets: bun test",
				"widgets: bun test",
				"widgets: python3 -c",
				"(no repo): ls",
				"gadgets: make",
				"gadgets: make",
				"widgets: make",
			]);
			// job_kind runs no process: the slot path spawns nothing (tfd tests/test_heavy_slot_harness.py).
			const spawns = await py(
				`import json, sys\nseen = []\nsys.addaudithook(lambda e, a: seen.append(e) if e in ("subprocess.Popen", "os.posix_spawn", "os.exec", "os.spawn", "os.system") else None)\nfor argv, cwd in json.loads(${JSON.stringify(JSON.stringify(cases))}): h.job_kind(argv, cwd)\nprint(json.dumps(seen))`,
			);
			expect(spawns.status).toBe(0);
			expect(JSON.parse(spawns.out)).toEqual([]);
		},
		TIMEOUT,
	);
});

describe("process memory and reaping (WO-heavy-sharing § Mechanism 6, 7)", () => {
	it(
		"sharing row 6: anon_peak_bytes counts process memory and not page cache",
		async () => {
			// Held ~2.5 s so the 1 s sampler sees it.
			const alloc = "import time\nb = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(b), 4096): b[i] = 1\ntime.sleep(2.5)";
			// On disk (not the tmpfs temp dir), and dropped from the page cache, so the job's read is what charges it.
			const bigDir = mkdtempSync("/var/tmp/heavy-test-big-");
			const big = join(bigDir, "big.bin");
			const prepare = `import os\nfd = os.open(${JSON.stringify(big)}, os.O_WRONLY | os.O_CREAT)\nos.write(fd, bytes(200 * 1024 * 1024))\nos.fsync(fd)\nos.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)`;
			expect((await py(prepare)).status).toBe(0);
			const read = `import time\nwith open(${JSON.stringify(big)}, "rb") as f:\n    while f.read(1 << 20): pass\ntime.sleep(2.5)`;

			expect(await heavyOwnScope(["python3", "-c", alloc], { HEAVY_CORES: "1" }).exited).toBe(0);
			expect(await heavyOwnScope(["python3", "-c", read], { HEAVY_CORES: "1" }).exited).toBe(0);

			rmSync(bigDir, { recursive: true, force: true });

			const [allocRec, readRec] = usageRecords();
			expect(allocRec.anon_peak_bytes as number).toBeGreaterThanOrEqual(200 * MB);
			// memory.peak counts the page cache the read filled; anon does not.
			expect(readRec.mem_peak_bytes as number).toBeGreaterThanOrEqual(150 * MB);
			expect(readRec.anon_peak_bytes as number).toBeLessThan(50 * MB);
		},
		TIMEOUT,
	);

	it(
		"sharing row 7: a SIGKILLed job's scope is reaped by the next slot(), grandchild included",
		async () => {
			const job = heavyOwnScope(["sh", "-c", "sleep 300 & echo $!; wait"], { HEAVY_CORES: "2" });
			const sleeper = Number(await readFirstLine(job.stdout));
			try {
				await waitFor(jobInfoWritten);
				const info = jobInfo();
				expect(info.cgroup).toContain("/heavy.slice/");
				process.kill(info.pid, "SIGKILL");
				await job.exited;
				expect(alive(sleeper)).toBe(true);

				const next = heavy(["true"], { HEAVY_CORES: "2" });
				expect(await next.exited).toBe(0);
				await waitFor(() => !alive(sleeper), 5000);

				const reaped = usageRecords().filter((r) => r.outcome === "reaped");
				expect(reaped).toHaveLength(1);
				expect(reaped[0].killed_pids as number[]).toContain(sleeper);
				expect(reaped[0].pid).toBe(info.pid);
				expect(reaped[0].start).toBe(info.entered);
				expect(reaped[0].waited_s).toBe(info.start - info.entered);
				expect(Number.isInteger(reaped[0].mem_peak_bytes)).toBe(true);
			} finally {
				killIfLive(sleeper);
			}
		},
		TIMEOUT,
	);

	it(
		"sharing row 8: a scope whose job lock is held is not reaped, even beside a dead job's file",
		async () => {
			const job = heavyOwnScope(["sh", "-c", "sleep 300 & echo $!; wait"], { HEAVY_CORES: "2" });
			const sleeper = Number(await readFirstLine(job.stdout));
			try {
				await waitFor(jobInfoWritten);
				const live = jobInfo();
				// A dead job's file naming the live job's scope: nothing holds its lock.
				writeFileSync(
					join(jobsDir(), "job-999999.lock"),
					JSON.stringify({ pid: 999999, kind: "x: dead", command: ["dead"], cwd: home, entered: 0, start: 0, cgroup: live.cgroup }),
				);

				// The live job holds both of its 2 tokens, so the next job runs on a third.
				const next = heavy(["true"], { HEAVY_CORES: "3" });
				expect(await next.exited).toBe(0);

				expect(existsSync(join(jobsDir(), "job-999999.lock"))).toBe(false); // the dead file is swept
				expect(alive(sleeper)).toBe(true);
				expect(alive(live.pid)).toBe(true);
				expect(usageRecords().filter((r) => r.outcome === "reaped")).toHaveLength(0);
			} finally {
				killIfLive(sleeper);
				await job.exited;
			}
		},
		TIMEOUT,
	);

	it(
		"sharing row 9: outcome is exit 1 for SystemExit(1), ok for SystemExit(0) and a normal exit, raised for ValueError",
		async () => {
			for (const body of ["raise SystemExit(1)", "raise SystemExit(0)", "pass", "raise ValueError('x')"]) {
				const r = await py(`try:\n    with h.slot(["x"]):\n        ${body}\nexcept BaseException:\n    pass`, { HEAVY_CORES: "1" });
				expect(r.status).toBe(0);
			}
			expect(usageRecords().map((r) => r.outcome)).toEqual(["exit 1", "ok", "ok", "raised"]);
		},
		TIMEOUT,
	);

	it(
		"sharing row 10: an unreadable memory.stat raises, naming the path",
		async () => {
			const scope = join(home, "fake-scope");
			mkdirSync(scope);
			writeFileSync(join(scope, "cpu.stat"), "user_usec 0\nsystem_usec 0\n");
			writeFileSync(join(scope, "memory.peak"), "0\n");
			const r = await py(`h._job_cgroup = lambda read=None: ${JSON.stringify(scope)}\nwith h.slot(["x"]):\n    pass`, { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain(join(scope, "memory.stat"));
		},
		TIMEOUT,
	);

	it(
		"a dead job record without its entered time fails hard, naming the file",
		async () => {
			mkdirSync(jobsDir(), { recursive: true });
			const path = join(jobsDir(), "job-999999.lock");
			writeFileSync(path, JSON.stringify({ pid: 999999, kind: "x: dead", command: ["dead"], cwd: home, start: 0, cgroup: null }));
			const r = await py("h._live_jobs(None)", { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain(path);
		},
		TIMEOUT,
	);

	// Owner ruling 2026-12-15 (#67): a damaged job record fails hard, naming the file.
	it(
		"a dead job record that is empty fails hard, naming the file and how to clear it (#67)",
		async () => {
			mkdirSync(jobsDir(), { recursive: true });
			const path = join(jobsDir(), "job-999999.lock");
			writeFileSync(path, "");
			const r = await py("h._live_jobs(None)", { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain(path);
			expect(r.err).toContain("Remove the file");
			expect(existsSync(path)).toBe(true);
		},
		TIMEOUT,
	);

	it(
		"a dead job record that does not parse fails hard, naming the file (#67)",
		async () => {
			mkdirSync(jobsDir(), { recursive: true });
			const path = join(jobsDir(), "job-999999.lock");
			writeFileSync(path, '{"pid": 999999, "kind"');
			const r = await py("h._live_jobs(None)", { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain(path);
		},
		TIMEOUT,
	);

	it(
		"a dead job record missing a field _reap reads fails hard, naming the field and the file (#67)",
		async () => {
			mkdirSync(jobsDir(), { recursive: true });
			const path = join(jobsDir(), "job-999999.lock");
			writeFileSync(path, JSON.stringify({ pid: 999999, command: ["dead"], cwd: home, entered: 0, start: 0, cgroup: null }));
			const r = await py("h._live_jobs(None)", { HEAVY_CORES: "1" });
			expect(r.status).not.toBe(0);
			expect(r.err).toContain(path);
			expect(r.err).toContain("'kind'");
		},
		TIMEOUT,
	);

	it(
		"a live job record that is still empty is not an error: its holder is between lock and write (#67 guard)",
		async () => {
			const code = [
				"import fcntl, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"fd = os.open(h._job_path(os.getpid()), os.O_RDWR | os.O_CREAT, 0o644)",
				"fcntl.flock(fd, fcntl.LOCK_EX)",
				'print("live", [j["pid"] for j in h._live_jobs(None)], flush=True)',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toMatch(/^live \[\d+\]$/);
		},
		TIMEOUT,
	);

	it(
		"a starting job is not probed as an empty dead record between open and flock",
		async () => {
			const code = [
				"import fcntl, os, threading",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"opened = threading.Event()",
				"proceed = threading.Event()",
				"real_flock = fcntl.flock",
				"def coordinated_flock(fd, flags):",
				"    if flags == fcntl.LOCK_EX and not opened.is_set():",
				"        opened.set()",
				"        assert proceed.wait(5), 'timed out waiting for probe thread'",
				"    return real_flock(fd, flags)",
				"fcntl.flock = coordinated_flock",
				"result = []",
				"def probe():",
				"    assert opened.wait(5), 'timed out waiting for _register open'",
				"    try:",
				"        result.append(('ok', len(h._live_jobs(None))))",
				"    except Exception as e:",
				"        result.append(('err', str(e)))",
				"    finally:",
				"        proceed.set()",
				"t = threading.Thread(target=probe)",
				"t.start()",
				'info = {"pid": os.getpid(), "kind": "k", "command": ["c"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"fd = h._register(info)",
				"t.join(5)",
				"assert not t.is_alive(), 'probe thread did not finish'",
				"fcntl.flock = real_flock",
				"assert os.path.exists(h._job_path(os.getpid())), 'published live record vanished'",
				"os.close(fd)",
				"print(result, flush=True)",
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out).not.toContain("is empty");
			expect(r.out).toContain("('ok'");
		},
		TIMEOUT,
	);

	it(
		"_register() waits out a prober holding a dead job file of the same pid so the prober cannot unlink the new record (#96)",
		async () => {
			const code = [
				"import fcntl, json, os, threading",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"pid = os.getpid()",
				"path = h._job_path(pid)",
				'old_fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)',
				"fcntl.flock(old_fd, fcntl.LOCK_EX)",
				'os.write(old_fd, b"old")',
				'info = {"pid": pid, "kind": "k", "command": ["new"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"waiting_on_old = threading.Event()",
				"real_flock = fcntl.flock",
				"def spy_flock(fd, flags):",
				"    if flags == fcntl.LOCK_EX and os.fstat(fd).st_ino == os.fstat(old_fd).st_ino:",
				"        waiting_on_old.set()",
				"    return real_flock(fd, flags)",
				"fcntl.flock = spy_flock",
				"done = []",
				"def register():",
				"    done.append(h._register(info))",
				"t = threading.Thread(target=register)",
				"t.start()",
				"assert waiting_on_old.wait(5), 'expected _register to wait on prober lock'",
				"os.unlink(path)",
				"os.close(old_fd)",
				"t.join(5)",
				"assert not t.is_alive(), 'register thread did not finish'",
				"fcntl.flock = real_flock",
				"assert len(done) == 1",
				"try:",
				"    assert os.path.exists(path)",
				"    assert open(path).read() == json.dumps(info)",
				'    assert not [f for f in os.listdir(h._jobs_dir()) if f.startswith(".tmp-")]',
				"finally:",
				"    os.unlink(path)",
				"    os.close(done[0])",
				'print("same-pid-prober-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("same-pid-prober-ok");
		},
		TIMEOUT,
	);

	it(
		"an interrupt as os.replace() returns unlinks the published job record while the lock is still held and propagates the interrupt (#96)",
		async () => {
			const code = [
				"import fcntl, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"pid = os.getpid()",
				"path = h._job_path(pid)",
				'info = {"pid": pid, "kind": "k", "command": ["c"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": "/sys/fs/cgroup/heavy.slice/fake"}',
				"real_replace = os.replace",
				"real_unlink = os.unlink",
				"locked_at_unlink = []",
				"def interrupt_after_replace(src, dst):",
				"    real_replace(src, dst)",
				"    raise KeyboardInterrupt()",
				"def spy_unlink(target):",
				"    if target == path:",
				"        probe_fd = os.open(path, os.O_RDWR)",
				"        try:",
				"            fcntl.flock(probe_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)",
				"            locked_at_unlink.append(False)",
				"        except BlockingIOError:",
				"            locked_at_unlink.append(True)",
				"        finally:",
				"            os.close(probe_fd)",
				"    return real_unlink(target)",
				"os.replace = interrupt_after_replace",
				"os.unlink = spy_unlink",
				"try:",
				"    try:",
				"        h._register(info)",
				"        raise AssertionError('expected KeyboardInterrupt')",
				"    except KeyboardInterrupt:",
				"        pass",
				"finally:",
				"    os.replace = real_replace",
				"    os.unlink = real_unlink",
				"assert locked_at_unlink == [True], locked_at_unlink",
				"assert not os.path.exists(path), 'published job file remained after post-replace interrupt'",
				"assert not [f for f in os.listdir(h._jobs_dir()) if f.startswith('.tmp-')]",
				"assert h._live_jobs(None) == []",
				'print("post-publish-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("post-publish-ok");
		},
		TIMEOUT,
	);

	it(
		"_register() reclaims a stale staging file of its own pid before O_EXCL create (#96)",
		async () => {
			const code = [
				"import json, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"pid = os.getpid()",
				"tmp = h._tmp_job_path(pid)",
				'open(tmp, "w").write("stale-stage")',
				'info = {"pid": pid, "kind": "k", "command": ["fresh"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"fd = h._register(info)",
				"path = h._job_path(pid)",
				"try:",
				"    assert os.path.exists(path)",
				"    assert open(path).read() == json.dumps(info)",
				"    assert not os.path.exists(tmp)",
				"finally:",
				"    os.unlink(path)",
				"    os.close(fd)",
				'print("stale-stage-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("stale-stage-ok");
		},
		TIMEOUT,
	);

	it(
		"_live_jobs() reclaims a killed writer's staging file while leaving a live writer's unlocked staging file untouched (#96)",
		async () => {
			// 1. Live unlocked stage: a live PID's .tmp-job-<pid>.lock (between open and flock) must survive _live_jobs().
			const liveCode = [
				"import os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"tmp = h._tmp_job_path(os.getpid())",
				"fd = os.open(tmp, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o644)",
				"try:",
				"    assert h._live_jobs(None) == []",
				"    assert os.path.exists(tmp), 'live unlocked staging file was swept'",
				"finally:",
				"    os.unlink(tmp)",
				"    os.close(fd)",
				'print("live-stage-ok")',
			].join("\n");
			const liveRes = await py(liveCode, { HEAVY_CORES: "1" });
			expect(liveRes.status).toBe(0);
			expect(liveRes.out.trim()).toBe("live-stage-ok");

			// 2. Killed staging writer (after open, and after flock+write): _live_jobs() reclaims .tmp-job-<pid>.lock immediately.
			for (const stage of ["open", "write"] as const) {
				const body = [
					`import fcntl, os, sys`,
					`sys.path.insert(0, ${JSON.stringify(BIN)})`,
					`import heavy_slot as h`,
					`os.makedirs(h._jobs_dir(), exist_ok=True)`,
					`tmp = h._tmp_job_path(os.getpid())`,
					`fd = os.open(tmp, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o644)`,
					...(stage === "write" ? [`fcntl.flock(fd, fcntl.LOCK_EX)`, `os.write(fd, b'{"partial":true}')`] : []),
					`print(tmp, flush=True)`,
					`sys.stdin.readline()`,
				].join("\n");
				const proc = Bun.spawn(["python3", "-I", "-c", body], {
					env: hermeticEnv({ HEAVY_CORES: "1" }),
					stdin: "pipe",
					stdout: "pipe",
					stderr: "pipe",
				});
				const tmpPath = await readFirstLine(proc.stdout);
				expect(existsSync(tmpPath)).toBe(true);
				process.kill(proc.pid, "SIGKILL");
				await proc.exited;

				const sweep = await py("assert h._live_jobs(None) == []\nprint('swept')", { HEAVY_CORES: "1" });
				expect(sweep.status).toBe(0);
				expect(sweep.out.trim()).toBe("swept");
				expect(existsSync(tmpPath)).toBe(false);
			}

			// 3. Combined _probe_lock states on a dead-PID stage: "held" (another prober holds its lock) is left
			//    alone, and "gone" (unlinked between listdir and _probe_lock) is skipped without crashing.
			const probeStatesCode = [
				"import fcntl, os, subprocess",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				'child = subprocess.Popen(["true"])',
				"child.wait()",
				"dead_pid = child.pid",
				"assert h._pid_dead(dead_pid)",
				"# (a) held: another fd holds LOCK_EX on the dead-PID stage -> _probe_lock returns 'held' -> not unlinked.",
				"held_tmp = h._tmp_job_path(dead_pid)",
				"hfd = os.open(held_tmp, os.O_RDWR | os.O_CREAT, 0o644)",
				"fcntl.flock(hfd, fcntl.LOCK_EX)",
				"try:",
				"    assert h._live_jobs(None) == []",
				"    assert os.path.exists(held_tmp), 'held stage file must not be unlinked'",
				"finally:",
				"    os.unlink(held_tmp)",
				"    os.close(hfd)",
				"# (b) gone: dead-PID stage unlinked between listdir and _probe_lock -> skipped cleanly.",
				"gone_tmp = h._tmp_job_path(dead_pid)",
				'open(gone_tmp, "w").close()',
				"real_probe = h._probe_lock",
				"def vanish_before_probe(path):",
				"    if path == gone_tmp and os.path.exists(path):",
				"        os.unlink(path)",
				"    return real_probe(path)",
				"h._probe_lock = vanish_before_probe",
				"try:",
				"    assert h._live_jobs(None) == []",
				"finally:",
				"    h._probe_lock = real_probe",
				'print("probe-states-ok")',
			].join("\n");
			const statesRes = await py(probeStatesCode, { HEAVY_CORES: "1" });
			expect(statesRes.status).toBe(0);
			expect(statesRes.out.trim()).toBe("probe-states-ok");
		},
		TIMEOUT,
	);

	it(
		"a job record written over a longer leftover holds exactly the new record (#67)",
		async () => {
			const code = [
				"import json, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"path = h._job_path(os.getpid())",
				'open(path, "w").write("x" * 4000)',
				'info = {"pid": os.getpid(), "kind": "k", "command": ["c"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"h._register(info)",
				'print(open(path).read() == json.dumps(info), flush=True)',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("True");
		},
		TIMEOUT,
	);

	it(
		"a failed write leaves the record it would replace in place, so no empty record is left (#67)",
		async () => {
			const code = [
				"import json, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"path = h._job_path(os.getpid())",
				"old = json.dumps({'pid': 1})",
				'open(path, "w").write(old)',
				'info = {"pid": os.getpid(), "kind": "k", "command": ["c"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"real_write = os.write",
				'def failing_write(fd, data): raise OSError("disk full")',
				"os.write = failing_write",
				"try:",
				"    h._register(info)",
				"except OSError as e:",
				'    print("raised", e, flush=True)',
				"os.write = real_write",
				"print(open(path).read() == old, flush=True)",
				"assert not [f for f in os.listdir(h._jobs_dir()) if f.startswith('.tmp-')]",
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim().split("\n")).toEqual(["raised disk full", "True"]);
		},
		TIMEOUT,
	);

	it(
		"a short write fails the registration, naming the file (#67)",
		async () => {
			const code = [
				"import json, os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"path = h._job_path(os.getpid())",
				'info = {"pid": os.getpid(), "kind": "k", "command": ["c"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": None}',
				"real_write = os.write",
				"os.write = lambda fd, data: real_write(fd, data[:5])",
				"try:",
				"    h._register(info)",
				"except RuntimeError as e:",
				'    print("raised", str(e).split(":")[0], path in str(e), flush=True)',
				"assert not [f for f in os.listdir(h._jobs_dir()) if f.startswith('.tmp-')]",
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("raised heavy True");
		},
		TIMEOUT,
	);

	it(
		"with no cgroup file (macOS) tokens work and the memory fields are null",
		async () => {
			const r = await py('h._job_cgroup = lambda read=None: None\nwith h.slot(["x"]):\n    pass', { HEAVY_CORES: "3" });
			expect(r.status).toBe(0);
			const [rec] = usageRecords();
			expect(rec.cores_start).toBe(3);
			expect([rec.anon_peak_bytes, rec.mem_peak_bytes, rec.user_s, rec.sys_s]).toEqual([null, null, null, null]);
		},
		TIMEOUT,
	);
});

describe("core token files (#65, owner ruling 2026-12-15)", () => {
	it(
		"a missing token file refuses the run by its path and the fix, and the take does not create it",
		async () => {
			rmSync(join(slotDir, "core-0.lock"));
			const run = heavy(["true"], { HEAVY_CORES: "1" });
			const [err, status] = await Promise.all([new Response(run.stderr).text(), run.exited]);
			expect(status).not.toBe(0);
			expect(err).toContain(join(slotDir, "core-0.lock"));
			expect(err).toContain("bin/setup");
			expect(existsSync(join(slotDir, "core-0.lock"))).toBe(false);
			expect(usageRecords()).toEqual([]);
		},
		TIMEOUT,
	);

	it(
		"a token file missing for a later index refuses the run and is not created",
		async () => {
			rmSync(join(slotDir, "core-1.lock"));
			const run = heavy(["true"], { HEAVY_CORES: "2" });
			const [err, status] = await Promise.all([new Response(run.stderr).text(), run.exited]);
			expect(status).not.toBe(0);
			expect(err).toContain(join(slotDir, "core-1.lock"));
			expect(existsSync(join(slotDir, "core-1.lock"))).toBe(false);
		},
		TIMEOUT,
	);

	it(
		"the setup step creates one token file per HEAVY_CORES index and nothing more",
		async () => {
			rmSync(slotDir, { recursive: true, force: true });
			const r = await py("h.create_core_tokens()", { HEAVY_CORES: "3" });
			expect(r.status).toBe(0);
			expect(["core-0.lock", "core-1.lock", "core-2.lock"].map((f) => existsSync(join(slotDir, f)))).toEqual([true, true, true]);
			expect(existsSync(join(slotDir, "core-3.lock"))).toBe(false);
		},
		TIMEOUT,
	);
});

describe("the wait line (#75, owner ruling 2026-12-15)", () => {
	/** A waiter under a simulated clock: a token held from outside slot() is released once the clock reaches `releaseAt`. */
	const waitUnder = (releaseAt: number) =>
		py(
			[
				"import os",
				"clock = [1000.0]",
				"held = [h._take_token(1)[1]]",
				"h.time.time = lambda: clock[0]",
				"def fake_sleep(s):",
				"    clock[0] += s",
				`    if clock[0] >= ${releaseAt} and held:`,
				"        os.close(held.pop())",
				"h.time.sleep = fake_sleep",
				"with h.slot(['x'], report_every=60):",
				"    pass",
			].join("\n"),
			{ HEAVY_CORES: "1" },
		);

	it(
		"the first wait line prints at the first refusal, not after report_every",
		async () => {
			const r = await waitUnder(1005); // released 5 simulated seconds in, before the first 60 s report
			expect(r.status).toBe(0);
			const lines = r.err.trim().split("\n");
			expect(lines).toHaveLength(1);
			expect(lines[0]).toContain("waited 0s");
		},
		TIMEOUT,
	);

	it(
		"every wait line carries the waiter's elapsed seconds",
		async () => {
			const r = await waitUnder(1125); // refusals at 0 s, then each 60 s
			expect(r.status).toBe(0);
			const waited = r.err
				.trim()
				.split("\n")
				.map((l) => /, waited (\d+)s$/.exec(l)?.[1]);
			expect(waited).toEqual(["0", "60", "120"]);
		},
		TIMEOUT,
	);
});

describe("the child dies with its wrapper (#79, owner ruling 2026-12-15)", () => {
	it(
		"SIGKILL of the wrapper kills its direct child, which holds the pipe",
		async () => {
			const wrapper = heavy(["sh", "-c", "echo $$; exec sleep 60"], { HEAVY_CORES: "1" });
			const childPid = Number(await readFirstLine(wrapper.stdout));
			// A refused wrapper prints no pid; kill(0) would signal this test's own process group.
			expect(childPid).toBeGreaterThan(0);
			try {
				process.kill(wrapper.pid, "SIGKILL");
				await wrapper.exited;
				// The child holds the stdout pipe, so the stream ends only once the child is dead.
				const reader = wrapper.stdout.getReader();
				while (!(await reader.read()).done) {
					// drain to end of stream
				}
			} finally {
				killIfLive(childPid); // the pid this test started
			}
		},
		TIMEOUT,
	);

	it(
		"a child whose wrapper is not its parent SIGKILLs itself before it runs",
		async () => {
			// The race branch: a wrapper that died before the signal was armed leaves a child with no parent to signal it.
			const r = await py(
				[
					"import importlib.machinery, importlib.util, subprocess",
					`loader = importlib.machinery.SourceFileLoader("heavy_bin", ${JSON.stringify(HEAVY)})`,
					'spec = importlib.util.spec_from_loader("heavy_bin", loader)',
					"mod = importlib.util.module_from_spec(spec)",
					"loader.exec_module(mod)",
					'p = subprocess.Popen(["sh", "-c", "echo ran"], stdout=subprocess.PIPE, preexec_fn=lambda: mod._die_with_wrapper(1))',
					"out = p.communicate()[0]",
					'print("rc", p.returncode, "out", out.decode().strip())',
				].join("\n"),
			);
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("rc -9 out");
		},
		TIMEOUT,
	);
});

describe("cooperative yielding (owner ruling 2026-12-22)", () => {
	it(
		"a lone holder yields down to an even split when a waiter arrives, and the waiter is admitted",
		async () => {
			const a = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await a.line()).toBe("held 4 4 4");
				// Start a second job while all 4 cores are held: it registers a waiter lock.
				const b = new Driver({ HEAVY_CORES: "4" }, { reportWaiting: true });
				try {
					expect(await b.line()).toBe("waiting");
					// While a waiter exists, widen() refuses and yield_one() releases down to floor(4/2) = 2.
					expect(await a.send("widen")).toBe("widen false");
					expect(await a.send("yield")).toBe("yield true");
					// b wakes and takes the freed core, then a yields one more to reach 2/2.
					expect(await b.line()).toBe("held 1 1 1");
					expect(await a.send("yield")).toBe("yield true");
					expect(await a.send("yield")).toBe("yield false");
					expect(await a.send("child")).toBe("child 2 2 2");
					expect(await b.send("widen")).toBe("widen true");
					expect(await b.send("widen")).toBe("widen false");
					expect(await b.send("child")).toBe("child 2 2 2");
				} finally {
					await b.quit();
				}
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"uneven divides: _fair_target math for 8 cores (3/3/2, 5th waiter) and live 4-core 3-job convergence",
		async () => {
			// Pure math checks + live 3-job convergence on 4 cores (2/1/1) and 3rd-waiter check on 4 cores (2/2 + waiter -> 1/2/1).
			const r = await py(
				[
					"assert h._fair_target(8, 1, 0) == 8",
					"assert h._fair_target(8, 1, 1) == 4",
					"assert h._fair_target(8, 2, 0) == 4",
					"assert h._fair_target(8, 2, 1) == 2",
					"assert h._fair_target(8, 3, 0) == 3",
					"assert h._fair_target(8, 4, 1) == 1",
					"assert h._fair_target(8, 8, 1) == 1",
					'print("ok")',
				].join("\n"),
			);
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("ok");

			// Live 4-core uneven test: A holds 2, B holds 2, C waits -> A yields 1 so C starts, then neither A nor B yields below fair share.
			const a = new Driver({ HEAVY_CORES: "4" });
			try {
				expect(await a.line()).toBe("held 4 4 4");
				const b = new Driver({ HEAVY_CORES: "4" }, { reportWaiting: true });
				try {
					expect(await b.line()).toBe("waiting");
					expect(await a.send("yield")).toBe("yield true");
					expect(await b.line()).toBe("held 1 1 1");
					expect(await a.send("yield")).toBe("yield true");
					expect(await b.send("widen")).toBe("widen true");
					// Now A=2, B=2. C arrives -> waiters=1, floor(4/3)=1, so A yields 1 to admit C.
					const c = new Driver({ HEAVY_CORES: "4" }, { reportWaiting: true });
					try {
						expect(await c.line()).toBe("waiting");
						expect(await a.send("yield")).toBe("yield true");
						expect(await c.line()).toBe("held 1 1 1");
						// Waiter cleared: running=3, waiters=0 -> ceil(4/3)=2. B stays at 2 (no oscillation), A & C stay at 1 (no free core).
						expect(await b.send("yield")).toBe("yield false");
						expect(await a.send("yield")).toBe("yield false");
					} finally {
						await c.quit();
					}
				} finally {
					await b.quit();
				}
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"a dead waiter's lock file is reaped and never forces holders to yield",
		async () => {
			const a = new Driver({ HEAVY_CORES: "2" });
			try {
				expect(await a.line()).toBe("held 2 2 2");
				const waiter = heavy(["true"], { HEAVY_CORES: "2" });
				// The first wait line prints only after _register_waiter() holds wait-<pid>.lock.
				expect(await readFirstLine(waiter.stderr)).toContain("waiting for a core");
				process.kill(waiter.pid, "SIGKILL");
				await waiter.exited;
				expect(await a.send("yield")).toBe("yield false");
				expect(readdirSync(join(slotDir, "waiters")).filter((f) => f.endsWith(".lock"))).toEqual([]);
			} finally {
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"strict waiter priority: waiter-order.lock covers registration, widen(), and start-share takes, and serializes races",
		async () => {
			// 1. Lock-scope proof (deterministic, zero sleeps): separate open file descriptions cannot
			//    LOCK_NB waiter-order.lock while _register_waiter (in _acquire) or _live_waiters/_take_token
			//    (in widen() and slot()'s extra-start-tokens loop) execute.
			const lockScopeCode = [
				"import fcntl, os",
				"def order_locked():",
				"    try:",
				"        fd = os.open(h._waiter_order_path(), os.O_RDWR)",
				"    except FileNotFoundError:",
				"        return False",
				"    try:",
				"        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)",
				"        return False",
				"    except BlockingIOError:",
				"        return True",
				"    finally:",
				"        os.close(fd)",
				"seen = []",
				"real_live = h._live_waiters",
				"real_take = h._take_token",
				"real_reg = h._register_waiter",
				"def wrap_live():",
				"    seen.append(('live', order_locked()))",
				"    return real_live()",
				"def wrap_take(cores):",
				"    seen.append(('take', order_locked()))",
				"    return real_take(cores)",
				"def wrap_reg(pid):",
				"    seen.append(('reg', order_locked()))",
				"    return real_reg(pid)",
				"h._live_waiters = wrap_live",
				"h._take_token = wrap_take",
				"h._register_waiter = wrap_reg",
				"# (a) slot() extra-start-token loop + widen() hold waiter-order.lock across live_waiters and take_token.",
				'with h.slot(["a"]):',
				"    h.narrow()",
				"    seen.clear()",
				"    assert h.widen() is True",
				"    assert seen == [('live', True), ('take', True)], seen",
				"# (b) slot() extra-start-token loop holds waiter-order.lock when taking its 2nd token.",
				"seen.clear()",
				'with h.slot(["b"]):',
				"    # First take is _acquire's fast path (outside order lock); 2nd take is the start-share loop.",
				"    assert ('live', True) in seen and ('take', True) in seen, seen",
				"# (c) _acquire() holds waiter-order.lock while calling _register_waiter().",
				"seen.clear()",
				"held = [real_take(2)[1], real_take(2)[1]]",
				"def fake_sleep(_s):",
				"    if held:",
				"        os.close(held.pop())",
				"h.time.sleep = fake_sleep",
				'with h.slot(["c"]):',
				"    assert ('reg', True) in seen, seen",
				"for fd in held:",
				"    os.close(fd)",
				'print("lock-scope-ok")',
			].join("\n");
			const scopeRes = await py(lockScopeCode, { HEAVY_CORES: "2" });
			expect(scopeRes.status).toBe(0);
			expect(scopeRes.out.trim()).toBe("lock-scope-ok");

			// 2. Two-process handshake: A holds 1 of 2 cores (1 free). Helper holds waiter-order.lock,
			//    registers wait-<pid>.lock, and releases waiter-order.lock while A issues widen().
			//    Part 1 pins the lock scope deterministically; this checks end-to-end refusal and leaves the free core unclaimed.
			const a = new Driver({ HEAVY_CORES: "2" });
			let helper: ReturnType<typeof Bun.spawn> | null = null;
			try {
				expect(await a.line()).toBe("held 2 2 2");
				expect(await a.send("narrow")).toBe("narrow");

				const helperCode = [
					`import os, sys`,
					`sys.path.insert(0, ${JSON.stringify(BIN)})`,
					`import heavy_slot as h`,
					`with h._waiter_order_lock():`,
					`    print("locked", flush=True)`,
					`    sys.stdin.readline()`,
					`    wfd = h._register_waiter(os.getpid())`,
					`print("registered", flush=True)`,
					`sys.stdin.readline()`,
					`h._unregister_waiter(os.getpid(), wfd)`,
				].join("\n");
				helper = Bun.spawn(["python3", "-I", "-c", helperCode], {
					env: { ...process.env, HOME: home, HEAVY_CORES: "2" },
					stdin: "pipe",
					stdout: "pipe",
					stderr: "pipe",
				});
				const reader = helper.stdout.getReader();
				const decoder = new TextDecoder();
				let buf = "";
				const nextLine = async () => {
					while (!buf.includes("\n")) {
						const { value, done } = await reader.read();
						if (done) throw new Error("helper exited early");
						buf += decoder.decode(value, { stream: true });
					}
					const idx = buf.indexOf("\n");
					const line = buf.slice(0, idx);
					buf = buf.slice(idx + 1);
					return line;
				};

				expect(await nextLine()).toBe("locked");
				const widenPromise = a.send("widen");
				helper.stdin.write("go\n");
				await helper.stdin.flush();
				expect(await nextLine()).toBe("registered");

				expect(await widenPromise).toBe("widen false");
				expect(await a.send("child")).toBe("child 1 1 1");

				const probe = await py('print(h._take_token(2) is not None)', { HEAVY_CORES: "2" });
				expect(probe.status).toBe(0);
				expect(probe.out.trim()).toBe("True");

				helper.stdin.write("done\n");
				await helper.stdin.flush();
				reader.releaseLock();
				expect(await helper.exited).toBe(0);
				helper = null;
			} finally {
				if (helper) {
					helper.kill("SIGKILL");
					await helper.exited;
				}
				await a.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"slot() stops at 1 token when another waiter is registered, leaving free cores for the waiter",
		async () => {
			const helperCode = [
				`import os, sys`,
				`sys.path.insert(0, ${JSON.stringify(BIN)})`,
				`import heavy_slot as h`,
				`with h._waiter_order_lock():`,
				`    wfd = h._register_waiter(os.getpid())`,
				`print("ready", flush=True)`,
				`sys.stdin.readline()`,
				`h._unregister_waiter(os.getpid(), wfd)`,
			].join("\n");
			const helper = Bun.spawn(["python3", "-I", "-c", helperCode], {
				env: { ...process.env, HOME: home, HEAVY_CORES: "4" },
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
			});
			try {
				expect(await readFirstLine(helper.stdout)).toBe("ready");
				const a = new Driver({ HEAVY_CORES: "4" });
				try {
					expect(await a.line()).toBe("held 1 1 1");
					helper.stdin.write("done\n");
					await helper.stdin.flush();
					expect(await helper.exited).toBe(0);
					// Once the waiter clears, A can widen.
					expect(await a.send("widen")).toBe("widen true");
				} finally {
					await a.quit();
				}
			} finally {
				if (helper.exitCode === null) {
					helper.kill("SIGKILL");
					await helper.exited;
				}
			}
		},
		TIMEOUT,
	);

	it(
		"yield_one() raises outside slot() and never releases the job's last token",
		async () => {
			const outside = await py("h.yield_one()");
			expect(outside.status).not.toBe(0);
			expect(outside.err).toContain("yield_one() needs a slot()");

			const a = new Driver({ HEAVY_CORES: "1" });
			let waiter: Driver | null = null;
			try {
				expect(await a.line()).toBe("held 1 1 1");
				waiter = new Driver({ HEAVY_CORES: "1" }, { reportWaiting: true });
				expect(await waiter.line()).toBe("waiting");
				expect(await a.send("yield")).toBe("yield false");
			} finally {
				// Release the lone core first so waiter can be admitted and process quit().
				await a.quit();
				if (waiter) await waiter.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"_probe_lock() ignores a departed waiter (before open or before flock) and re-probes a replacement inode so _live_jobs never reaps a live shared scope",
		async () => {
			const code = [
				"import fcntl, json, os",
				'with h.slot(["a"]):',
				"    # (a) Waiter unlinked between listdir and open -> gone (0 live waiters, keeps 4 tokens).",
				"    p = h._waiter_path(999999)",
				'    open(p, "w").close()',
				"    real_probe = h._probe_lock",
				"    def depart_before_open(path):",
				"        if path == p and os.path.exists(path):",
				"            os.unlink(path)",
				"        return real_probe(path)",
				"    h._probe_lock = depart_before_open",
				"    assert h._live_waiters() == 0",
				'    open(p, "w").close()',
				"    assert h.yield_one() is False",
				'    assert os.environ["HEAVY_CORES_HELD"] == "4"',
				"    h._probe_lock = real_probe",
				"    # (b) Waiter unlinked between open and flock (absent) -> re-probe hits FileNotFoundError -> gone.",
				'    open(p, "w").close()',
				"    real_flock = h.fcntl.flock",
				"    def depart_before_flock(fd, op):",
				"        if os.path.exists(p):",
				"            os.unlink(p)",
				"        return real_flock(fd, op)",
				"    h.fcntl.flock = depart_before_flock",
				"    assert h._live_waiters() == 0",
				"    h.fcntl.flock = real_flock",
				"# (c) Job file unlinked and replaced by a live holder (same PID, new locked inode) between open and flock.",
				"#     _probe_lock must re-probe the replacement inode as held so _live_jobs spares the shared scope.",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				'shared_scope = "/sys/fs/cgroup/heavy.slice/shared-scope"',
				'rec_live = json.dumps({"pid": 999001, "kind": "k", "command": ["live"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": shared_scope})',
				'rec_dead = json.dumps({"pid": 999002, "kind": "k", "command": ["dead"], "cwd": "/", "entered": 1.0, "start": 1.0, "cgroup": shared_scope})',
				"live_path = h._job_path(999001)",
				"dead_path = h._job_path(999002)",
				'open(live_path, "w").write(rec_live)',
				'open(dead_path, "w").write(rec_dead)',
				"new_fd = [None]",
				"reaped_scopes = []",
				"real_reap = h._reap",
				"def spy_reap(pid, info, own, live_scopes):",
				'    if info["cgroup"] not in live_scopes:',
				'        reaped_scopes.append((pid, info["cgroup"]))',
				"h._reap = spy_reap",
				"real_flock = h.fcntl.flock",
				"replaced = [False]",
				"def replace_before_flock(fd, op):",
				"    if not replaced[0] and os.path.exists(live_path) and os.fstat(fd).st_ino == os.stat(live_path).st_ino:",
				"        replaced[0] = True",
				"        os.unlink(live_path)",
				"        nfd = os.open(live_path, os.O_RDWR | os.O_CREAT, 0o644)",
				"        real_flock(nfd, fcntl.LOCK_EX)",
				"        os.write(nfd, rec_live.encode())",
				"        new_fd[0] = nfd",
				"    return real_flock(fd, op)",
				"h.fcntl.flock = replace_before_flock",
				"try:",
				"    live = h._live_jobs(None)",
				'    assert [j["pid"] for j in live] == [999001], live',
				"    assert reaped_scopes == [], reaped_scopes",
				"finally:",
				"    h.fcntl.flock = real_flock",
				"    h._reap = real_reap",
				"    if new_fd[0] is not None:",
				"        os.unlink(live_path)",
				"        os.close(new_fd[0])",
				'print("probe-reprobe-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "4" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("probe-reprobe-ok");
		},
		TIMEOUT,
	);

	it(
		"a child forked inside _waiter_order_lock() does not keep waiter-order.lock held after the context exits",
		async () => {
			const code = [
				"import fcntl, os",
				"r, w = os.pipe()",
				"with h._waiter_order_lock():",
				"    pid = os.fork()",
				"    if pid == 0:",
				"        os.close(w)",
				"        os.read(r, 1)",
				"        os._exit(0)",
				"    os.close(r)",
				"# Parent left _waiter_order_lock() while child is still alive holding the dup'd fd.",
				"fd = os.open(h._waiter_order_path(), os.O_RDWR)",
				"try:",
				"    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)",
				'    print("unlocked")',
				"finally:",
				"    os.close(fd)",
				"    os.close(w)",
				"    os.waitpid(pid, 0)",
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("unlocked");
		},
		TIMEOUT,
	);

	it(
		"waiter-file absence invariants: missing waiters/ dir and missing held waiter file raise instead of falling back",
		async () => {
			const code = [
				"import os",
				"# (a) _live_waiters() with missing waiters/ dir raises FileNotFoundError.",
				"try:",
				"    h._live_waiters()",
				'    raise AssertionError("expected FileNotFoundError for missing waiters dir")',
				"except FileNotFoundError:",
				"    pass",
				"# (b) _unregister_waiter() on an unlinked locked file raises FileNotFoundError and closes fd.",
				"pid = os.getpid()",
				"fd = h._register_waiter(pid)",
				"os.unlink(h._waiter_path(pid))",
				"try:",
				"    h._unregister_waiter(pid, fd)",
				'    raise AssertionError("expected FileNotFoundError for unlinked waiter file")',
				"except FileNotFoundError:",
				"    pass",
				"try:",
				"    os.fstat(fd)",
				'    raise AssertionError("expected fd to be closed")',
				"except OSError:",
				"    pass",
				"# (c) _live_waiters() reaper raises FileNotFoundError if a dead wait file vanishes before unlink.",
				"p = h._waiter_path(999997)",
				'open(p, "w").close()',
				"real_unlink = os.unlink",
				"def vanish_on_unlink(target):",
				"    if target == p:",
				"        raise FileNotFoundError(target)",
				"    return real_unlink(target)",
				"os.unlink = vanish_on_unlink",
				"try:",
				"    try:",
				"        h._live_waiters()",
				'        raise AssertionError("expected FileNotFoundError from dead waiter unlink")',
				"    except FileNotFoundError:",
				"        pass",
				"finally:",
				"    os.unlink = real_unlink",
				"    real_unlink(p)",
				'print("absence-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("absence-ok");
		},
		TIMEOUT,
	);

	it(
		"two waiters racing for one yielded token: exactly one is admitted and the other stays registered until the next yield",
		async () => {
			const a = new Driver({ HEAVY_CORES: "4" });
			let b: Driver | null = null;
			let c: Driver | null = null;
			try {
				expect(await a.line()).toBe("held 4 4 4");
				b = new Driver({ HEAVY_CORES: "4" }, { reportWaiting: true });
				c = new Driver({ HEAVY_CORES: "4" }, { reportWaiting: true });
				expect(await b.line()).toBe("waiting");
				expect(await c.line()).toBe("waiting");

				// Yield exactly one core: one waiter takes it, A keeps 3, no free token remains, and the other stays in waiters/.
				expect(await a.send("yield")).toBe("yield true");
				expect(await a.send("child")).toBe("child 3 3 3");
				const bLine = b.line();
				const cLine = c.line();
				const first = await Promise.race([
					bLine.then((line) => ({ who: "b" as const, line })),
					cLine.then((line) => ({ who: "c" as const, line })),
				]);
				expect(first.line).toBe("held 1 1 1");
				expect((await py("print(h._take_token(4) is None)", { HEAVY_CORES: "4" })).out.trim()).toBe("True");
				expect(await a.send("waiters")).toBe("waiters 1");

				// Yield a second core (A holds 3, running=2, waiters=1 -> floor(4/3)=1): the second waiter enters.
				expect(await a.send("yield")).toBe("yield true");
				expect(await a.send("child")).toBe("child 2 2 2");
				const secondLine = first.who === "b" ? await cLine : await bLine;
				expect(secondLine).toBe("held 1 1 1");
				expect(await a.send("waiters")).toBe("waiters 0");
			} finally {
				await a.quit();
				if (b) await b.quit();
				if (c) await c.quit();
			}
		},
		TIMEOUT,
	);

	it(
		"SIGKILL at each waiter step (holding order lock, holding both locks, created unlocked file) never blocks later admission",
		async () => {
			const spawnAndKill = async (body: string) => {
				const proc = Bun.spawn(["python3", "-I", "-c", body], {
					env: hermeticEnv({ HEAVY_CORES: "1" }),
					stdin: "pipe",
					stdout: "pipe",
					stderr: "pipe",
				});
				expect(await readFirstLine(proc.stdout)).toBe("ready");
				process.kill(proc.pid, "SIGKILL");
				await proc.exited;
			};

			// Step 1: SIGKILL while holding waiter-order.lock before registering a waiter file.
			await spawnAndKill(
				[
					`import sys; sys.path.insert(0, ${JSON.stringify(BIN)}); import heavy_slot as h`,
					`with h._waiter_order_lock():`,
					`    print("ready", flush=True)`,
					`    sys.stdin.readline()`,
				].join("\n"),
			);
			expect((await py('with h._waiter_order_lock(): print("acquired")', { HEAVY_CORES: "1" })).out.trim()).toBe("acquired");

			// Step 2: SIGKILL while holding both waiter-order.lock and wait-<pid>.lock.
			await spawnAndKill(
				[
					`import os, sys; sys.path.insert(0, ${JSON.stringify(BIN)}); import heavy_slot as h`,
					`with h._waiter_order_lock():`,
					`    wfd = h._register_waiter(os.getpid())`,
					`    print("ready", flush=True)`,
					`    sys.stdin.readline()`,
				].join("\n"),
			);
			const afterBoth = await py('with h.slot(["x"]): print(h._live_waiters())', { HEAVY_CORES: "1" });
			expect(afterBoth.status).toBe(0);
			expect(afterBoth.out.trim()).toBe("0");

			// Step 3: SIGKILL after creating wait-<pid>.lock before taking its flock.
			await spawnAndKill(
				[
					`import os, sys; sys.path.insert(0, ${JSON.stringify(BIN)}); import heavy_slot as h`,
					`os.makedirs(h._waiters_dir(), exist_ok=True)`,
					`fd = os.open(h._waiter_path(os.getpid()), os.O_RDWR | os.O_CREAT, 0o644)`,
					`print("ready", flush=True)`,
					`sys.stdin.readline()`,
				].join("\n"),
			);
			const afterUnlocked = await py('with h.slot(["y"]): print(h._live_waiters())', { HEAVY_CORES: "1" });
			expect(afterUnlocked.status).toBe(0);
			expect(afterUnlocked.out.trim()).toBe("0");
			expect(readdirSync(join(slotDir, "waiters")).filter((f) => f.endsWith(".lock"))).toEqual([]);
		},
		TIMEOUT,
	);

	it(
		"a waiter interrupted while waiting unregisters its wait file in finally so widen() is not blocked",
		async () => {
			const code = [
				"import os",
				"os.makedirs(h._jobs_dir(), exist_ok=True)",
				"os.makedirs(h._waiters_dir(), exist_ok=True)",
				"held = h._take_token(1)[1]",
				"def interrupt(_s):",
				"    assert h._live_waiters() == 1",
				"    raise KeyboardInterrupt()",
				"h.time.sleep = interrupt",
				"try:",
				"    try:",
				'        h._acquire(1, None, 60)',
				'        raise AssertionError("expected KeyboardInterrupt")',
				"    except KeyboardInterrupt:",
				"        pass",
				"    assert h._live_waiters() == 0",
				'    assert not [f for f in os.listdir(h._waiters_dir()) if f.endswith(".lock")]',
				"finally:",
				"    os.close(held)",
				'print("cleanup-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("cleanup-ok");
		},
		TIMEOUT,
	);

	it(
		"_register_waiter() retries when its wait file is unlinked between open and flock (_is_path recheck)",
		async () => {
			const code = [
				"import fcntl, os",
				"pid = os.getpid()",
				"path = h._waiter_path(pid)",
				"real_flock = fcntl.flock",
				"unlinked = [False]",
				"def unlink_once(fd, op):",
				"    if not unlinked[0]:",
				"        unlinked[0] = True",
				"        os.unlink(path)",
				"    return real_flock(fd, op)",
				"h.fcntl.flock = unlink_once",
				"wfd = h._register_waiter(pid)",
				"h.fcntl.flock = real_flock",
				"try:",
				"    assert unlinked[0] is True",
				"    assert h._live_waiters() == 1",
				"finally:",
				"    h._unregister_waiter(pid, wfd)",
				"assert h._live_waiters() == 0",
				'print("is-path-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "1" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("is-path-ok");
		},
		TIMEOUT,
	);

	it(
		"yield_one() decides under job.lock",
		async () => {
			const code = [
				"def probe():",
				"    assert h._JOB.lock.acquire(blocking=False) is False",
				"    return 1",
				'with h.slot(["a"]):',
				"    h._live_waiters = probe",
				"    assert h.yield_one() is True",
				'print("job-lock-ok")',
			].join("\n");
			const r = await py(code, { HEAVY_CORES: "4" });
			expect(r.status).toBe(0);
			expect(r.out.trim()).toBe("job-lock-ok");
		},
		TIMEOUT,
	);
});
