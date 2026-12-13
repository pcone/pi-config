/**
 * The `pi` a supervisor row starts: a compiled stub named `pi`, so a pane running it reports
 * `pane_current_command` = `pi` exactly as the real binary does. It records one start line,
 * looks its seat up by `--session`, sends this stub's hello to the fixture chatd (which then
 * reports the seat online), and waits for the row's SIGTERM. Its config arrives in the
 * `PI_SEAT_STUB` env var, so one compiled binary serves every fixture in the process.
 */

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv } from "./subagent-env.ts";

/** The fixture chatd names this verb; the literal lives here, not in the fake chatd. */
export const STUB_HELLO_VERB = "hello";
export const STUB_CONFIG_ENV = "PI_SEAT_STUB";

const CHATD_SOCKET_MODULE = join(import.meta.dir, "..", "..", "extensions", "lib", "chatd-socket.ts");

export interface SeatStubOptions {
	/** The fixture's `bin/` dir: the stub written here is called `pi`. */
	binDir: string;
	socket: string;
	/** session id -> roster name. */
	sessions: Record<string, string>;
	startLog: string;
	/** False keeps the seat offline after a start, for the grace rows. */
	hello?: boolean;
}

let compiled: string | undefined;
/** The temp directories the compiled stub lives in; a row's tear-down removes them. */
export const stubDirs: string[] = [];

/** The stub, compiled once per test process (~0.4 s) into a directory removed when it exits. */
function compiledStub(): string {
	if (compiled !== undefined) return compiled;
	const dir = mkdtempSync(join(tmpdir(), "seat-stub-"));
	stubDirs.push(dir);
	const source = join(dir, "seat-stub.ts");
	const out = join(dir, "pi");
	writeFileSync(
		source,
		`import { appendFileSync } from "node:fs";
import { chatdRequest } from ${JSON.stringify(CHATD_SOCKET_MODULE)};
const cfg = JSON.parse(process.env.${STUB_CONFIG_ENV} ?? "{}");
const at = process.argv.indexOf("--session");
if (at < 0 || !process.argv[at + 1]) throw new Error("seat-stub: --session is required");
const session = process.argv[at + 1] as string;
appendFileSync(cfg.startLog, session + "\\n");
const peer = cfg.sessions[session];
if (!peer) throw new Error("seat-stub: no fixture seat for " + session);
if (cfg.hello) await chatdRequest(cfg.socket, { verb: ${JSON.stringify(STUB_HELLO_VERB)}, session, peer, kind: "pi" });
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 60_000);
`,
	);
	const build = Bun.spawnSync(["bun", "build", "--compile", source, "--outfile", out], {
		stdout: "pipe",
		stderr: "pipe",
		env: childEnv(),
		cwd: dir,
	});
	if (build.exitCode !== 0) throw new Error(`seat-stub: bun build --compile failed: ${build.stderr.toString()}`);
	compiled = out;
	return out;
}

/** Put the stub at `<binDir>/pi` and return the env its config travels in. */
export function writeSeatStub(opts: SeatStubOptions): Record<string, string> {
	mkdirSync(opts.binDir, { recursive: true });
	copyFileSync(compiledStub(), join(opts.binDir, "pi"));
	const config = { socket: opts.socket, sessions: opts.sessions, startLog: opts.startLog, hello: opts.hello !== false };
	return { [STUB_CONFIG_ENV]: JSON.stringify(config) };
}
