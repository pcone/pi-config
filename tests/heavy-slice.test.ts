/**
 * The slice step of the heavy entry: heavy_slot.py's in_slice, slice_argv and
 * enter_slice, and bin/heavy running its command in heavy.slice with TMPDIR on
 * disk. Design: README.md § heavy.slice.
 *
 * The bin/heavy rows run the real systemd-run as the user manager. The test
 * preload points XDG_RUNTIME_DIR at a temp dir, which hides that bus, so those
 * rows pin it back to /run/user/<uid>. Each bin/heavy row starts bin/heavy in a
 * scope under heavytest.slice, outside heavy.slice, so the rows hold when the
 * suite itself runs inside heavy.slice. HEAVY_SCRATCH and HOME are temp dirs, so
 * the real ~/Developer/scratch/tmp and ~/.cache are not written.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const BIN = join(import.meta.dir, "..", "bin");
const HEAVY = join(BIN, "heavy");
const USER_RUNTIME = `/run/user/${process.getuid?.() ?? 0}`;
const NO_SYSTEMD_RUN = "heavy: systemd-run not found; refusing to run outside heavy.slice";
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

function tempRoot(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "heavy-slice-test-")));
	roots.push(root);
	// The one core token file bin/setup gives HEAVY_CORES=1 (a take never creates it, #65).
	mkdirSync(join(root, ".cache", "heavy-slots"), { recursive: true });
	writeFileSync(join(root, ".cache", "heavy-slots", "core-0.lock"), "");
	return root;
}

/** Runs `code` under python3 -I with heavy_slot importable as `h`; returns its stdout as JSON. */
function py(code: string, env: Record<string, string | undefined> = {}) {
	const src = `import sys, json\nsys.path.insert(0, ${JSON.stringify(BIN)})\nimport heavy_slot as h\n${code}`;
	const r = spawnSync("python3", ["-I", "-c", src], { encoding: "utf-8", env: childEnv(env) });
	return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const SYSTEMD_RUN = Bun.which("systemd-run") ?? "/usr/bin/systemd-run";

/**
 * Runs argv in a scope under heavytest.slice, so it starts outside heavy.slice whatever
 * slice the test process is in (a full suite runs inside heavy.slice). No dash in the
 * slice name: a dash would nest it under heavy.slice.
 */
function outsideSlice(argv: string[], env: NodeJS.ProcessEnv) {
	return spawnSync(SYSTEMD_RUN, ["--user", "--scope", "--quiet", "--slice=heavytest.slice", "--", ...argv], { encoding: "utf-8", env });
}

/** A bin/heavy run with its own slot: HEAVY_SLOT_HELD is dropped, since a suite run under bin/heavy holds one. */
function heavy(args: string[], env: Record<string, string> = {}) {
	return outsideSlice(["python3", "-I", HEAVY, "--", ...args], childEnv({ HEAVY_SLOT_HELD: undefined, XDG_RUNTIME_DIR: USER_RUNTIME, ...env }));
}

const IN_SLICE = "0::/user.slice/user-1002.slice/user@1002.service/heavy.slice/run-r1.scope\n";
const OUTSIDE = "0::/user.slice/user-1002.slice/user@1002.service/app.slice/session.scope\n";

describe("heavy_slot.in_slice", () => {
	it("is true for heavy.slice and any unit below it, false for other slices and near-miss names", () => {
		const cases = [
			IN_SLICE,
			"0::/heavy.slice\n",
			"0::/heavy.slice/run-r2.scope\n",
			OUTSIDE,
			"0::/user.slice/myheavy.slice\n",
			"0::/user.slice/heavy.slice-x/run.scope\n",
			"0::/heavy.sliced\n",
		];
		const r = py(`print(json.dumps([h.in_slice(c) for c in ${JSON.stringify(cases)}]))`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual([true, true, true, false, false, false, false]);
	});
});

describe("heavy_slot.slice_argv", () => {
	const ARGV = ["echo", "x"];

	it("leaves the command alone inside heavy.slice, with no systemd-run needed", () => {
		const r = py(`print(json.dumps(h.slice_argv(["echo", "x"], read=lambda: ${JSON.stringify(IN_SLICE)}, which=lambda n: None)))`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual(ARGV);
	});

	it("leaves the command alone where there is no cgroup file (macOS)", () => {
		const r = py(`print(json.dumps(h.slice_argv(["echo", "x"], read=lambda: None, which=lambda n: None)))`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual(ARGV);
	});

	it("wraps the command in a heavy.slice scope outside the slice", () => {
		// The unit check asks the user bus, which the suite's preload hides behind a temp XDG_RUNTIME_DIR.
		const r = py(`print(json.dumps(h.slice_argv(["echo", "x"], read=lambda: ${JSON.stringify(OUTSIDE)}, which=lambda n: "/usr/bin/systemd-run")))`, { XDG_RUNTIME_DIR: USER_RUNTIME });
		expect(r.status).toBe(0);
		const argv = JSON.parse(r.stdout) as string[];
		// A named unit, unique per call: an unnamed scope is named after the pid and collides when bin/heavy re-execs itself.
		expect(argv[4]).toMatch(/^--unit=heavy-\d+-[0-9a-f]{8}$/);
		expect([...argv.slice(0, 4), ...argv.slice(5)]).toEqual(["systemd-run", "--user", "--scope", "--quiet", "--slice=heavy.slice", "--", "echo", "x"]);
	});

	it("raises a RuntimeError naming the refusal outside the slice when systemd-run is not on PATH", () => {
		const r = py(`
try:
    h.slice_argv(["echo", "x"], read=lambda: ${JSON.stringify(OUTSIDE)}, which=lambda n: None)
    print(json.dumps("no raise"))
except RuntimeError as e:
    print(json.dumps([type(e).__name__, str(e)]))
`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual(["RuntimeError", NO_SYSTEMD_RUN]);
	});
});

describe("heavy_slot.enter_slice", () => {
	it("returns, setting nothing, where there is no cgroup file", () => {
		const r = py(`
import os
before = os.environ.get("TMPDIR")
h.enter_slice(["echo", "x"], read=lambda: None, which=lambda n: None)
print(json.dumps(os.environ.get("TMPDIR") == before))
`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toBe(true);
	});

	it("returns without exec inside heavy.slice, with TMPDIR set to the scratch dir", () => {
		const scratch = join(tempRoot(), "scratch");
		const r = py(
			`
import os
h.enter_slice(["echo", "x"], read=lambda: ${JSON.stringify(IN_SLICE)}, which=lambda n: None)
print(json.dumps(["returned", os.environ["TMPDIR"]]))
`,
			{ HEAVY_SCRATCH: scratch },
		);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual(["returned", scratch]);
		expect(existsSync(scratch)).toBe(true);
	});

	it("execs the command in heavy.slice outside it, as a fresh process", () => {
		const scratch = join(tempRoot(), "scratch");
		const r = py(
			`h.enter_slice(["cat", "/proc/self/cgroup"], read=lambda: ${JSON.stringify(OUTSIDE)}, which=lambda n: "/usr/bin/systemd-run")\nprint("not reached")\n`,
			{ HEAVY_SCRATCH: scratch, XDG_RUNTIME_DIR: USER_RUNTIME },
		);
		expect(r.status).toBe(0);
		expect(r.stdout).toContain("/heavy.slice/");
		expect(r.stdout).not.toContain("not reached");
	}, 20_000);

	it("a refused call leaves TMPDIR unchanged", () => {
		const r = py(`
import os
os.environ["TMPDIR"] = "/before"
try:
    h.enter_slice(["echo", "x"], read=lambda: ${JSON.stringify(OUTSIDE)}, which=lambda n: None)
    print(json.dumps("no raise"))
except RuntimeError as e:
    print(json.dumps([str(e), os.environ["TMPDIR"]]))
`);
		expect(r.status).toBe(0);
		expect(JSON.parse(r.stdout)).toEqual([NO_SYSTEMD_RUN, "/before"]);
	});
});

describe("bin/heavy — slice placement", () => {
	it("runs the command in heavy.slice while holding a slot, with TMPDIR on the scratch dir", () => {
		const root = tempRoot();
		const scratch = join(root, "scratch");
		const script = 'cat /proc/self/cgroup; echo "HELD=$HEAVY_SLOT_HELD"; echo "TMP=$TMPDIR"; test -s "$HOME"/.cache/heavy-slots/jobs/job-*.lock && echo INFO';
		const r = heavy(["sh", "-c", script], { HOME: root, HEAVY_SCRATCH: scratch, HEAVY_CORES: "1" });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain("/heavy.slice/");
		expect(r.stdout).toContain("HELD=0");
		expect(r.stdout).toContain(`TMP=${scratch}`);
		expect(r.stdout).toContain("INFO");
		expect(existsSync(scratch)).toBe(true);
	}, 20_000);

	it("does not start a second scope when the command is already in the slice", () => {
		// The command shares a cgroup with its parent bin/heavy only when that parent did not re-wrap it.
		const root = tempRoot();
		const script = "cat /proc/self/cgroup; echo; cat /proc/$PPID/cgroup";
		const r = heavy(["python3", "-I", HEAVY, "--", "sh", "-c", script], { HOME: root, HEAVY_SCRATCH: join(root, "scratch"), HEAVY_CORES: "1" });
		expect(r.status).toBe(0);
		const [own, parent] = r.stdout.trim().split("\n\n");
		expect(own).toContain("/heavy.slice/");
		expect(own).toBe(parent);
	}, 20_000);

	it("exits 2, naming heavy.slice, and runs nothing when the heavy.slice unit is not loaded (#78)", () => {
		// Owner ruling 2026-12-15 (#78): refuse when heavy.slice is not loaded. The stubbed systemctl reports it not-found.
		const root = tempRoot();
		const bin = join(root, "bin");
		const marker = join(root, "ran");
		mkdirSync(bin);
		symlinkSync(realpathSync(Bun.which("python3") ?? "/usr/bin/python3"), join(bin, "python3"));
		// Stubs only: if the check were missing, a real systemd-run would start a scope in the real heavy.slice.
		writeFileSync(join(bin, "systemd-run"), "#!/bin/sh\necho systemd-run stub ran\n", { mode: 0o755 });
		writeFileSync(join(bin, "systemctl"), "#!/bin/sh\necho not-found\n", { mode: 0o755 });
		const r = outsideSlice(["python3", "-I", HEAVY, "--", "/bin/sh", "-c", `touch ${marker}`], {
			PATH: bin,
			HOME: root,
			HEAVY_SCRATCH: join(root, "scratch"),
			XDG_RUNTIME_DIR: USER_RUNTIME,
		} as NodeJS.ProcessEnv);
		expect(r.status).toBe(2);
		expect(r.stderr).toContain("heavy.slice is not loaded");
		expect(existsSync(marker)).toBe(false);
	}, 20_000);

	it("exits 2 with the refusal and runs nothing when systemd-run is not on PATH", () => {
		const root = tempRoot();
		const bin = join(root, "bin");
		const marker = join(root, "ran");
		// Only python3 is on PATH: systemd-run is not, and the command is /bin/sh, which is never reached.
		mkdirSync(bin);
		symlinkSync(realpathSync(Bun.which("python3") ?? "/usr/bin/python3"), join(bin, "python3"));
		// systemd-run is named by its absolute path, so the launch works with PATH stripped; the stripped PATH is what the refusal sees.
		const r = spawnSync(SYSTEMD_RUN, ["--user", "--scope", "--quiet", "--slice=heavytest.slice", "--", join(bin, "python3"), "-I", HEAVY, "--", "/bin/sh", "-c", `touch ${marker}`], {
			encoding: "utf-8",
			env: { PATH: bin, HOME: root, HEAVY_SCRATCH: join(root, "scratch"), XDG_RUNTIME_DIR: USER_RUNTIME },
		});
		expect(r.status).toBe(2);
		expect(r.stderr).toContain(NO_SYSTEMD_RUN);
		expect(existsSync(marker)).toBe(false);
	}, 20_000);
});
