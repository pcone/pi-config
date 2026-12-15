/**
 * PATH shims and the runner for `bin/setup` rows. A row's `bin` dir goes first on
 * PATH, so `bun`, `uname`, `gh`, `npm` and `systemctl` answer as the shim says and
 * never reach the real tools.
 */

import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface ShimOpts {
	/** Platform `uname -s` answers (default Darwin). */
	platform?: string;
	/** Machine `uname -m` answers (default arm64). */
	machine?: string;
	/** What the `gh` shim's release download writes, under the `-p` asset name: a copy of this file, or nothing. */
	ghAsset?: string;
	/** Leave `npm` off PATH. */
	noNpm?: boolean;
}

/**
 * Writes the shims into `bin` and their call logs under `root`. `bun` records its
 * args into `bunCalls`; `gh` and `systemctl` record into `root`.
 */
export function writeShims(opts: ShimOpts & { root: string; bin: string; bunCalls: string }): void {
	const { root, bin, bunCalls } = opts;
	writeFileSync(join(root, "gh-calls"), "");
	writeFileSync(join(root, "systemctl-calls"), "");
	// `bun` records that it ran, `uname` answers the requested platform, `npm`
	// reports the fake global root.
	for (const [name, body] of [
		["bun", `#!/bin/sh\necho "$@" >> "${bunCalls}"\nmkdir -p node_modules\n`],
		[
			"uname",
			`#!/bin/sh\nif [ "$1" = -m ]; then echo "${opts.machine ?? "arm64"}"; else echo "${opts.platform ?? "Darwin"}"; fi\n`,
		],
		// `gh release download … -p <asset> -D <dir>`: records its args, writes the asset it was given.
		[
			"gh",
			`#!/bin/sh\necho "$@" >> "${join(root, "gh-calls")}"\nwhile [ $# -gt 0 ]; do [ "$1" = -D ] && dir="$2"; [ "$1" = -p ] && asset="$2"; shift; done\n` +
				(opts.ghAsset ? `cp "${opts.ghAsset}" "$dir/$asset"\n` : "exit 1\n"),
		],
		["npm", `#!/bin/sh\necho "${join(root, "npm-global")}"\n`],
		// systemctl records its calls: no row reaches the real user session's systemd.
		["systemctl", `#!/bin/sh\necho "$@" >> "${join(root, "systemctl-calls")}"\n`],
	] as const) {
		const path = join(bin, name);
		writeFileSync(path, body);
		chmodSync(path, 0o755);
	}
	if (opts.noNpm) rmSync(join(bin, "npm"));
}

/**
 * Runs `<repo>/bin/setup` under bash with HOME moved, PATH limited to the shims
 * and the system dirs, and GLOBAL_MODULES cleared unless `extraEnv` sets it.
 */
export async function run(env: { repo: string; home: string; bin: string }, extraEnv: Record<string, string> = {}) {
	// The shims first, then the system dirs bash needs; a real `npm` or `uname`
	// from a user's PATH (Homebrew) stays out of reach, so the shim answers.
	const path = [env.bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");
	const proc = Bun.spawn(["bash", join(env.repo, "bin", "setup")], {
		cwd: env.repo,
		// HEAVY_CORES: bin/setup creates the heavy-job token files for it, and a box's shell sets it (#65).
		env: { ...process.env, HOME: env.home, PATH: path, GLOBAL_MODULES: "", PI_CODING_AGENT_DIR: "", HEAVY_CORES: "8", ...extraEnv },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	return { out, err, code, all: out + err };
}
