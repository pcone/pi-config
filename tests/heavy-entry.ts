/**
 * Re-runs a suite under pi-config's `bin/heavy --`, which takes a heavy-job slot
 * (decisions/external-tools/010-heavy-job-slots.md) and, on the Linux box, the
 * `heavy.slice` cap. The shared preload calls this before it touches the environment.
 *
 * `bin/heavy` sets HEAVY_SLOT_HELD in the child it starts, so the child finds
 * the guard set and does not re-enter. A suite started by `bin/heavy` or by
 * tfd's run_tests does not re-enter either.
 *
 * `/proc/self/cgroup` is read only to tell Linux from macOS. Without it (macOS),
 * the run continues: the slice is a Linux-box rule (agent-chat README § Box units).
 */
import { existsSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

export const ENV_HELD = "HEAVY_SLOT_HELD";

export interface HeavyEntryIO {
	/** Text of a `/proc` file, or `null` when the file does not exist. */
	readProc(path: string): string | null;
	env(name: string): string | undefined;
	/** Runs argv with inherited stdio, the current env and cwd. */
	spawn(argv: string[]): { exitCode: number | null; signalCode?: string | null };
	exists(path: string): boolean;
}

export const realHeavyEntryIO: HeavyEntryIO = {
	readProc: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
	env: (name) => process.env[name],
	spawn: (argv) =>
		Bun.spawnSync(argv, {
			stdio: ["inherit", "inherit", "inherit"],
			env: process.env,
			cwd: process.cwd(),
		}),
	exists: existsSync,
};

/**
 * pi-config's `bin/heavy` for the suite whose preload sits in `here`. The
 * preload is always `<pi-config>/tests/`, whether pi-config is the repo itself
 * or `node_modules/pi-config` under agent-chat, so the root is `here/..`.
 */
export function heavyBinPath(here: string, exists: (path: string) => boolean = existsSync): string {
	const bin = join(here, "..", "bin", "heavy");
	if (!exists(bin)) throw new Error(`heavy: bin/heavy not found; tried ${bin}`);
	return bin;
}

/**
 * Splits NUL-separated `/proc/self/cmdline` text into argv. The trailing NUL
 * ends the last argument; an empty argument in the middle is kept.
 */
export function parseCmdline(text: string): string[] {
	const body = text.endsWith("\0") ? text.slice(0, -1) : text;
	if (body === "") throw new Error("heavy: /proc/self/cmdline is empty");
	return body.split("\0");
}

/**
 * Returns the exit status the outer process must use, or `undefined` when the
 * run continues in this process.
 */
export function heavyEntry(here: string, io: HeavyEntryIO = realHeavyEntryIO): number | undefined {
	if (io.env(ENV_HELD) !== undefined) return undefined;
	if (io.readProc("/proc/self/cgroup") === null) return undefined;

	const cmdline = io.readProc("/proc/self/cmdline");
	if (cmdline === null) throw new Error("heavy: /proc/self/cgroup exists but /proc/self/cmdline does not");
	const argv = parseCmdline(cmdline);
	// A `bun test --parallel` worker must not re-enter: it would take a second slot, and its
	// IPC fd does not survive the bin/heavy hop. The coordinator runs no preload, so bin/test
	// starts the run under bin/heavy and the workers inherit HEAVY_SLOT_HELD.
	if (argv.includes("--test-worker")) {
		throw new Error(`heavy: a --parallel worker has no ${ENV_HELD}; start the run with bin/test, not bun test --parallel`);
	}
	const child = io.spawn([heavyBinPath(here, io.exists), "--", ...argv]);
	if (child.exitCode !== null) return child.exitCode;
	const signal = child.signalCode;
	if (!signal) throw new Error("heavy: child ended with neither an exit code nor a signal");
	const signo = (constants.signals as Record<string, number>)[signal];
	if (signo === undefined) throw new Error(`heavy: unknown signal ${signal}`);
	return 128 + signo;
}
