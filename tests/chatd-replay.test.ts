/**
 * bin/lib/chatd_replay.py: record `quote` answers through a proxy, replay them from a snapshot.
 * The upstream chatd is a fake unix socket in this process; no row touches the live daemon.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { spawn } from "node:child_process";
import { createServer, connect, type Server } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPLAY = join(import.meta.dir, "..", "bin", "lib", "chatd_replay.py");

const QUOTE = { id: 1, verb: "quote", room: "!r:x", event_id: "$e", text: "the words" };
const ANSWER = { ok: true, result: { sourced: true } };

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const c of cleanups.splice(0)) c();
});

function tmp(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "chatd-replay-test-")));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

/** A fake chatd: answers every `quote` with `answer` (id echoed), records each request line it gets. */
function fakeChatd(path: string, seen: unknown[]): Server {
	const server = createServer((conn) => {
		let buf = "";
		conn.on("data", (d) => {
			buf += d;
			if (!buf.includes("\n")) return;
			const req = JSON.parse(buf.split("\n")[0]);
			seen.push(req);
			conn.end(`${JSON.stringify({ id: req.id, ...ANSWER })}\n`);
		});
	});
	server.listen(path);
	cleanups.push(() => server.close());
	return server;
}

function exchange(path: string, request: unknown): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		const conn = connect(path);
		let buf = "";
		conn.on("connect", () => conn.write(`${JSON.stringify(request)}\n`));
		conn.on("data", (d) => {
			buf += d;
			if (buf.includes("\n")) {
				conn.destroy();
				resolve(JSON.parse(buf.split("\n")[0]));
			}
		});
		conn.on("error", reject);
	});
}

function run(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn("python3", ["-I", REPLAY, ...args], { env: childEnv(env) });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		child.on("error", reject);
		child.on("close", (code) => resolve({ code, out }));
	});
}

/** A stand-in tfd checkout whose validator sends one `quote` and one other verb, saving both replies. */
function standIn(dir: string): string {
	const checkout = join(dir, "tfd");
	mkdirSync(join(checkout, "scripts"), { recursive: true });
	writeFileSync(
		join(checkout, "scripts", "docs_validate.py"),
		`import json, os, socket
def ask(req):
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(os.environ["CHATD_SOCKET"])
        s.sendall((json.dumps(req) + "\\n").encode())
        return json.loads(s.makefile().readline())
out = [ask(${JSON.stringify(QUOTE)}), ask({"id": 2, "verb": "attach", "room": "!r:x"})]
json.dump(out, open("replies.json", "w"))
raise SystemExit(3)
`,
	);
	return checkout;
}

describe("record", () => {
	it("forwards only quote to chatd, records it, and answers the other verb with an error", async () => {
		const dir = tmp();
		const upstream = join(dir, "up.sock");
		const seen: unknown[] = [];
		fakeChatd(upstream, seen);
		const checkout = standIn(dir);
		const out = join(dir, "snap.json");

		const r = await run(["record", checkout, out], { CHATD_SOCKET: upstream });

		expect(r.code).toBe(0); // the validator exited 3; that is not the recording's status
		expect(seen).toEqual([QUOTE]);
		const [quoted, other] = JSON.parse(readFileSync(join(checkout, "replies.json"), "utf8"));
		expect(quoted).toEqual({ id: 1, ...ANSWER });
		expect(other).toMatchObject({ id: 2, ok: false });
		const snap = JSON.parse(readFileSync(out, "utf8"));
		const { id: _id, ...request } = QUOTE;
		expect(snap).toEqual([{ request, reply: ANSWER }]);
	});

	it("raises when the live chatd is unreachable", async () => {
		const dir = tmp();
		const checkout = standIn(dir);
		const r = await run(["record", checkout, join(dir, "snap.json")], { CHATD_SOCKET: join(dir, "none.sock") });
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("recording failed");
	});
});

describe("serve", () => {
	const ATTACH = { verb: "attach", room: "!r:x" };

	/** Start serve on a snapshot holding QUOTE and, hand-built, an `attach` (record never writes one). */
	async function served(dir: string): Promise<string> {
		const { id: _id, ...request } = QUOTE;
		const snap = join(dir, "snap.json");
		writeFileSync(snap, JSON.stringify([{ request, reply: ANSWER }, { request: ATTACH, reply: ANSWER }]));
		const sock = join(dir, "replay.sock");
		const child = spawn("python3", ["-I", REPLAY, "serve", snap, sock], { env: childEnv() });
		cleanups.push(() => child.kill());
		await new Promise<void>((resolve, reject) => {
			child.stdout.on("data", (d) => String(d).includes("ready") && resolve());
			child.on("close", () => reject(new Error("serve exited before ready")));
		});
		return sock;
	}

	it("answers a recorded request with the request's own id", async () => {
		const sock = await served(tmp());
		expect(await exchange(sock, { ...QUOTE, id: 7 })).toEqual({ id: 7, ...ANSWER });
	});

	it("answers a request missing from the snapshot with an error naming it", async () => {
		const sock = await served(tmp());
		const reply = await exchange(sock, { ...QUOTE, text: "other words" });
		expect(reply).toMatchObject({ id: 1, ok: false });
		expect(String(reply.error)).toContain("missing from the snapshot");
		expect(String(reply.error)).toContain("other words");
	});

	it("answers another verb with an error even when the snapshot holds it", async () => {
		const sock = await served(tmp());
		expect(await exchange(sock, { id: 3, ...ATTACH })).toMatchObject({ id: 3, ok: false });
	});
});
