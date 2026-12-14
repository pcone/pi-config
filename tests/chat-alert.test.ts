/**
 * bin/lib/chat-alert.ts: stdin goes to chatd's sessionless `alert` verb with the argv recipient
 * (docs/reviews/tooling.md TL1). The socket is a stand-in the row owns, never the live chatd.
 */
import { afterEach, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const SCRIPT = join(import.meta.dir, "..", "bin", "lib", "chat-alert.ts");
let server: Server | undefined;
let dir: string | undefined;
afterEach(() => {
	server?.close();
	if (dir) rmSync(dir, { recursive: true, force: true });
});

/** A socket that answers ok and records each request line. */
async function standIn(): Promise<{ socket: string; seen: Record<string, unknown>[] }> {
	dir = mkdtempSync(join(tmpdir(), "chat-alert-"));
	const socket = join(dir, "chatd.sock");
	const seen: Record<string, unknown>[] = [];
	server = createServer((conn) => {
		conn.on("data", (chunk) => {
			const req = JSON.parse(chunk.toString().trim());
			seen.push(req);
			conn.write(`${JSON.stringify({ id: req.id, ok: true, result: {} })}\n`);
		});
	});
	await new Promise<void>((r) => server!.listen(socket, r));
	return { socket, seen };
}

it("sends stdin to the alert verb with the recipient from argv", async () => {
	const { socket, seen } = await standIn();
	const run = Bun.spawn(["bun", SCRIPT, "#bug-triage-tfd"], {
		env: { ...childEnv(), CHATD_SOCKET: socket }, stdin: new Blob(["red at abc123\n"]), stderr: "pipe",
	});
	expect(await run.exited).toBe(0);
	expect(seen).toEqual([{ id: 1, verb: "alert", to: "#bug-triage-tfd", text: "red at abc123" }]);
});

it("refuses a missing recipient and empty text without reaching the socket", async () => {
	const { socket, seen } = await standIn();
	const env = { ...childEnv(), CHATD_SOCKET: socket };
	const noTo = spawnSync("bun", [SCRIPT], { env, input: "x", encoding: "utf8" });
	expect(noTo.status).not.toBe(0);
	expect(noTo.stderr).toContain("chat-alert: usage");
	const empty = spawnSync("bun", [SCRIPT, "owner"], { env, input: "  \n", encoding: "utf8" });
	expect(empty.status).not.toBe(0);
	expect(empty.stderr).toContain("chat-alert: empty text");
	expect(seen).toEqual([]);
});

it("`owner` sends no recipient, so the verb DMs the owner", async () => {
	const { socket, seen } = await standIn();
	const run = Bun.spawn(["bun", SCRIPT, "owner"], {
		env: { ...childEnv(), CHATD_SOCKET: socket }, stdin: new Blob(["over the cap\n"]), stderr: "pipe",
	});
	expect(await run.exited).toBe(0);
	expect(seen).toEqual([{ id: 1, verb: "alert", text: "over the cap" }]);
});
