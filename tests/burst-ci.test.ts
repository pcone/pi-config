/**
 * bin/burst-ci tick: the OVH stub, the box stub (a fake ssh and scp on PATH) and a fixture tfd repo.
 * Design: work-orders/WO-burst-ci.md (stage 1). No row reaches OVH, a box or chat: HOME, the
 * endpoint, the cache and the room sender are all under the test's temp root.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const BURST = join(import.meta.dir, "..", "bin", "burst-ci");
const PROJECT = "84e97b111cc248c4976ff86d0fb9aab9";
const BASE = ["box/row_615", "box/row_616"];
const ROOM = "#bug-triage-tfd";

const FAKE_SSH = `#!/bin/bash
# The box: records each call, checks out a sha, runs the suite from its fixture log.
echo "ssh $*" >> "$FAKE_BOX/calls.log"
cmd="\${@: -1}"
case "$cmd" in
  true) exit 0 ;;
  *Developer/tfd\\ checkout*) grep -oE 'Developer/tfd checkout -q [0-9a-f]+' <<<"$cmd" | awk '{print $NF}' > "$FAKE_BOX/sha"; exit 0 ;;
  *run-suite.sh*)
    sha=$(cat "$FAKE_BOX/sha")
    n=$(( $(cat "$FAKE_BOX/boot.$sha" 2>/dev/null || echo 0) + 1 ))
    echo "$n" > "$FAKE_BOX/boot.$sha"
    src="$FAKE_FIXTURES/$sha.$n.log"
    [ -f "$src" ] || src="$FAKE_FIXTURES/$sha.log"
    cp "$src" "$FAKE_BOX/suite.log" || exit 1
    rc=0; sed 's/\x1b\[[0-9;]*m//g' "$FAKE_BOX/suite.log" | grep -q '^FAIL' && rc=1
    echo "rc=$rc wall=1s" > "$FAKE_BOX/suite.done"; exit 0 ;;
  *suite.done*) cat "$FAKE_BOX/suite.done"; exit 0 ;;
  *) exit 0 ;;
esac
`;

const FAKE_SCP = `#!/bin/bash
# Ships files to the box, or fetches its suite.log. FAKE_SCP_FAIL makes a ship fail.
echo "scp $*" >> "$FAKE_BOX/calls.log"
last="\${@: -1}"; src="\${@: -2:1}"
case "$src" in
  debian@*:suite.log) cp "$FAKE_BOX/suite.log" "$last" ;;
  *) [ -n "\${FAKE_SCP_FAIL:-}" ] && exit 1 ;;
esac
exit 0
`;

const FAKE_POSTER = `#!/bin/bash
# The room sender: records the room and the text.
{ echo "ROOM $1"; cat; } >> "$FAKE_BOX/posts.log"
`;

interface Inst { id: string; name: string; created: string; status: string; }

interface World {
	root: string; home: string; bin: string; box: string; fixtures: string; cache: string;
	dev: string; tfd: string; poster: string; ovh: string; instances: Map<string, Inst>;
	reqs: { method: string; path: string }[]; server: ReturnType<typeof Bun.serve>;
	shas: string[];
	next: number;
}

const worlds: World[] = [];
const dirs: string[] = [];

afterEach(() => {
	for (const w of worlds.splice(0)) {
		w.server.stop(true);
		rmSync(w.root, { recursive: true, force: true });
	}
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
	const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd, encoding: "utf8", env: childEnv() });
	if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
}

function script(path: string, body: string): void {
	writeFileSync(path, body);
	chmodSync(path, 0o755);
}

/** A tfd origin whose hamster has n first-parent commits, land i adding land<i>.txt. */
function makeTfd(dir: string, n: number): string[] {
	mkdirSync(dir);
	git(dir, "init", "-q", "-b", "hamster");
	mkdirSync(join(dir, "scripts"));
	writeFileSync(join(dir, "scripts", "docs_validate.py"), "raise SystemExit(1)\n");
	const shas: string[] = [];
	for (let i = 1; i <= n; i++) {
		writeFileSync(join(dir, `land${i}.txt`), `${i}\n`);
		git(dir, "add", "-A");
		git(dir, "commit", "-q", "-m", `land ${i}`);
		shas.push(git(dir, "rev-parse", "HEAD"));
	}
	return shas;
}

/** `refresh_mirror` has no CLI entry point: bin/burst-ci is imported as a module. */
const REFRESH_DRIVER = `import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader("burst_ci", sys.argv[1])
spec = importlib.util.spec_from_loader("burst_ci", loader)
mod = importlib.util.module_from_spec(spec)
loader.exec_module(mod)
print(mod.refresh_mirror())
`;

/** One child: the real mirror refresh, then the real recording from that mirror. */
const CHAIN_DRIVER = `import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader("burst_ci", sys.argv[1])
spec = importlib.util.spec_from_loader("burst_ci", loader)
mod = importlib.util.module_from_spec(spec)
loader.exec_module(mod)
mod.refresh_mirror()
print(mod.chatd_replay.record_at(mod.MIRROR, mod.git("-C", mod.MIRROR, "rev-parse", "refs/heads/hamster"), mod.CACHE, sys.argv[2], sys.argv[3]))
`;

function refresh(cache: string, url: string): { status: number | null; out: string } {
	const r = spawnSync("python3", ["-I", "-c", REFRESH_DRIVER, BURST], {
		encoding: "utf8",
		env: childEnv({ BURST_CI_CACHE: cache, BURST_CI_TFD_URL: url }),
	});
	if (r.status !== 0) throw new Error(`refresh_mirror: ${r.stderr.trim()}`);
	return { status: r.status, out: r.stdout.trim() };
}

/** A bare tfd origin: hamster, a non-pin head and two pin heads. */
function makePinOrigin(dir: string) {
	const work = join(dir, "work");
	mkdirSync(work);
	git(work, "init", "-q", "-b", "hamster");
	mkdirSync(join(work, "scripts"));
	writeFileSync(join(work, "scripts", "docs_validate.py"), `import os, subprocess
refs = subprocess.run(["git", "for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes"],
                      check=True, capture_output=True, text=True).stdout
open(os.environ["CHAIN_EVIDENCE"], "w").write(refs)
raise SystemExit(1)
`);
	writeFileSync(join(work, "README"), "x\n");
	git(work, "add", "-A");
	git(work, "commit", "-q", "-m", "hamster");
	const rootCommit = git(work, "rev-parse", "HEAD");
	writeFileSync(join(work, "land"), "x\n");
	git(work, "add", "land");
	git(work, "commit", "-q", "-m", "land");
	const hamster = git(work, "rev-parse", "HEAD");
	git(work, "checkout", "-q", "-b", "feature/y");
	writeFileSync(join(work, "feature"), "y\n");
	git(work, "add", "feature");
	git(work, "commit", "-q", "-m", "feature");
	git(work, "checkout", "-q", "hamster");
	git(work, "checkout", "-q", "-b", "bug-triage/x");
	writeFileSync(join(work, "pin"), "x\n");
	git(work, "add", "pin");
	git(work, "commit", "-q", "-m", "pin x");
	const pin = git(work, "rev-parse", "HEAD");
	git(work, "checkout", "-q", "hamster");
	git(work, "checkout", "-q", "-b", "bug-triage/y");
	writeFileSync(join(work, "pin-y"), "y\n");
	git(work, "add", "pin-y");
	git(work, "commit", "-q", "-m", "pin y");
	const pin2 = git(work, "rev-parse", "HEAD");
	git(work, "checkout", "-q", "hamster");
	const url = join(dir, "origin.git");
	git(dir, "init", "-q", "--bare", "-b", "hamster", url);
	git(work, "remote", "add", "origin", url);
	git(work, "push", "-q", "--all", "origin");
	return { work, url, rootCommit, hamster, pin, pin2 };
}

function makeRepo(dir: string): void {
	mkdirSync(dir, { recursive: true });
	git(dir, "init", "-q", "-b", "main");
	writeFileSync(join(dir, "README"), "x\n");
	git(dir, "add", "-A");
	git(dir, "commit", "-q", "-m", "init");
}

/**
 * A fixture log whose FAIL lines are `fails`, in the suite.log form the box writes (ANSI included).
 * With `attempt`, it is the log of that boot of sha (`<sha>.<n>.log`); without, the fallback for every boot.
 */
function writeLog(w: World, sha: string, fails: string[], attempt?: number): void {
	const lines = fails.map((r) => `\x1b[0;31mFAIL\x1b[0m  ${r}  (tfd exited with code -8)`);
	lines.push(`  folded:     5968 passed · ${fails.length} failed · 2 nyi-passed · 4 skip`);
	writeFileSync(join(w.fixtures, `${sha}${attempt ? `.${attempt}` : ""}.log`), `${lines.join("\n")}\n`);
}

function instance(id: string, name: string, ageSeconds: number): Inst {
	return { id, name, created: new Date(Date.now() - ageSeconds * 1000).toISOString(), status: "ACTIVE" };
}

/** A stub OVH API: one project, a flavor, an image, an ssh key, and an instance table. */
function world(n: number, seeded: Inst[] = []): World {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "burst-ci-test-")));
	const w = {
		root, home: join(root, "home"), bin: join(root, "bin"), box: join(root, "box"),
		fixtures: join(root, "fixtures"), cache: join(root, "cache"), dev: join(root, "dev"),
		tfd: join(root, "tfd-origin"), poster: join(root, "bin", "poster"), ovh: "",
		instances: new Map(seeded.map((i) => [i.id, i])), reqs: [] as { method: string; path: string }[],
		server: undefined as unknown as ReturnType<typeof Bun.serve>, shas: [] as string[], next: 0,
	};
	for (const d of [w.home, w.bin, w.box, w.fixtures, w.dev]) mkdirSync(d, { recursive: true });
	writeFileSync(join(w.home, ".ovh.conf"), "[default]\nendpoint=ovh-eu\n\n[ovh-eu]\napplication_key=AK\napplication_secret=AS\nconsumer_key=CK\n");
	script(join(w.bin, "ssh"), FAKE_SSH);
	script(join(w.bin, "scp"), FAKE_SCP);
	script(w.poster, FAKE_POSTER);
	makeRepo(join(w.dev, "agent-chat"));
	makeRepo(join(w.dev, "pi-config"));
	w.shas = makeTfd(w.tfd, n);
	const p = `/cloud/project/${PROJECT}`;
	w.server = Bun.serve({
		port: 0,
		async fetch(req) {
			const u = new URL(req.url);
			const path = u.pathname.replace(/^\/1\.0/, "") + u.search;
			w.reqs.push({ method: req.method, path });
			const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
			if (path === "/auth/time") return new Response(String(Math.floor(Date.now() / 1000)));
			if (path.startsWith(`${p}/flavor`)) return json([{ id: "fl1", name: "c3-32-flex" }]);
			if (path.startsWith(`${p}/snapshot`)) return json([{ id: "img1", name: "tfd-burst-20261214" }]);
			if (path === `${p}/sshkey`) return json([{ id: "key1", name: "tfd-box-burst", regions: ["SYD1"] }]);
			if (path === `${p}/instance` && req.method === "GET") return json([...w.instances.keys()]);
			if (path === `${p}/instance` && req.method === "POST") {
				const body = (await req.json()) as { name: string };
				const id = `new-${++w.next}`;
				w.instances.set(id, { id, name: body.name, created: new Date().toISOString(), status: "ACTIVE" });
				return json({ id });
			}
			const m = path.match(new RegExp(`^${p}/instance/([^/?]+)$`));
			if (m && req.method === "GET") {
				const inst = w.instances.get(m[1]);
				if (!inst) return new Response("gone", { status: 404 });
				return json({ ...inst, ipAddresses: [{ ip: "192.0.2.10", version: 4, type: "public" }] });
			}
			if (m && req.method === "DELETE") {
				w.instances.delete(m[1]);
				return json(null);
			}
			return new Response(`no route ${req.method} ${path}`, { status: 404 });
		},
	});
	w.ovh = `http://127.0.0.1:${w.server.port}`;
	worlds.push(w);
	return w;
}

function seedState(w: World, st: { sha: string; fails: string[] }): void {
	mkdirSync(w.cache, { recursive: true });
	writeFileSync(join(w.cache, "state.json"), JSON.stringify({ rc: st.fails.length ? 1 : 0, ...st }));
}

function setTip(w: World, sha: string): void {
	git(w.tfd, "update-ref", "refs/heads/hamster", sha);
}

/** Async: the stub OVH server runs in this process, so a blocking spawn would never be answered. */
function tick(w: World, extra: Record<string, string | undefined> = {}): Promise<{ code: number | null; out: string }> {
	const env = childEnv({
		HOME: w.home, PATH: `${w.bin}:${process.env.PATH}`, OVH_API_BASE: `${w.ovh}/1.0`,
		BURST_CI_CACHE: w.cache, BURST_CI_DEV: w.dev, BURST_CI_TFD_URL: w.tfd,
		BURST_CI_POST_CMD: w.poster, FAKE_BOX: w.box, FAKE_FIXTURES: w.fixtures,
		CHATD_SOCKET: "/nonexistent/x.sock", ...extra,
	});
	return new Promise((resolve, reject) => {
		const child = spawn("python3", ["-I", BURST, "tick"], { env });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		const timer = setTimeout(() => child.kill(), 60_000);
		child.on("error", reject);
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, out });
		});
	});
}

const boots = (w: World) => w.reqs.filter((r) => r.method === "POST" && r.path.endsWith("/instance")).length;
const deletes = (w: World) => w.reqs.filter((r) => r.method === "DELETE").map((r) => r.path.split("/").pop());
const posts = (w: World) => (existsSync(join(w.box, "posts.log")) ? readFileSync(join(w.box, "posts.log"), "utf8") : "");
const state = (w: World) => JSON.parse(readFileSync(join(w.cache, "state.json"), "utf8"));

describe("refresh_mirror", () => {
	const fixture = () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "burst-mirror-test-")));
		dirs.push(root);
		const origin = makePinOrigin(root);
		return { root, ...origin, cache: join(root, "cache"), mirror: join(root, "cache", "tfd.git") };
	};

	it("clones one branch but carries the origin's pin heads in the mirror", () => {
		const f = fixture();

		const r = refresh(f.cache, f.url);

		expect(r.out).toBe(f.hamster);
		expect(git(f.mirror, "rev-parse", "refs/heads/bug-triage/x")).toBe(f.pin);
		expect(git(f.mirror, "rev-parse", "refs/heads/bug-triage/y")).toBe(f.pin2);
		const heads = git(f.mirror, "for-each-ref", "--format=%(refname)", "refs/heads").split("\n");
		expect(heads).not.toContain("refs/heads/feature/y");
	});

	it("a later refresh force-updates a rewritten pin head in the mirror", () => {
		const f = fixture();
		refresh(f.cache, f.url);
		git(f.work, "checkout", "-q", "bug-triage/x");
		writeFileSync(join(f.work, "pin"), "moved\n");
		git(f.work, "add", "pin");
		git(f.work, "commit", "-q", "--amend", "-m", "moved pin");
		const moved = git(f.work, "rev-parse", "HEAD");
		expect(moved).not.toBe(f.pin);
		git(f.work, "push", "-q", "--force", "origin", "bug-triage/x");

		refresh(f.cache, f.url);

		expect(git(f.mirror, "rev-parse", "refs/heads/bug-triage/x")).toBe(moved);
	});

	it("hands the mirror's pin heads to the validator's checkout", () => {
		const f = fixture();
		const evidence = join(f.root, "chain-refs.txt");
		const agentChat = join(f.root, "agent-chat");
		mkdirSync(agentChat);

		const r = spawnSync("python3", ["-I", "-c", CHAIN_DRIVER, BURST, agentChat, join(f.root, "snap.json")], {
			encoding: "utf8",
			env: childEnv({ BURST_CI_CACHE: f.cache, BURST_CI_TFD_URL: f.url, CHAIN_EVIDENCE: evidence }),
		});

		expect(r.status).toBe(0); // r.stderr names a failure in the driver or the recorder
		const lines = readFileSync(evidence, "utf8").trim().split("\n");
		expect(lines).toContain(`refs/remotes/origin/hamster ${f.rootCommit}`);
		expect(lines).toContain(`refs/remotes/origin/bug-triage/x ${f.pin}`);
		expect(lines).toContain(`refs/remotes/origin/bug-triage/y ${f.pin2}`);
	});
});

describe("bin/burst-ci tick", () => {
	it("an unchanged tip boots nothing", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[1], fails: BASE });
		setTip(w, w.shas[1]);
		const r = await tick(w);
		expect(r.code).toBe(0);
		expect(boots(w)).toBe(0);
	}, 30_000);

	it("a moved tip boots one box and records its state", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		writeLog(w, w.shas[0], BASE);
		writeLog(w, w.shas[1], BASE);
		setTip(w, w.shas[1]);
		const r = await tick(w);
		expect(r.code).toBe(0);
		expect(boots(w)).toBe(1);
		expect(deletes(w)).toEqual(["new-1"]);
		expect(state(w)).toMatchObject({ sha: w.shas[1], rc: 1, fails: BASE });
	}, 30_000);

	it("ships the chatd snapshot and replay server, and runs the suite with CHATD_SOCKET at the replay", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		writeLog(w, w.shas[0], BASE);
		writeLog(w, w.shas[1], BASE);
		setTip(w, w.shas[1]);
		expect((await tick(w)).code).toBe(0);
		const calls = readFileSync(join(w.box, "calls.log"), "utf8").split("\n");
		const scp = calls.find((l) => l.startsWith("scp") && l.includes("chatd-snapshot.json"));
		expect(scp).toContain("chatd_replay.py");
		const suite = calls.find((l) => l.startsWith("ssh") && l.includes("run-suite.sh"));
		expect(suite).toContain("CHATD_SOCKET=$sock ~/run-suite.sh");
		expect(suite).toContain("chatd_replay.py serve");
		expect(readdirSync(w.cache).filter((n) => n.startsWith("tfd-"))).toEqual([]); // the temporary checkout is gone
	}, 30_000);

	it("the same FAIL set posts nothing", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		writeLog(w, w.shas[0], BASE);
		writeLog(w, w.shas[1], BASE);
		setTip(w, w.shas[1]);
		expect((await tick(w)).code).toBe(0);
		expect(posts(w)).toBe("");
		expect(existsSync(join(w.cache, "misses.jsonl"))).toBe(false);
	}, 30_000);

	it("a changed set bisects to the first landing that changed it and posts once", async () => {
		const w = world(5);
		seedState(w, { sha: w.shas[0], fails: BASE });
		const changed = [...BASE, "box/row_new"];
		w.shas.forEach((sha, i) => writeLog(w, sha, i < 2 ? BASE : changed));
		const r = await tick(w);
		expect(r.code).toBe(0);
		const lines = posts(w).split("\n");
		expect(lines.filter((l) => l === `ROOM ${ROOM}`)).toHaveLength(1);
		const text = lines.slice(1).join("\n");
		expect(text).toContain(w.shas[2].slice(0, 9));
		expect(text).toContain("land 3");
		expect(text).toContain("box/row_new");
		expect(state(w).sha).toBe(w.shas[4]);
		expect(boots(w)).toBe(4); // the tip, its confirming second run, then the bisect's midpoint and its lower half
	}, 30_000);

	it("a flake logs to flakes.jsonl, records the tip, boots two boxes and posts nothing", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		writeLog(w, w.shas[1], [BASE[0], "box/row_new"], 1);
		writeLog(w, w.shas[1], BASE, 2);
		setTip(w, w.shas[1]);
		const r = await tick(w);
		expect(r.code).toBe(0);
		expect(boots(w)).toBe(2);
		expect(deletes(w)).toEqual(["new-1", "new-2"]);
		expect(posts(w)).toBe("");
		const flakes = readFileSync(join(w.cache, "flakes.jsonl"), "utf8").trim().split("\n");
		expect(flakes).toHaveLength(1);
		const entry = JSON.parse(flakes[0]);
		expect(entry).toMatchObject({ kind: "flake", tip: w.shas[1], added: ["box/row_new"], removed: ["box/row_616"] });
		expect(entry.runs).toHaveLength(2);
		expect(state(w)).toMatchObject({ sha: w.shas[1], fails: BASE });
	}, 30_000);

	it("an unstable tip logs all three sets, leaves state alone and posts nothing", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		writeLog(w, w.shas[1], [BASE[0], "box/row_new"], 1);
		writeLog(w, w.shas[1], ["box/row_other"], 2);
		setTip(w, w.shas[1]);
		const r = await tick(w);
		expect(r.code).toBe(0);
		expect(boots(w)).toBe(2);
		expect(posts(w)).toBe("");
		expect(existsSync(join(w.cache, "misses.jsonl"))).toBe(false);
		const flakes = readFileSync(join(w.cache, "flakes.jsonl"), "utf8").trim().split("\n");
		expect(flakes).toHaveLength(1);
		expect(JSON.parse(flakes[0])).toMatchObject({
			kind: "unstable", tip: w.shas[1], baseline: BASE, first: [BASE[0], "box/row_new"], second: ["box/row_other"],
		});
		expect(state(w)).toMatchObject({ sha: w.shas[0], fails: BASE });
	}, 30_000);

	it("the bisect records the culprit, the tip, the changed rows and its files in misses.jsonl", async () => {
		const w = world(5);
		seedState(w, { sha: w.shas[0], fails: BASE });
		const changed = [...BASE, "box/row_new"];
		w.shas.forEach((sha, i) => writeLog(w, sha, i < 2 ? BASE : changed));
		expect((await tick(w)).code).toBe(0);
		const miss = readFileSync(join(w.cache, "misses.jsonl"), "utf8").trim().split("\n");
		expect(miss).toHaveLength(1);
		expect(JSON.parse(miss[0])).toEqual({
			culprit: w.shas[2], tip: w.shas[4], added: ["box/row_new"], removed: [], files: ["land3.txt"],
		});
	}, 30_000);

	it("the instance is deleted when the run raises", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		setTip(w, w.shas[1]);
		const r = await tick(w, { FAKE_SCP_FAIL: "1" });
		expect(r.code).not.toBe(0);
		expect(boots(w)).toBe(1);
		expect(deletes(w)).toEqual(["new-1"]);
		expect(w.instances.has("new-1")).toBe(false);
		expect(state(w).sha).toBe(w.shas[0]);
	}, 30_000);

	it("the watchdog deletes an old burst-* instance and leaves the others", async () => {
		const w = world(2, [
			instance("old", "burst-tfd-aaaaaaaaa-c3-32-flex", 2 * 3600),
			instance("young", "burst-tfd-bbbbbbbbb-c3-32-flex", 600),
			instance("box", "tfd-box", 5 * 3600),
		]);
		seedState(w, { sha: w.shas[1], fails: BASE });
		setTip(w, w.shas[1]);
		expect((await tick(w)).code).toBe(0);
		expect(deletes(w)).toEqual(["old"]);
		expect([...w.instances.keys()].sort()).toEqual(["box", "young"]);
	}, 30_000);

	it("a tick that finds the lock held boots nothing", async () => {
		const w = world(2);
		seedState(w, { sha: w.shas[0], fails: BASE });
		setTip(w, w.shas[1]);
		mkdirSync(w.cache, { recursive: true });
		const holder: ChildProcess = spawn("python3", ["-I", "-c",
			"import fcntl,sys,time; f=open(sys.argv[1],'w'); fcntl.flock(f, fcntl.LOCK_EX); print('locked', flush=True); time.sleep(30)",
			join(w.cache, "tick.lock")], { env: childEnv(), stdio: ["ignore", "pipe", "ignore"] });
		try {
			await new Promise<void>((resolve) => holder.stdout?.once("data", () => resolve()));
			const r = await tick(w);
			expect(r.code).toBe(0);
			expect(r.out).toContain("another tick is running");
			expect(boots(w)).toBe(0);
		} finally {
			holder.kill();
		}
	}, 30_000);
});
