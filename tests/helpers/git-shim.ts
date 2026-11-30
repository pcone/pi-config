/**
 * A `git` on PATH that logs its argv, for rows that check which git commands run.
 * Shared by the seat-sync and owner-asks rows.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv } from "./subagent-env.ts";

/** The real git, resolved before any row prepends a shim to PATH. */
const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { env: childEnv(), encoding: "utf8" }).trim();

/** Prepend `dir` to PATH for the duration of `body`, restoring on failure too. */
export async function withPathPrefix<T>(dir: string, body: () => Promise<T>): Promise<T> {
	const saved = process.env.PATH;
	process.env.PATH = saved === undefined ? dir : `${dir}:${saved}`;
	try {
		return await body();
	} finally {
		if (saved === undefined) delete process.env.PATH;
		else process.env.PATH = saved;
	}
}

/**
 * A `git` in `dir` that logs its argv, runs `bodies[subcommand]` when one is given, and
 * delegates to the real git otherwise. A body that must fail exits non-zero.
 */
export function gitShim(dir: string, bodies: Record<string, string> = {}): { dir: string; calls: () => string[] } {
	const log = join(dir, "calls.log");
	const cases = Object.entries(bodies)
		.map(([verb, body]) => `if [ "$1" = "${verb}" ]; then\n${body}\nfi`)
		.join("\n");
	writeFileSync(join(dir, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${cases}\nexec '${REAL_GIT}' "$@"\n`);
	chmodSync(join(dir, "git"), 0o755);
	const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter((line) => line !== "") : []);
	return { dir, calls };
}
