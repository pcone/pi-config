/**
 * The `pi` a supervisor row starts: a shim on PATH that records one start line,
 * looks its seat up by `--session`, sends this stub's hello to the fixture chatd
 * (which then reports the seat online), and waits for the row's SIGTERM.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The fixture chatd names this verb; the literal lives here, not in the fake chatd. */
export const STUB_HELLO_VERB = "hello";

const CHATD_SOCKET_MODULE = join(import.meta.dir, "..", "..", "extensions", "lib", "chatd-socket.ts");

export interface SeatStubOptions {
	/** The fixture's `bin/` dir: the shim written here is called `pi`. */
	binDir: string;
	socket: string;
	/** session id -> roster name. */
	sessions: Record<string, string>;
	startLog: string;
	/** False keeps the seat offline after a start, for the grace rows. */
	hello?: boolean;
}

/** Write the `pi` shim. The stub's config is embedded, so no row needs an env var. */
export function writeSeatStub(opts: SeatStubOptions): string {
	mkdirSync(opts.binDir, { recursive: true });
	const config = { socket: opts.socket, sessions: opts.sessions, startLog: opts.startLog, hello: opts.hello !== false };
	const script = `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
import { chatdRequest } from ${JSON.stringify(CHATD_SOCKET_MODULE)};
const cfg = ${JSON.stringify(config)};
const at = process.argv.indexOf("--session");
if (at < 0 || !process.argv[at + 1]) throw new Error("seat-stub: --session is required");
const session = process.argv[at + 1] as string;
appendFileSync(cfg.startLog, session + "\\n");
const peer = cfg.sessions[session];
if (!peer) throw new Error("seat-stub: no fixture seat for " + session);
if (cfg.hello) await chatdRequest(cfg.socket, { verb: ${JSON.stringify(STUB_HELLO_VERB)}, session, peer, kind: "pi" });
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 60_000);
`;
	const path = join(opts.binDir, "pi");
	writeFileSync(path, script, { mode: 0o755 });
	return path;
}
