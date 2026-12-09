/**
 * Tests for bin/heavy, the machine-wide heavy-job slot (WO-2026-079).
 *
 * One test per row of the work order:
 *   1. one slot serialises two runs; the second names the holder
 *   2. SIGKILL of the holder frees the slot at once
 *   3. a nested call under HEAVY_SLOT_HELD does not wait
 *   4. exit status and stdout pass through
 *   5. HEAVY_SLOTS=2 lets two run at once
 *
 * Each test sets HOME to a fresh temp dir, so slot files under ~/.cache never
 * touch the real machine-wide slots.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const BIN = join(import.meta.dir, "..", "bin");
const HEAVY = join(BIN, "heavy");
const TIMEOUT = 30_000;

let home: string;
let slotDir: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "heavy-test-"));
	slotDir = join(home, ".cache", "heavy-slots");
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

/** A hermetic env: HOME is the test's temp dir; extra vars override the inherited ones. */
function hermeticEnv(extra: Record<string, string>): Record<string, string> {
	const env: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home };
	delete env.HEAVY_SLOT_HELD;
	delete env.HEAVY_SLOTS;
	// The test preload points XDG_RUNTIME_DIR at a temp dir, which hides the user bus that bin/heavy's systemd-run needs.
	env.XDG_RUNTIME_DIR = `/run/user/${process.getuid?.() ?? 0}`;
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

const infoPath = (i: number) => join(slotDir, `slot-${i}.info`);
const usagePath = () => join(slotDir, "usage.jsonl");

/** The usage log's lines, parsed; empty when the log does not exist. */
function usageRecords(): Record<string, unknown>[] {
	if (!existsSync(usagePath())) return [];
	return readFileSync(usagePath(), "utf8")
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => JSON.parse(l));
}

describe("bin/heavy", () => {
	it(
		"row 1: one slot serialises two runs, and the second names the holder",
		async () => {
			const t0 = Date.now();
			const first = heavy(["sleep", "2"], { HEAVY_SLOTS: "1" });
			await waitFor(() => existsSync(infoPath(0)));
			const second = heavy(["sleep", "2"], { HEAVY_SLOTS: "1" });

			expect(await first.exited).toBe(0);
			expect(await second.exited).toBe(0);
			expect(Date.now() - t0).toBeGreaterThanOrEqual(4000);

			const err = await new Response(second.stderr).text();
			expect(err).toContain("heavy: waiting for slot 0, held by pid");
			expect(err).toContain("sleep 2");
		},
		TIMEOUT,
	);

	it(
		"row 2: SIGKILL of the holder frees the slot at once",
		async () => {
			// exec makes the printed pid the sleep itself, so the test can reap it.
			const holder = heavy(["sh", "-c", "echo $$; exec sleep 60"], { HEAVY_SLOTS: "1" });
			const childPid = Number(await readFirstLine(holder.stdout));
			try {
				await waitFor(() => existsSync(infoPath(0)));
				const holderPid = JSON.parse(readFileSync(infoPath(0), "utf8")).pid;
				process.kill(holderPid, "SIGKILL");
				await holder.exited;

				const t0 = Date.now();
				const next = heavy(["true"], { HEAVY_SLOTS: "1" });
				expect(await next.exited).toBe(0);
				expect(Date.now() - t0).toBeLessThan(5000);
			} finally {
				try {
					process.kill(childPid, "SIGKILL");
				} catch {
					// already gone
				}
			}
		},
		TIMEOUT,
	);

	it(
		"row 3: a nested call under HEAVY_SLOT_HELD does not wait",
		async () => {
			const holder = heavy(["sleep", "5"], { HEAVY_SLOTS: "1" });
			let holderDone = false;
			holder.exited.then(() => {
				holderDone = true;
			});
			await waitFor(() => existsSync(infoPath(0)));

			const nested = heavy(["echo", "nested"], { HEAVY_SLOT_HELD: "0", HEAVY_SLOTS: "1" });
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
			const run = heavy(["sh", "-c", "echo out; exit 7"]);
			const out = await new Response(run.stdout).text();
			const err = await new Response(run.stderr).text();
			expect(await run.exited).toBe(7);
			expect(out).toBe("out\n");
			expect(err).toBe("");
		},
		TIMEOUT,
	);

	it(
		"row 5: HEAVY_SLOTS=2 lets two run at once",
		async () => {
			const t0 = Date.now();
			const a = heavy(["sleep", "2"], { HEAVY_SLOTS: "2" });
			const b = heavy(["sleep", "2"], { HEAVY_SLOTS: "2" });
			expect(await a.exited).toBe(0);
			expect(await b.exited).toBe(0);
			// Serial runs take at least 4 s; concurrent runs take about 2 s.
			expect(Date.now() - t0).toBeLessThan(3500);
		},
		TIMEOUT,
	);

	// Usage-log rows (WO-heavy-usage-log); numbered apart from the slot rows above.
	it(
		"usage row 1: a run appends one line with every field, outcome ok",
		async () => {
			const run = heavy(["echo", "hi"], { HEAVY_SLOTS: "1" });
			expect(await run.exited).toBe(0);

			const records = usageRecords();
			expect(records).toHaveLength(1);
			const rec = records[0];
			const fields = [
				"start", "waited_s", "held_s", "user_s", "sys_s", "mem_peak_bytes",
				"slots", "slot", "load1", "pid", "cwd", "command", "outcome",
			];
			expect(Object.keys(rec).sort()).toEqual([...fields].sort());
			expect(rec.outcome).toBe("ok");
			expect(rec.slots).toBe(1);
			expect(rec.slot).toBe(0);
			expect(rec.command).toEqual(["echo", "hi"]);
		},
		TIMEOUT,
	);

	it(
		"usage row 2: the child's CPU time is counted",
		async () => {
			// CPU time, not wall time: under load a wall-time loop gets less CPU than it runs for.
			const busy = "import time\nwhile time.process_time() < 0.3: pass";
			const run = heavy(["python3", "-c", busy], { HEAVY_SLOTS: "1" });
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
			const run = heavy(["sh", "-c", script], { HEAVY_SLOTS: "1" });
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
			const run = heavy(["python3", "-c", alloc], { HEAVY_SLOTS: "1" });
			expect(await run.exited).toBe(0);

			const [rec] = usageRecords();
			expect(rec.mem_peak_bytes as number).toBeGreaterThanOrEqual(200 * 1024 * 1024);
		},
		TIMEOUT,
	);

	it(
		"usage row 3: a run that waited on a held slot logs waited_s",
		async () => {
			const holder = heavy(["sleep", "1.5"], { HEAVY_SLOTS: "1" });
			await waitFor(() => existsSync(infoPath(0)));
			const waiter = heavy(["true"], { HEAVY_SLOTS: "1" });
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
			const outer = heavy(["python3", "-I", HEAVY, "--", "true"], { HEAVY_SLOTS: "1" });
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
			const code = [
				"import sys",
				`sys.path.insert(0, ${JSON.stringify(BIN)})`,
				"from heavy_slot import slot",
				"try:",
				'    with slot(["boom"]):',
				'        raise ValueError("boom")',
				"except ValueError as e:",
				'    print("reached", e)',
			].join("\n");
			const run = Bun.spawn(["python3", "-I", "-c", code], {
				env: hermeticEnv({}),
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(await run.exited).toBe(0);
			expect(await new Response(run.stdout).text()).toBe("reached boom\n");

			const [rec] = usageRecords();
			expect(rec.outcome).toBe("raised");
		},
		TIMEOUT,
	);

	it(
		"usage row 9: a slot holder outside heavy.slice is refused, naming its cgroup",
		async () => {
			const code = [
				"import sys",
				`sys.path.insert(0, ${JSON.stringify(BIN)})`,
				"from heavy_slot import _job_cgroup",
				'_job_cgroup(read=lambda: "0::/user.slice/elsewhere.scope\\n")',
			].join("\n");
			const run = Bun.spawn(["python3", "-I", "-c", code], { env: hermeticEnv({}), stdout: "pipe", stderr: "pipe" });
			expect(await run.exited).not.toBe(0);
			expect(await new Response(run.stderr).text()).toContain("elsewhere.scope");
		},
		TIMEOUT,
	);

	it(
		"usage row 6: an unwritable log fails the run and names the path",
		async () => {
			// A directory where usage.jsonl belongs makes the append fail.
			mkdirSync(usagePath(), { recursive: true });
			const run = heavy(["true"], { HEAVY_SLOTS: "1" });
			expect(await run.exited).not.toBe(0);
			expect(await new Response(run.stderr).text()).toContain(usagePath());
		},
		TIMEOUT,
	);
});
