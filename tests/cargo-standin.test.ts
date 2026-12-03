/**
 * bin/cargo, the stand-in that routes hand-run heavy cargo subcommands through
 * bin/heavy (README.md § heavy.slice). Design: README.md § heavy.slice.
 *
 * A fake real cargo in a temp dir prints its args, HEAVY_SLOT_HELD and its cgroup.
 * Each row starts `cargo` from a scope under heavytest.slice, outside heavy.slice,
 * so the rows hold when the suite itself runs inside heavy.slice (heavy-slice.test.ts
 * does the same). HOME and HEAVY_SCRATCH are temp dirs. The setup rows for ~/bin/cargo
 * live in setup-install.test.ts, beside the skeleton they need.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const BIN = join(import.meta.dir, "..", "bin");
const USER_RUNTIME = `/run/user/${process.getuid?.() ?? 0}`;
const SYSTEM_DIRS = ["/usr/bin", "/bin"];
const SYSTEMD_RUN = Bun.which("systemd-run") ?? "/usr/bin/systemd-run";
const NO_CARGO = "cargo: no cargo on PATH besides";
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

function tempRoot(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "cargo-standin-test-")));
	roots.push(root);
	return root;
}

/** A dir holding a fake real cargo: one `ARG=` line per argument, then HEAVY_SLOT_HELD and the cgroup. */
function fakeCargoDir(): string {
	const dir = join(tempRoot(), "fake");
	mkdirSync(dir);
	const file = join(dir, "cargo");
	writeFileSync(file, '#!/bin/sh\nprintf "ARG=%s\\n" "$@"\necho "HELD=${HEAVY_SLOT_HELD-unset}"\ncat /proc/self/cgroup\n');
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
			XDG_RUNTIME_DIR: USER_RUNTIME,
			...extra,
		}),
	});
}

/** What the fake cargo saw: its args, HEAVY_SLOT_HELD, and whether its cgroup is heavy.slice. */
function seen(stdout: string) {
	const lines = stdout.split("\n");
	return {
		args: lines.filter((l) => l.startsWith("ARG=")).map((l) => l.slice(4)),
		held: lines.find((l) => l.startsWith("HELD="))?.slice(5),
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

	it("treats `cargo +nightly test` as test: routed, with the toolchain argument passed on", () => {
		const fake = fakeCargoDir();
		const r = cargo(["+nightly", "test"], [BIN, fake, ...SYSTEM_DIRS]);
		expect(r.status).toBe(0);
		const s = seen(r.stdout);
		expect(s.args).toEqual(["+nightly", "test"]);
		expect(s.held).toMatch(/^\d+$/);
		expect(s.inHeavySlice).toBe(true);
	}, 30_000);

	it("routes every listed subcommand", () => {
		const fake = fakeCargoDir();
		const r = cargo(["clippy", "--all-targets"], [BIN, fake, ...SYSTEM_DIRS]);
		expect(r.status).toBe(0);
		expect(seen(r.stdout).inHeavySlice).toBe(true);
	}, 30_000);
});

describe("bin/cargo — pass-through", () => {
	for (const sub of ["fmt", "metadata"]) {
		it(`passes \`cargo ${sub}\` straight to the real cargo, in the caller's scope, with no slot`, () => {
			const fake = fakeCargoDir();
			const r = cargo([sub], [BIN, fake, ...SYSTEM_DIRS]);
			expect(r.status).toBe(0);
			const s = seen(r.stdout);
			expect(s.args).toEqual([sub]);
			expect(s.held).toBe("unset");
			expect(s.inHeavySlice).toBe(false);
			expect(s.inCallerSlice).toBe(true);
		}, 30_000);
	}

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
