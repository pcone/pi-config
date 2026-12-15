/**
 * bin/cargo, the stand-in that routes hand-run heavy cargo subcommands through
 * bin/heavy (README.md § heavy.slice). The target-dir table: WO-2026-113.
 *
 * A fake real cargo in a temp dir prints its args, HEAVY_SLOT_HELD, its cgroup
 * and CARGO_TARGET_DIR. Each row starts `cargo` from a scope under
 * heavytest.slice, outside heavy.slice, so the rows hold when the suite itself
 * runs inside heavy.slice (heavy-slice.test.ts does the same). HOME and
 * HEAVY_SCRATCH are temp dirs. The setup rows for ~/bin/cargo live in
 * setup-install.test.ts, beside the skeleton they need.
 *
 * The two-directory rows are the only rows with a real toolchain: they compile
 * a one-file crate twice, ~2 s of wall clock. They skip when no real cargo and
 * rustc are on PATH.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const BIN = join(import.meta.dir, "..", "bin");
const STANDIN = realpathSync(join(BIN, "cargo"));
const USER_RUNTIME = `/run/user/${process.getuid?.() ?? 0}`;
const SYSTEM_DIRS = ["/usr/bin", "/bin"];
const SYSTEMD_RUN = Bun.which("systemd-run") ?? "/usr/bin/systemd-run";
const NO_CARGO = "cargo: no cargo on PATH besides";
/** Any path no row creates: a stand-in that keeps it hands it back verbatim. */
const SHARED = "/nonexistent/shared-cargo-target-dir";
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

function tempRoot(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "cargo-standin-test-")));
	roots.push(root);
	// The core token files bin/setup gives HEAVY_CORES=8: a routed run takes one, and a take never creates it (#65).
	mkdirSync(join(root, ".cache", "heavy-slots"), { recursive: true });
	for (let i = 0; i < 8; i++) writeFileSync(join(root, ".cache", "heavy-slots", `core-${i}.lock`), "");
	return root;
}

/** A dir holding a fake real cargo: one `ARG=` line per argument, then the slot var, target dir, cwd and cgroup. */
function fakeCargoDir(): string {
	const dir = join(tempRoot(), "fake");
	mkdirSync(dir);
	const file = join(dir, "cargo");
	writeFileSync(
		file,
		'#!/bin/sh\nprintf "ARG=%s\\n" "$@"\necho "HELD=${HEAVY_SLOT_HELD-unset}"\necho "TARGET_DIR=${CARGO_TARGET_DIR-unset}"\necho "PWD=$(pwd)"\ncat /proc/self/cgroup\n',
	);
	chmodSync(file, 0o755);
	return dir;
}

/** Runs `cargo <args>` through a shell on PATH, from a scope outside heavy.slice. */
function cargo(args: string[], path: string[], extra: Record<string, string | undefined> = {}) {
	const root = tempRoot();
	return spawnSync(SYSTEMD_RUN, ["--user", "--scope", "--quiet", "--slice=heavytest.slice", "--", "/bin/sh", "-c", 'exec cargo "$@"', "cargo", ...args], {
		encoding: "utf-8",
		timeout: 30_000,
		env: childEnv({
			PATH: path.join(":"),
			HOME: root,
			HEAVY_SCRATCH: join(root, "scratch"),
			HEAVY_SLOT_HELD: undefined,
			HEAVY_CORES: "8",
			XDG_RUNTIME_DIR: USER_RUNTIME,
			...extra,
		}),
	});
}

/** What the fake cargo saw: its args, HEAVY_SLOT_HELD, CARGO_TARGET_DIR, and whether its cgroup is heavy.slice. */
function seen(stdout: string) {
	const lines = stdout.split("\n");
	return {
		args: lines.filter((l) => l.startsWith("ARG=")).map((l) => l.slice(4)),
		held: lines.find((l) => l.startsWith("HELD="))?.slice(5),
		targetDir: lines.find((l) => l.startsWith("TARGET_DIR="))?.slice("TARGET_DIR=".length),
		pwd: lines.find((l) => l.startsWith("PWD="))?.slice(4),
		inHeavySlice: stdout.includes("/heavy.slice/"),
		inCallerSlice: stdout.includes("/heavytest.slice/"),
	};
}

describe("bin/cargo — routed subcommands", () => {
	it("runs `cargo build -p x` through bin/heavy: the real cargo holds a slot, in heavy.slice", () => {
		const fake = fakeCargoDir();
		const r = cargo(["build", "-p", "x"], [BIN, fake, ...SYSTEM_DIRS]);
		expect(r.status).toBe(0);
		const s = seen(r.stdout);
		expect(s.args).toEqual(["build", "-p", "x"]);
		expect(s.held).toMatch(/^\d+$/);
		expect(s.inHeavySlice).toBe(true);
	}, 30_000);

	it("treats `cargo +nightly test` as test: routed, with the toolchain argument passed on, target dir dropped", () => {
		const fake = fakeCargoDir();
		const r = cargo(["+nightly", "test"], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED });
		expect(r.status).toBe(0);
		const s = seen(r.stdout);
		expect(s.args).toEqual(["+nightly", "test"]);
		expect(s.held).toMatch(/^\d+$/);
		expect(s.inHeavySlice).toBe(true);
		expect(s.targetDir).toBe("unset");
	}, 30_000);

	it("routes every listed subcommand", () => {
		const fake = fakeCargoDir();
		const r = cargo(["clippy", "--all-targets"], [BIN, fake, ...SYSTEM_DIRS]);
		expect(r.status).toBe(0);
		expect(seen(r.stdout).inHeavySlice).toBe(true);
	}, 30_000);
});

/**
 * The sccache server (WO-heavy-sharing § Mechanism 7): a routed subcommand starts it in its own
 * user unit when nothing listens, so no heavy job's scope holds it. A fake systemd-run answers
 * for the unit alone and logs its argv; any other call goes to the real one, which bin/heavy needs.
 * The fake unit's server is a listener on a spare port, killed by pid after the row.
 */
function freePort(): number {
	const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
	const port = probe.port;
	probe.stop(true);
	return port;
}

function fakeSccacheDir(port: number): { dir: string; log: string; pidFile: string } {
	const dir = join(tempRoot(), "fake-sccache");
	mkdirSync(dir);
	const log = join(dir, "unit.log");
	const pidFile = join(dir, "listener.pid");
	writeFileSync(join(dir, "sccache"), "#!/bin/sh\nexit 0\n");
	chmodSync(join(dir, "sccache"), 0o755);
	const listener = `import socket,time\ns=socket.socket();s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind(("127.0.0.1",${port}));s.listen(8)\ntime.sleep(120)`;
	writeFileSync(
		join(dir, "systemd-run"),
		`#!/bin/sh\ncase "$*" in\n*--unit=sccache-server*)\n echo "$*" > ${log}\n python3 -c '${listener}' >/dev/null 2>&1 </dev/null &\n echo $! > ${pidFile}\n exit 0;;\nesac\nexec ${SYSTEMD_RUN} "$@"\n`,
	);
	chmodSync(join(dir, "systemd-run"), 0o755);
	return { dir, log, pidFile };
}

describe("bin/cargo — the sccache server", () => {
	const sccacheEnv = (port: number) => ({ RUSTC_WRAPPER: "sccache", SCCACHE_SERVER_PORT: String(port) });

	it("starts the server in its own unit when none listens, before the heavy hop", () => {
		const port = freePort();
		const { dir, log, pidFile } = fakeSccacheDir(port);
		try {
			const r = cargo(["build"], [dir, BIN, fakeCargoDir(), ...SYSTEM_DIRS], sccacheEnv(port));
			expect(r.status).toBe(0);
			const unit = readFileSync(log, "utf-8");
			expect(unit).toContain("--user");
			expect(unit).toContain("--unit=sccache-server");
			expect(unit).toContain("--setenv=SCCACHE_START_SERVER=1");
			expect(unit).toContain("--setenv=SCCACHE_NO_DAEMON=1");
			expect(unit).toContain(join(dir, "sccache"));
			expect(seen(r.stdout).inHeavySlice).toBe(true);
		} finally {
			if (existsSync(pidFile)) process.kill(Number(readFileSync(pidFile, "utf-8")), "SIGKILL");
		}
	}, 30_000);

	it("starts nothing when a server already listens", () => {
		const port = freePort();
		const { dir, log } = fakeSccacheDir(port);
		const server = Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } });
		try {
			const r = cargo(["build"], [dir, BIN, fakeCargoDir(), ...SYSTEM_DIRS], sccacheEnv(port));
			expect(r.status).toBe(0);
			expect(existsSync(log)).toBe(false);
		} finally {
			server.stop(true);
		}
	}, 30_000);

	it("starts nothing for a subcommand the stand-in does not route", () => {
		const port = freePort();
		const { dir, log } = fakeSccacheDir(port);
		const r = cargo(["fmt"], [dir, BIN, fakeCargoDir(), ...SYSTEM_DIRS], sccacheEnv(port));
		expect(r.status).toBe(0);
		expect(existsSync(log)).toBe(false);
	}, 30_000);
});

/**
 * The order's table (WO-2026-113 § Task Summary), one name per row of it.
 * `test`, `check`, `clippy` and `bench` own a target dir; the rest keep the
 * inherited one.
 */
const OWN_DIR = ["test", "check", "clippy", "bench"];
const KEEP_DIR = ["build", "run", "rustc", "doc"];

describe("bin/cargo — the set's target dir", () => {
	it("drops CARGO_TARGET_DIR for test, check, clippy and bench through the heavy slot", () => {
		for (const sub of OWN_DIR) {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED });
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect([sub, s.targetDir]).toEqual([sub, "unset"]);
			expect([sub, s.inHeavySlice]).toEqual([sub, true]);
			// cargo's default target dir is <cwd>/target, so the routed path must
			// keep the caller's cwd: bin/heavy's systemd-run scope must not move it.
			expect([sub, s.pwd]).toEqual([sub, process.cwd()]);
		}
	}, 60_000);

	it("drops CARGO_TARGET_DIR for the set under a held slot too", () => {
		for (const sub of OWN_DIR) {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED, HEAVY_SLOT_HELD: "7" });
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect([sub, s.targetDir]).toEqual([sub, "unset"]);
			expect([sub, s.held]).toEqual([sub, "7"]);
		}
	}, 60_000);

	it("keeps CARGO_TARGET_DIR for build, run, rustc and doc through the heavy slot", () => {
		for (const sub of KEEP_DIR) {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED });
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect([sub, s.targetDir]).toEqual([sub, SHARED]);
			expect([sub, s.inHeavySlice]).toEqual([sub, true]);
			expect([sub, s.pwd]).toEqual([sub, process.cwd()]);
		}
	}, 60_000);

	it("keeps CARGO_TARGET_DIR for build, run, rustc and doc under a held slot", () => {
		for (const sub of KEEP_DIR) {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED, HEAVY_SLOT_HELD: "7" });
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect([sub, s.targetDir]).toEqual([sub, SHARED]);
			expect([sub, s.held]).toEqual([sub, "7"]);
		}
	}, 60_000);
});

/**
 * A real toolchain: every checkout's bin/cargo is this python script (or a
 * symlink to one), and a real cargo is a binary, so the first line tells them
 * apart where PATH order cannot. `~/bin/cargo` links the *main* checkout, which
 * would run the wrong table here. The shebang is load-bearing and the prose is
 * not, so it is the marker.
 */
function isStandIn(candidate: string): boolean {
	try {
		return readFileSync(candidate, "utf-8").startsWith("#!/usr/bin/env -S python3");
	} catch {
		return false;
	}
}

function realCargo(): string | undefined {
	for (const entry of (process.env.PATH ?? "").split(":")) {
		const candidate = join(entry || ".", "cargo");
		try {
			accessSync(candidate, constants.X_OK);
		} catch {
			continue;
		}
		if (realpathSync(candidate) === STANDIN || isStandIn(candidate)) continue;
		return candidate;
	}
	return undefined;
}

const REAL_CARGO = realCargo();
const TOOLCHAIN = REAL_CARGO !== undefined && Bun.which("rustc") !== undefined;

/** A one-file package that prints the two paths a target dir decides. */
function writeProbePackage(dir: string): void {
	mkdirSync(join(dir, "src"), { recursive: true });
	writeFileSync(join(dir, "Cargo.toml"), '[package]\nname = "probe"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n');
	writeFileSync(
		join(dir, "src", "lib.rs"),
		'#[test]\nfn prints_its_own_paths() {\n    println!("MANIFEST={}", env!("CARGO_MANIFEST_DIR"));\n    println!("EXE={}", std::env::current_exe().unwrap().display());\n}\n',
	);
}

type Probe = { a: string; b: string; shared: string; aRun: ReturnType<typeof cargoKit>; bRun: ReturnType<typeof cargoKit> };

/**
 * `cargo test --lib -- --nocapture` in `dir` through this checkout's stand-in,
 * with the shared target dir set. HEAVY_SLOT_HELD says the slot is already held,
 * as it is for a producer that wraps its run in `bin/heavy`: the stand-in's pop
 * sits before its exec branch, so both paths run the same line, and a row that
 * queued for a real slot would fail on another lane's heavy work instead of on
 * its own subject (measured: a 300 s timeout under load).
 */
function cargoKit(dir: string, shared: string) {
	return spawnSync(SYSTEMD_RUN, ["--user", "--scope", "--quiet", "--slice=heavytest.slice", "--", "/bin/sh", "-c", 'exec cargo "$@"', "cargo", "test", "--lib", "--", "--nocapture"], {
		cwd: dir,
		encoding: "utf-8",
		timeout: 150_000,
		env: childEnv({
			PATH: [BIN, dirname(REAL_CARGO ?? ""), ...SYSTEM_DIRS].join(":"),
			CARGO_TARGET_DIR: shared,
			// libtest prints a test's name inline, ahead of its output, at one thread: `printed` reads line starts.
			RUST_TEST_THREADS: "4",
			HEAVY_SLOT_HELD: "1",
			HEAVY_CORES: "8",
			XDG_RUNTIME_DIR: USER_RUNTIME,
		}),
	});
}

let probe: Probe | undefined;

/**
 * The issue's two-directory setup, run once per process: `a/` and `b/` hold a
 * package of one name, and `cargo test --lib -- --nocapture` runs in each with
 * CARGO_TARGET_DIR naming one shared dir. A measure a row reads is therefore
 * taken once; a row run alone still runs both packages.
 */
function twoDirectoryProbe(): Probe {
	if (probe) return probe;
	const root = tempRoot();
	const shared = join(root, "shared");
	for (const name of ["a", "b"]) writeProbePackage(join(root, name));
	const b = join(root, "b");
	probe = { a: join(root, "a"), b, shared, aRun: cargoKit(join(root, "a"), shared), bRun: cargoKit(b, shared) };
	return probe;
}

/** The `KEY=value` line a probe package printed, or undefined. */
function printed(stdout: string, key: string): string | undefined {
	return stdout.split("\n").find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
}

describe("bin/cargo — a test run builds in its own checkout", () => {
	it.skipIf(!TOOLCHAIN)("the issue's two-directory probe: b's run prints b's own CARGO_MANIFEST_DIR", () => {
		const p = twoDirectoryProbe();
		expect(p.aRun.status).toBe(0);
		expect(p.bRun.status).toBe(0);
		expect(printed(p.aRun.stdout ?? "", "MANIFEST")).toBe(p.a);
		expect(printed(p.bRun.stdout ?? "", "MANIFEST")).toBe(p.b);
	}, 180_000);

	it.skipIf(!TOOLCHAIN)("the shared dir gains nothing from row 1: b's test binary sits under b's own target/", () => {
		const p = twoDirectoryProbe();
		expect(p.bRun.status).toBe(0);
		const exe = printed(p.bRun.stdout ?? "", "EXE");
		expect(exe?.startsWith(`${join(p.b, "target")}/`)).toBe(true);
		expect(exe?.startsWith(p.shared)).toBe(false);
		expect(existsSync(p.shared)).toBe(false);
	}, 180_000);
});

describe("bin/cargo — pass-through", () => {
	for (const sub of ["fmt", "metadata"]) {
		it(`passes \`cargo ${sub}\` straight to the real cargo, in the caller's scope, with no slot, target dir kept`, () => {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS], { CARGO_TARGET_DIR: SHARED });
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect(s.args).toEqual([sub]);
			expect(s.held).toBe("unset");
			expect(s.inHeavySlice).toBe(false);
			expect(s.inCallerSlice).toBe(true);
			expect(s.targetDir).toBe(SHARED);
		}, 30_000);
	}

	it("refuses a HEAVY_SLOT_HELD value that is no token index below HEAVY_CORES, before the real cargo runs (#63)", () => {
		// Owner ruling 2026-12-15 (#63 follow-up): the validator slot() uses, applied on bin/cargo's held branch.
		for (const value of ["bogus", "8", "-1", ""]) {
			const fake = fakeCargoDir();
			const r = cargo(["build"], [BIN, fake, ...SYSTEM_DIRS], { HEAVY_SLOT_HELD: value });
			expect(r.status).not.toBe(0);
			expect(r.stderr).toContain("HEAVY_SLOT_HELD must be a token index below HEAVY_CORES=8");
			expect(r.stdout).not.toContain("ARG=");
		}
	}, 30_000);

	it("passes `cargo build` straight through when HEAVY_SLOT_HELD is already set", () => {
		const fake = fakeCargoDir();
		const r = cargo(["build"], [BIN, fake, ...SYSTEM_DIRS], { HEAVY_SLOT_HELD: "7" });
		expect(r.status).toBe(0);
		const s = seen(r.stdout);
		expect(s.args).toEqual(["build"]);
		expect(s.held).toBe("7");
		expect(s.inHeavySlice).toBe(false);
	}, 30_000);
});

describe("bin/cargo — finding the real cargo", () => {
	it("never finds itself: the stand-in on PATH twice, and a symlink to it, still reach the fake", () => {
		const fake = fakeCargoDir();
		const symdir = join(tempRoot(), "symdir");
		mkdirSync(symdir);
		symlinkSync(join(BIN, "cargo"), join(symdir, "cargo"));
		const r = cargo(["build"], [BIN, symdir, BIN, fake, ...SYSTEM_DIRS]);
		expect(r.status).toBe(0);
		const s = seen(r.stdout);
		expect(s.args).toEqual(["build"]);
		expect(s.held).toMatch(/^\d+$/);
		expect(s.inHeavySlice).toBe(true);
	}, 30_000);

	it("exits 127 naming PATH when no real cargo is on PATH", () => {
		const pyDir = join(tempRoot(), "py");
		mkdirSync(pyDir);
		symlinkSync(realpathSync(Bun.which("python3") ?? "/usr/bin/python3"), join(pyDir, "python3"));
		const path = [BIN, pyDir];
		const r = cargo(["build"], path);
		expect(r.status).toBe(127);
		expect(r.stderr).toContain(NO_CARGO);
		expect(r.stderr).toContain(`PATH=${path.join(":")}`);
	}, 30_000);
});
