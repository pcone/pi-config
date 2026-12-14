/**
 * bin/lib/chatd_replay.py: record `quote` answers through a proxy, replay them from a snapshot.
 * The upstream chatd is a fake unix socket in this process; no row touches the live daemon.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createServer, connect, type Server } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

function run(
	args: string[],
	env: Record<string, string> = {},
	script = REPLAY,
): Promise<{ code: number | null; out: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn("python3", ["-I", script, ...args], { env: childEnv(env) });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		child.on("error", reject);
		child.on("close", (code) => resolve({ code, out }));
	});
}

/** A stand-in tfd checkout whose validator sends one `quote` and one other verb, then exits `code`. */
function standIn(dir: string, code = 1, diagnostic = ""): string {
	const checkout = join(dir, "tfd");
	mkdirSync(join(checkout, "scripts"), { recursive: true });
	writeFileSync(
		join(checkout, "scripts", "docs_validate.py"),
		`import json, os, socket, sys
sys.stderr.write(${JSON.stringify(diagnostic)}); sys.stderr.flush()
def ask(req):
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(os.environ["CHATD_SOCKET"])
        s.sendall((json.dumps(req) + "\\n").encode())
        return json.loads(s.makefile().readline())
out = [ask(${JSON.stringify(QUOTE)}), ask({"id": 2, "verb": "attach", "room": "!r:x"})]
json.dump(out, open("replies.json", "w"))
raise SystemExit(${code})
`,
	);
	return checkout;
}

/** Git with a fixed identity, so the fixture's commits need no host config. */
function git(cwd: string, ...args: string[]): string {
	const r = spawnSync(
		"git",
		["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
		{ cwd, encoding: "utf8", env: childEnv() },
	);
	if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
	return r.stdout.trim();
}

/** `record_at` has no CLI entry point: bin/burst-ci imports it as a module. */
const AT_DRIVER = `import importlib.util, sys
spec = importlib.util.spec_from_file_location("chatd_replay", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print("recorded", mod.record_at(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6]))
`;

/** A bare tfd mirror with two hamster commits, a feature/y head and, when asked, a bug-triage/x head.
 * The stand-in validator writes its ref evidence outside the tree, which record_at deletes. */
function mirrorFixture(dir: string, pin: boolean) {
	const work = join(dir, "work");
	const evidence = join(dir, "refs.txt");
	mkdirSync(join(work, "scripts"), { recursive: true });
	writeFileSync(
		join(work, "scripts", "docs_validate.py"),
		`import json, os, socket, subprocess
def ask(req):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.connect(os.environ["CHATD_SOCKET"])
        s.sendall((json.dumps(req) + "\\n").encode())
        return json.loads(s.makefile().readline())
refs = subprocess.run(["git", "for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes"],
                      check=True, capture_output=True, text=True).stdout
open(${JSON.stringify(evidence)}, "w").write(refs)
print(ask(${JSON.stringify(QUOTE)}))
`,
	);
	git(work, "init", "-q", "-b", "hamster");
	git(work, "add", "scripts/docs_validate.py");
	git(work, "commit", "-q", "-m", "validator");
	const root = git(work, "rev-parse", "HEAD");
	writeFileSync(join(work, "citation.md"), "cited\n");
	git(work, "add", "citation.md");
	git(work, "commit", "-q", "-m", "citation");
	const sha = git(work, "rev-parse", "HEAD");
	git(work, "checkout", "-q", "-b", "feature/y");
	writeFileSync(join(work, "feature.txt"), "y\n");
	git(work, "add", "feature.txt");
	git(work, "commit", "-q", "-m", "feature");
	const feature = git(work, "rev-parse", "HEAD");
	git(work, "checkout", "-q", "hamster");
	if (pin) git(work, "branch", "bug-triage/x");
	const mirror = join(dir, "mirror.git");
	git(dir, "init", "-q", "--bare", "-b", "hamster", mirror);
	git(work, "remote", "add", "origin", mirror);
	git(work, "push", "-q", "--all", "origin");
	const driver = join(dir, "drive.py");
	const scratch = join(dir, "scratch");
	const agentChat = join(dir, "agent-chat");
	mkdirSync(scratch);
	mkdirSync(agentChat);
	writeFileSync(driver, AT_DRIVER);
	return {
		mirror, sha, root, evidence, scratch, agentChat, driver, feature,
		head: pin ? git(mirror, "rev-parse", "bug-triage/x") : "",
		sock: join(dir, "up.sock"), out: join(dir, "snap.json"),
	};
}

type Fixture = ReturnType<typeof mirrorFixture>;

function refs(f: Fixture): string[] {
	return readFileSync(f.evidence, "utf8").trim().split("\n").filter(Boolean);
}

async function recordAt(f: Fixture) {
	fakeChatd(f.sock, []);
	return run(
		[REPLAY, f.mirror, f.sha, f.scratch, f.agentChat, f.out],
		{ CHATD_SOCKET: f.sock },
		f.driver,
	);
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

		expect(r.code).toBe(0); // the validator exited 1 on findings; that is not the recording's status
		expect(seen).toEqual([QUOTE]);
		const [quoted, other] = JSON.parse(readFileSync(join(checkout, "replies.json"), "utf8"));
		expect(quoted).toEqual({ id: 1, ...ANSWER });
		expect(other).toMatchObject({ id: 2, ok: false });
		const snap = JSON.parse(readFileSync(out, "utf8"));
		const { id: _id, ...request } = QUOTE;
		expect(snap).toEqual([{ request, reply: ANSWER }]);
	});

	it("accepts exit 1 from the validator and still writes the snapshot", async () => {
		const dir = tmp();
		const upstream = join(dir, "up.sock");
		fakeChatd(upstream, []);
		const out = join(dir, "snap.json");

		const r = await run(["record", standIn(dir, 1), out], { CHATD_SOCKET: upstream });

		expect(r.code).toBe(0);
		expect(r.out).toContain("recorded 1 quote answers");
		const { id: _id, ...request } = QUOTE;
		expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([{ request, reply: ANSWER }]);
	});

	it("raises naming exit 2 when the validator reaches no verdict", async () => {
		const dir = tmp();
		const upstream = join(dir, "up.sock");
		fakeChatd(upstream, []);
		const out = join(dir, "snap.json");

		const r = await run(["record", standIn(dir, 2), out], { CHATD_SOCKET: upstream });

		expect(r.code).not.toBe(0);
		expect(r.out).toContain("tfd's docs_validate reached no verdict (exit 2)");
		expect(existsSync(out)).toBe(false);
	});

	it("passes the validator's stderr through to the job log", async () => {
		const dir = tmp();
		const upstream = join(dir, "up.sock");
		fakeChatd(upstream, []);

		const r = await run(["record", standIn(dir, 1, "validator diagnostic"), join(dir, "snap.json")],
			{ CHATD_SOCKET: upstream });

		expect(r.code).toBe(0);
		expect(r.out).toContain("validator diagnostic");
	});

	it("raises when the live chatd is unreachable", async () => {
		const dir = tmp();
		const checkout = standIn(dir);
		const r = await run(["record", checkout, join(dir, "snap.json")], { CHATD_SOCKET: join(dir, "none.sock") });
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("recording failed");
	});
});

describe("record_at", () => {
	it("gives its validator origin/bug-triage refs and origin/hamster at the root commit", async () => {
		const f = mirrorFixture(tmp(), true);
		const r = await recordAt(f);

		expect(r.code).toBe(0);
		const lines = refs(f);
		expect(lines).toContain(`refs/remotes/origin/hamster ${f.root}`);
		expect(lines).toContain(`refs/remotes/origin/bug-triage/x ${f.head}`);
		expect(lines).toContain(`refs/remotes/origin/feature/y ${f.feature}`);
	});

	it("records with no bug-triage heads: origin/hamster at the root and no pin refs", async () => {
		const f = mirrorFixture(tmp(), false);
		const r = await recordAt(f);

		expect(r.code).toBe(0);
		const lines = refs(f);
		expect(lines).toContain(`refs/remotes/origin/hamster ${f.root}`);
		expect(lines).toContain(`refs/remotes/origin/feature/y ${f.feature}`);
		expect(lines.filter((line) => line.includes("bug-triage"))).toEqual([]);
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
