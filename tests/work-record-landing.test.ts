/**
 * WO-2026-094 — a record append lands where it gets committed, or fails loudly.
 *
 * The record's cwd is the tree that will be committed: the isolation worktree when the spawn has
 * one (the harness commits it, then removes it), else the spawner's repo root (whose own commit
 * carries the entry). A record written anywhere else is a change nobody commits — the WO-477/424
 * stray append lost ~44 and ~10 entry headings that way — so the close handler checks, after the
 * commit, that every entry this run wrote is in the tree being merged, and reports a failure that
 * names the record rather than a note.
 *
 * Every row drives the registered `subagent` tool against a temp repo holding the stand-in
 * `scripts/wo_record.py` (tests/helpers/wo-record-stub.ts), which writes into the repo that holds
 * the script — the real tool's `records_core.REPO` — and names the file it wrote. The child is a
 * stand-in `pi` that emits one text-only turn and exits, so the real close handler runs: record
 * writes, preCommitSteps, the close-time check, delivery.
 *
 * Run: bun test tests/work-record-landing.test.ts
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import subagentFactory, {
	_testSetLiveSessionCtx,
	dispatchTreeRefusal,
	metaPath,
	resolveRunningSession,
} from "../extensions/subagent-async/index.ts";
import { childEnv, scrubSubagentEnv } from "./helpers/subagent-env.ts";
import { STANDIN_EPILOGUE } from "./helpers/standin-epilogue.ts";
import { isolateSubagentWorktrees } from "./helpers/subagent-wt-root.ts";
import { WO_RECORD_STUB } from "./helpers/wo-record-stub.ts";
import { testPi } from "./helpers/fake-pi.ts";
import { withFacts } from "./helpers/with-facts.ts";
import { withFacts } from "./helpers/with-facts.ts";

// R1 spawns isolated out of a temp `wo-landing-repo-*`; its worktree belongs
// beside the temp repo, not in the real ~/Developer/wt/subagents, where it
// outlives the repo (tests/helpers/subagent-wt-root.ts).
const wtRoot = isolateSubagentWorktrees("pi-wo-landing-wt-");

const WO_FILE = "work-orders/WO-2026-001-demo.md";
const WO_ID = "WO-2026-001";
const RECORD_FILE = `work-orders/records/${WO_ID}.md`;
const REPORT = "Done.\n\n**deviations_from_spec:** none";

/** A `reference-transaction` hook that denies deleting a branch and nothing else: the worktree
 *  add/lock/unlock/remove of the sequence all pass, `git branch -D` is the step that fails. */
const DENY_BRANCH_DELETE_HOOK = `#!/bin/sh
if [ "$1" = "prepared" ]; then
	while read -r old new ref; do
		if [ "$new" = "0000000000000000000000000000000000000000" ] && [ "\${ref#refs/heads/}" != "$ref" ]; then
			echo "refusing to delete $ref" >&2
			exit 1
		fi
	done
fi
exit 0
`;

/** One text-only turn, then exit on the stdin close the harness sends a completed child. The
 *  session file is real so a resumed or recovered run would find a report there too. */
const STANDIN = `
import { appendFileSync, writeFileSync } from "node:fs";
process.stdin.setEncoding("utf8");
let prompted = false;
process.stdin.on("data", (d) => {
	for (const line of String(d).split("\\n")) {
		if (!line.trim()) continue;
		let msg;
		try { msg = JSON.parse(line); } catch { continue; }
		if (msg.type === "get_state") {
			writeFileSync("/tmp/standin-wo094-session.jsonl", JSON.stringify({
				type: "message", id: "a", parentId: null, timestamp: "2026-10-17T10:00:00.000Z",
				message: { role: "assistant", content: [{ type: "text", text: ${JSON.stringify(REPORT)} }] },
			}) + "\\n");
			process.stdout.write(JSON.stringify({
				type: "response", id: msg.id, success: true,
				data: { sessionId: "standin-wo094", sessionFile: "/tmp/standin-wo094-session.jsonl" },
			}) + "\\n");
		}
		if (msg.type === "prompt" && !prompted) {
			prompted = true;
			appendFileSync("/tmp/standin-wo094-prompt.txt", String(msg.message) + "\\n");
			setTimeout(() => {
				process.stdout.write(JSON.stringify({
					type: "message_end",
					message: {
						role: "assistant",
						stopReason: "stop",
						content: [{ type: "text", text: ${JSON.stringify(REPORT)} }],
						usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
					},
				}) + "\\n");
			}, 50);
		}
	}
});
process.stdin.on("end", () => process.exit(0));
setInterval(() => {}, 1 << 30);
`;

let fixtureRoot = "";
let argv1Before: string | undefined;
let agentDirBefore: string | undefined;
let restoreSubagentEnv: () => void = () => {};
const repos: string[] = [];
const spawned: string[] = [];

beforeAll(() => {
	restoreSubagentEnv = scrubSubagentEnv();
	fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wo-landing-"));
	const fakePi = path.join(fixtureRoot, "stand-in-pi.mjs");
	fs.writeFileSync(fakePi, STANDIN + STANDIN_EPILOGUE);
	argv1Before = process.argv[1];
	process.argv[1] = fakePi;

	const agentsDir = path.join(fixtureRoot, "agent", "agents");
	fs.mkdirSync(agentsDir, { recursive: true });
	fs.writeFileSync(
		path.join(agentsDir, "worker.md"),
		"---\nname: worker\ndescription: record-landing fixture\n---\n\nDo the work.\n",
	);
	// A reviewer-kind seat: the order check ranges over every spawn path that names an order, and a
	// reviewer's is one of them even though it writes no record.
	fs.writeFileSync(
		path.join(agentsDir, "reviewer.md"),
		"---\nname: reviewer\ndescription: record-landing reviewer fixture\nreviewer_kind: implementation\n---\n\nReview the work.\n",
	);
	agentDirBefore = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = path.join(fixtureRoot, "agent");
});

afterAll(() => {
	restoreSubagentEnv();
	if (argv1Before !== undefined) process.argv[1] = argv1Before;
	if (agentDirBefore === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = agentDirBefore;
	fs.rmSync(fixtureRoot, { recursive: true, force: true });
	for (const f of ["/tmp/standin-wo094-session.jsonl", "/tmp/standin-wo094-prompt.txt"]) {
		try { fs.rmSync(f, { force: true }); } catch { /* best-effort */ }
	}
});

afterEach(async () => {
	// The session this row faked has ended: clear the live slot before the next
	// row installs its own, so a delivery still in flight from a finished child
	// (the async worktree cleanup's warning, say) is dropped, logged, rather than
	// landing on the next row's stub. Production's `session_shutdown` does the
	// same clear.
	_testSetLiveSessionCtx(null);
	for (const sid of spawned.splice(0)) {
		const rs = resolveRunningSession(sid);
		if (rs) {
			if (rs.staleTimer) clearTimeout(rs.staleTimer);
			if (rs.silenceTimer) clearTimeout(rs.silenceTimer);
			try { rs.proc?.kill("SIGKILL"); } catch { /* already gone */ }
			const deadline = Date.now() + 10_000;
			while (resolveRunningSession(sid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
		}
		for (const f of [metaPath(sid), `/tmp/pi-subagent-${sid}.log`, `/tmp/pi-subagent-${sid}.sock`]) {
			try { fs.rmSync(f, { force: true }); } catch { /* best-effort */ }
		}
	}
	for (const repo of repos.splice(0)) {
		// A tree the close handler did not reach (a failed row) is still a real worktree.
		try {
			const list = git(repo, ["worktree", "list", "--porcelain"]);
			for (const line of list.split("\n").filter((l) => l.startsWith("worktree ") && l !== `worktree ${repo}`)) {
				const tree = line.slice("worktree ".length);
				git(repo, ["worktree", "unlock", tree]);
				git(repo, ["worktree", "remove", "--force", tree]);
			}
			for (const line of git(repo, ["branch", "--list", "pi-subagent-*"]).split("\n")) {
				const branch = line.replace(/^\*?\s*/, "").trim();
				if (branch) git(repo, ["branch", "-D", branch]);
			}
		} catch { /* repo already gone */ }
		fs.rmSync(repo, { recursive: true, force: true });
	}
});

afterAll(() => {
	wtRoot.dispose();
});

const GIT_ENV = () => childEnv({
	GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
});

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], env: GIT_ENV() }).trim();
}

function gitQuiet(cwd: string, args: string[]): string {
	try {
		return git(cwd, args);
	} catch {
		return "";
	}
}

/** A temp repo with the WO file committed — a worktree needs a HEAD to branch from.
 *  `ignoreRecords` makes the records directory invisible to a commit, the shape in which a record
 *  cannot reach the tree that gets committed. */
function makeRepo({ script = true, ignoreRecords = false } = {}): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "wo-landing-repo-"));
	repos.push(root);
	git(root, ["init", "-q", "-b", "main"]);
	fs.mkdirSync(path.join(root, "work-orders"));
	fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
	if (ignoreRecords) fs.writeFileSync(path.join(root, ".gitignore"), "work-orders/records/\n");
	if (script) {
		fs.mkdirSync(path.join(root, "scripts"));
		fs.writeFileSync(path.join(root, "scripts/wo_record.py"), WO_RECORD_STUB);
	}
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "base"]);
	return root;
}

/** A repo that adopted `*.md text eol=crlf` before the order was committed: git stores the
 *  order's clean (LF) blob and checks a CRLF copy out, so the bytes on disk hash to a blob the
 *  repository holds nowhere. `git hash-object -- <path>` applies the same clean filter in the
 *  parent checkout and in a worktree, so both name the committed blob. */
function makeCrlfRepo(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "wo-landing-crlf-"));
	repos.push(root);
	git(root, ["init", "-q", "-b", "main"]);
	// The row's premise is a CRLF working copy, not the box's global autocrlf setting.
	git(root, ["config", "core.autocrlf", "false"]);
	fs.mkdirSync(path.join(root, "work-orders"));
	fs.mkdirSync(path.join(root, "scripts"));
	fs.writeFileSync(path.join(root, "scripts/wo_record.py"), WO_RECORD_STUB);
	fs.writeFileSync(path.join(root, ".gitattributes"), "*.md text eol=crlf\n");
	fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "an eol attribute for markdown, then the order"]);
	// The refresh materialises the order with the CRLF the attribute asks for; without it the
	// working copy would still hold the LF bytes written above and the row would prove nothing.
	fs.rmSync(path.join(root, WO_FILE));
	git(root, ["checkout", "--", WO_FILE]);
	return root;
}

function piStub() {
	const sent: string[] = [];
	const tools = new Map<string, any>();
	const pi: any = testPi({
		events: { emit: () => {} },
		registerTool: (def: any) => tools.set(def.name, def),
		registerCommand: () => {},
		on: () => {},
		sendUserMessage: (text: string) => sent.push(text),
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
	});
	return { pi, tools, sent };
}

/** The real `subagent` tool through a stubbed pi, with the live-session ctx installed. */
function subagentTool(root: string) {
	const { pi, tools, sent } = piStub();
	subagentFactory(pi);
	const ctx: any = {
		cwd: root,
		ui: { setStatus: () => {}, notify: () => {}, setWidget: () => {}, clearStatus: () => {} },
		model: undefined,
		sessionManager: { getBranch: () => [], getEntries: () => [], getSessionId: () => "session-wo-094" },
	};
	// Delivery is skipped when no live session is set, and the close handler's record work is
	// what these rows read; the hook mirrors the session_start lifecycle, API included.
	_testSetLiveSessionCtx(ctx, pi);
	const execute = (params: Record<string, unknown>) =>
		tools.get("subagent").execute("tc", {
			agent: "worker", task: "Do the work.", cwd: root, isolate: true, review_policy: "skip", workOrderPath: WO_FILE, ...params,
		}, undefined, undefined, ctx);
	return { execute, sent, tools, ctx };
}

/** Wait for a child's close: its delivery, then the removal of the tree the close handler takes
 *  down after it. Returns whether both happened, so a delivery that stops arriving reds the row
 *  here rather than on a neighbour's stub, and a cleanup that no longer removes the tree is a
 *  regression, not a slower row. Both waits are bounded, so a child whose close never comes
 *  leaves the row to fail on its own assertions instead of stalling the file.
 *  The cleanup warning is not waited for: `postDeliveryCleanup` emits it after the tree is gone
 *  (worktree.ts), so a late one lands past this wait — afterEach clears the live session, which
 *  drops it instead of letting it reach the next row. */
async function settleChild(sid: string, sent: string[]): Promise<Settled> {
	// This child's own delivery, not merely the first message: a delivery still in flight from
	// another row's child would otherwise end the wait early.
	const delivered = () => sent.some((m) => m.includes(sid));
	const deadline = Date.now() + 30_000;
	while (!delivered() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
	const gotDelivery = delivered();
	const metaAtDelivery = metaSnapshot(sid);
	const metaFile = metaPath(sid);
	const tree = fs.existsSync(metaFile)
		? JSON.parse(fs.readFileSync(metaFile, "utf-8")).worktreePath
		: undefined;
	if (typeof tree !== "string" || !tree) {
		return { settled: gotDelivery, metaAtDelivery, metaAfterClose: metaSnapshot(sid) };
	}
	const cleanDeadline = Date.now() + 20_000;
	while (fs.existsSync(tree) && Date.now() < cleanDeadline) await new Promise((r) => setTimeout(r, 25));
	return {
		settled: gotDelivery && !fs.existsSync(tree),
		metaAtDelivery,
		metaAfterClose: metaSnapshot(sid),
	};
}

interface Settled {
	settled: boolean;
	/** The child's meta file as it was at its first delivery. */
	metaAtDelivery: string;
	/** The child's meta file after its close and tree removal. */
	metaAfterClose: string;
}

/** The meta file as it is on disk now, for a failure message. */
function metaSnapshot(sid: string): string {
	try {
		return fs.readFileSync(metaPath(sid), "utf-8");
	} catch (e) {
		return `<unreadable: ${(e as Error).message}>`;
	}
}

/** Spawn through the real tool and wait for the close handler's delivery. */
async function spawnAndClose(root: string, isolate: boolean, extra: Record<string, unknown> = {}) {
	const { execute, sent, tools, ctx } = subagentTool(root);
	const res = await execute({ isolate, ...extra });
	const match = /session: (subagent-[0-9a-f-]+)/.exec(String(res.content[0].text));
	if (!match) throw new Error(`spawn returned no session id:\n${res.content[0].text}`);
	const sid = match[1];
	spawned.push(sid);

	const settle = await settleChild(sid, sent);
	const facts = settleFacts(settle);
	withFacts(() => facts, () => expect(settle.settled).toBe(true));
	const meta = JSON.parse(fs.readFileSync(metaPath(sid), "utf-8"));
	return { sid, sent: sent.join("\n"), spawnText: String(res.content[0].text), meta, tools, ctx, facts };
}

/** The two meta snapshots a settled child leaves, for a failure message. */
function settleFacts(s: Settled): string {
	return `meta at first delivery: ${s.metaAtDelivery}\nmeta after close: ${s.metaAfterClose}`;
}

/** Spawn through the real tool and return its own text. A refused spawn starts no child, so
 *  there is no session and nothing to wait for. A regression that lets the spawn start leaves a
 *  live child; `settleChild` waits for its delivery and the removal of its tree here, so the
 *  neighbour never reds on this row's child. */
async function spawnRefused(root: string, params: Record<string, unknown>) {
	const { execute, sent } = subagentTool(root);
	const res = await execute(params);
	const text = String(res.content[0].text);
	const started = /session: (subagent-[0-9a-f-]+)/.exec(text);
	if (started) {
		// Register it so afterEach reaps the process the regression let start.
		spawned.push(started[1]);
		await settleChild(started[1], sent);
	}
	return { text, sent: sent.join("\n") };
}

/** The trees this file's own temp root holds — the ones a row must not leak. */
function treesUnderRoot(): string[] {
	return fs.readdirSync(wtRoot.root);
}

function blobOf(cwd: string, rel: string): string {
	return git(cwd, ["hash-object", "--", rel]);
}

/** The blob of the bytes on disk, bypassing every clean filter — the blob a byte-reading check
 *  would name, which an eol repo holds nowhere. */
function rawBlobOf(cwd: string, rel: string): string {
	return execFileSync("git", ["hash-object", "--stdin"], {
		cwd, input: fs.readFileSync(path.join(cwd, rel)), encoding: "utf-8", stdio: ["pipe", "pipe", "ignore"], env: GIT_ENV(),
	}).trim();
}

/** Whether this repo holds `blob` as an object. */
function holdsBlob(cwd: string, blob: string): boolean {
	try {
		git(cwd, ["cat-file", "-e", blob]);
		return true;
	} catch {
		return false;
	}
}

/** A refusal starts nothing and leaves nothing behind: no tree, no branch, no record. The reap
 *  that clears stray trees is meta-driven and a refused spawn writes no meta, so a leak here is
 *  permanent (decisions/subagents/058). */
function expectNothingLeftBehind(root: string, text: string, before: string[]) {
	const tree = /in the dispatch tree (\S+) \(/.exec(text)?.[1] ?? "";
	expect(tree).toContain(path.basename(root));
	expect(fs.existsSync(tree)).toBe(false);
	expect(treesUnderRoot().filter((n) => !before.includes(n))).toEqual([]);
	expect(git(root, ["worktree", "list", "--porcelain"]).match(/^worktree /gm)).toHaveLength(1);
	expect(git(root, ["branch", "--list", "pi-subagent-*"])).toBe("");
	expect(fs.existsSync(path.join(root, RECORD_FILE))).toBe(false);
}

/** The record file's content at a branch tip, or "" when the branch does not carry it. */
function committedRecord(root: string, branch: string): string {
	return gitQuiet(root, ["show", `${branch}:${RECORD_FILE}`]);
}

describe("pi-config#51 — the dispatch tree holds the order the parent read", () => {
	it("refuses a baseRef that predates the order, naming it, the tree and the base", async () => {
		// Owner ruling 2026-12-12 (pi-config#51): the child reads the order from the tree it runs
		// in, so a tree cut from a ref that never held it must not run. The pinned row asserted the
		// pre-ruling outcome instead — spawn, and seed the record from the parent while the child
		// runs with no order (the rejected alternative) — so the ruling rewrites it rather than
		// leaving it red. decisions/subagents/058.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "before the order"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "reserve the order"]);
		const parentHead = git(root, ["rev-parse", "HEAD"]);
		const before = treesUnderRoot();

		const { text, sent } = await spawnRefused(root, { isolate: true, baseRef });

		expect(text).toContain(`workOrderPath ${WO_FILE}`);
		expect(text).toContain(`the tree holds no ${WO_FILE}`);
		expect(text).toContain("Spawn aborted");
		// The base it was cut from, not the parent's HEAD: the two commits differ here.
		expect(text).toContain(baseRef.slice(0, 8));
		expect(text).not.toContain(parentHead.slice(0, 8));
		// A refusal is the answer, not a record failure discovered after the child started.
		expect(text).not.toContain("RECORD FAILURE");
		expect(text).not.toContain("session: subagent-");
		expect(sent).toBe("");

		// Nothing started and nothing was left behind.
		expectNothingLeftBehind(root, text, before);
	}, 120_000);

	it("refuses a baseRef whose copy of the order differs from the parent's", async () => {
		// An older committed copy is the same lie as a missing one: the tree holds a plausible
		// order the parent did not read.
		const root = makeRepo();
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nold body\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "an older copy of the order"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		const baseBlob = git(root, ["rev-parse", `${baseRef}:${WO_FILE}`]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "the order as the parent reads it"]);
		const parentBlob = blobOf(root, WO_FILE);
		expect(baseBlob).not.toBe(parentBlob);
		const before = treesUnderRoot();

		const { text, sent } = await spawnRefused(root, { isolate: true, baseRef });

		expect(text).toContain(`its copy is blob ${baseBlob}, not the parent's ${parentBlob}`);
		expect(text).toContain("Spawn aborted");
		expect(text).not.toContain("session: subagent-");
		expect(sent).toBe("");
		expectNothingLeftBehind(root, text, before);
	}, 120_000);

	it("refuses a baseRef whose copy of the order is not a file", async () => {
		// A directory at the order path is the shape a stray mkdir leaves: the path exists, so a
		// check by existence would pass, but the child can read no order out of it.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		fs.mkdirSync(path.join(root, WO_FILE));
		fs.writeFileSync(path.join(root, WO_FILE, "x"), "not the order\n");
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "a directory at the order path"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		fs.rmSync(path.join(root, WO_FILE), { recursive: true, force: true });
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "the order as the parent reads it"]);
		const before = treesUnderRoot();

		const { text, sent } = await spawnRefused(root, { isolate: true, baseRef });

		expect(text).toContain(`the tree's ${WO_FILE} is not a file`);
		expect(text).toContain("Spawn aborted");
		expect(text).not.toContain("session: subagent-");
		expect(sent).toBe("");
		expectNothingLeftBehind(root, text, before);
	}, 120_000);

	it("starts when the baseRef holds the order, and its record names the parent's blob", async () => {
		const root = makeRepo();
		git(root, ["checkout", "-q", "-b", "dispatch-base"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		git(root, ["checkout", "-q", "main"]);
		fs.writeFileSync(path.join(root, "later.txt"), "work after the order\n");
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "after the order"]);

		const { spawnText, sent, meta } = await spawnAndClose(root, true, { baseRef });

		expect(spawnText).not.toContain("Spawn aborted");
		expect(meta.worktreePath).toBeTruthy();
		expect(meta.workRecord).toEqual({ cwd: meta.worktreePath, woId: WO_ID });
		expect(committedRecord(root, meta.isolationBranch)).toContain(`wo_blob: ${blobOf(root, WO_FILE)}`);
		expect(sent).not.toContain("RECORD FAILURE");
	}, 120_000);

	it("allows an isolate:false spawn whose order is uncommitted", async () => {
		// The tree is the parent checkout itself, so its copy is the bytes the parent read.
		const root = makeRepo();
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nuncommitted body\n`);
		const blob = blobOf(root, WO_FILE);
		expect(blob).not.toBe(git(root, ["rev-parse", `HEAD:${WO_FILE}`]));

		const { sent, meta } = await spawnAndClose(root, false);

		expect(meta.worktreePath).toBeNull();
		expect(meta.workRecord).toEqual({ cwd: root, woId: WO_ID });
		expect(fs.readFileSync(path.join(root, RECORD_FILE), "utf-8")).toContain(`wo_blob: ${blob}`);
		expect(sent).not.toContain("RECORD FAILURE");
	}, 120_000);

	it("allows an isolated spawn with no baseRef whose uncommitted order is carried", async () => {
		// Same rule, other tree: the worktree branches off HEAD, which never held the order, but
		// the carry puts the parent's working copy in it — the bytes the parent read.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "before the order"]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);

		const { sent, meta } = await spawnAndClose(root, true);

		expect(meta.worktreePath).toBeTruthy();
		expect(meta.workRecord).toEqual({ cwd: meta.worktreePath, woId: WO_ID });
		expect(committedRecord(root, meta.isolationBranch)).toContain(`wo_blob: ${blobOf(root, WO_FILE)}`);
		expect(sent).not.toContain("RECORD FAILURE");
	}, 120_000);

	it("starts in an eol repo, and its record names the committed blob, not the bytes on disk", async () => {
		// `.gitattributes` `*.md text eol=crlf` (the `core.autocrlf=true` shape), effective before the
		// order's commit: git stores the clean LF blob and checks a CRLF copy out. Hashing the bytes
		// read named a blob no commit holds — tfd's landing check then reads the record's `--wo_blob`
		// as hand-edited on a legitimate dispatch. Both sides hash the path, so the clean filter
		// applies in each checkout and the blob is the one git holds.
		const root = makeCrlfRepo();
		const committed = git(root, ["rev-parse", `HEAD:${WO_FILE}`]);
		const raw = rawBlobOf(root, WO_FILE);
		expect(fs.readFileSync(path.join(root, WO_FILE), "utf-8")).toContain("\r\n");
		expect(blobOf(root, WO_FILE)).toBe(committed);
		expect(raw).not.toBe(committed);
		expect(holdsBlob(root, raw)).toBe(false);
		expect(git(root, ["status", "--porcelain"])).toBe("");

		const { spawnText, sent, meta } = await spawnAndClose(root, true);

		expect(spawnText).not.toContain("Spawn aborted");
		expect(meta.workRecord).toEqual({ cwd: meta.worktreePath, woId: WO_ID });
		expect(committedRecord(root, meta.isolationBranch)).toContain(`wo_blob: ${committed}`);
		expect(holdsBlob(root, committed)).toBe(true);
		expect(sent).not.toContain("RECORD FAILURE");
	}, 120_000);

	it("refuses an uncommitted order with the carry off: the tree genuinely lacks it", async () => {
		// `carryUncommitted: false` skips the overlay (worktree.ts), so a worktree cut from HEAD
		// holds no copy of an order HEAD never had. The check ranges over this spawn shape too.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "before the order"]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		const before = treesUnderRoot();

		const { text, sent } = await spawnRefused(root, { isolate: true, carryUncommitted: false });

		expect(text).toContain(`the tree holds no ${WO_FILE}`);
		expect(text).toContain("Spawn aborted");
		expect(text).not.toContain("session: subagent-");
		expect(sent).toBe("");
		expectNothingLeftBehind(root, text, before);
	}, 120_000);

	it("refuses a reviewer-kind spawn cut from a baseRef that predates the order", async () => {
		// The ruling ranges over every spawn path that passes workOrderPath, and a reviewer's tree
		// is one: it reads the order it reviews out of that tree, though it writes no record.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "before the order"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "reserve the order"]);
		const before = treesUnderRoot();

		const { text, sent } = await spawnRefused(root, { agent: "reviewer", baseRef });

		expect(text).toContain(`workOrderPath ${WO_FILE}`);
		expect(text).toContain(`the tree holds no ${WO_FILE}`);
		expect(text).toContain(baseRef.slice(0, 8));
		expect(text).not.toContain("session: subagent-");
		expect(sent).toBe("");
		expectNothingLeftBehind(root, text, before);
	}, 120_000);

	it("names the branch a refusal leaves behind when it cannot delete it", async () => {
		// decisions/subagents/058 promises a refusal leaves no tree behind, and nothing else reaps
		// one: the reap is meta-driven and a refused spawn writes no meta. A removal that fails must
		// therefore reach the caller in the refusal text. The tree itself cannot be made
		// undeletable mid-dispatch without stubbing the removal, but git refuses to delete a branch
		// a `reference-transaction` hook denies, which drives the same removal path into its branch
		// stage: the tree is gone and the branch is not.
		const root = makeRepo();
		fs.rmSync(path.join(root, WO_FILE));
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "before the order"]);
		const baseRef = git(root, ["rev-parse", "HEAD"]);
		fs.writeFileSync(path.join(root, WO_FILE), `# ${WO_ID} — demo\n\nbody\n`);
		git(root, ["add", "-A"]);
		git(root, ["commit", "-q", "-m", "reserve the order"]);
		const hook = path.join(root, ".git/hooks/reference-transaction");
		fs.mkdirSync(path.dirname(hook), { recursive: true });
		fs.writeFileSync(hook, DENY_BRANCH_DELETE_HOOK);
		fs.chmodSync(hook, 0o755);

		const { text } = await spawnRefused(root, { isolate: true, baseRef });
		fs.rmSync(hook);

		expect(text).toContain(`the tree holds no ${WO_FILE}`);
		const branch = /branch `([^`]+)` still exists/.exec(text)?.[1] ?? "";
		expect(branch).toContain("pi-subagent-");
		expect(text).toContain(`git branch -D ${branch}`);
		// The tree went; only the branch survived.
		const tree = /in the dispatch tree (\S+) \(/.exec(text)?.[1] ?? "";
		expect(fs.existsSync(tree)).toBe(false);
		expect(git(root, ["worktree", "list", "--porcelain"]).match(/^worktree /gm)).toHaveLength(1);
		expect(git(root, ["branch", "--list", branch]).trim()).toContain(branch);
		git(root, ["branch", "-D", branch]);
	}, 120_000);
});

describe("the refusal text (decisions/subagents/058)", () => {
	it("says to unlock a tree whose removal failed before removing it by hand", () => {
		// No fixture path drives this stage into a removal that fails (git refuses the branch
		// delete, not the remove), so its sentence is pinned on the composer (worktree.ts:510
		// returns it on an I/O failure): a failed remove re-locks the tree, and a reader told to
		// remove it without unlocking would be stuck.
		const text = dispatchTreeRefusal(
			{ relativePath: WO_FILE, absolutePath: `/wt/${WO_FILE}`, text: "", blob: "a".repeat(40) },
			{ path: "/wt/repo", base: "b".repeat(40), problem: `the tree holds no ${WO_FILE}` },
			{ stage: "remove", detail: "git worktree remove failed: exit 1", worktreePath: "/wt/repo-x", branch: "pi-subagent-x" },
		);
		expect(text).toContain("(remove: git worktree remove failed: exit 1)");
		expect(text).toContain("unlock it with `git worktree unlock /wt/repo-x`");
		expect(text).toContain("then remove it and branch `pi-subagent-x` by hand");
		expect(text).toContain("cut from a base that contains it");
		expect(text).toContain("turn carryUncommitted on");
	});
});

describe("R1 — an isolated spawn's record is in the branch's committed tree", () => {
	it("writes the dispatch and the completion into the worktree, which the harness commits", async () => {
		const root = makeRepo();
		const { sid, sent, meta, facts } = await spawnAndClose(root, true);

		withFacts(() => facts, () => {
			expect(meta.worktreePath).toBeTruthy();
			expect(meta.workRecord).toEqual({ cwd: meta.worktreePath, woId: WO_ID });

			const onBranch = committedRecord(root, meta.isolationBranch);
			expect(onBranch).toContain("## dispatch");
			expect(onBranch).toContain(`implementer: ${sid}`);
			expect(onBranch).toContain("## completion");
			// The parent checkout never saw it: the append went to the tree that commits.
			expect(fs.existsSync(path.join(root, RECORD_FILE))).toBe(false);
			expect(sent).not.toContain("RECORD FAILURE");
		});
	}, 120_000);
});

describe("R2 — a non-isolated spawn's record lands in the parent cwd", () => {
	it("writes it there, as a change the parent's own commit carries", async () => {
		const root = makeRepo();
		const { sid, sent, meta } = await spawnAndClose(root, false);

		expect(meta.worktreePath).toBeNull();
		expect(meta.workRecord).toEqual({ cwd: root, woId: WO_ID });
		const record = fs.readFileSync(path.join(root, RECORD_FILE), "utf-8");
		expect(record).toContain("## dispatch");
		expect(record).toContain(`implementer: ${sid}`);
		expect(record).toContain("## completion");
		// Tracked by the parent's repo as a pending change — the tree that gets committed.
		expect(git(root, ["status", "--porcelain", "-uall"])).toContain(`?? ${RECORD_FILE}`);
		expect(sent).not.toContain("RECORD FAILURE");
	}, 120_000);
});

describe("R3 — a record the commit does not carry is caught", () => {
	it("fails the close-time check and names the record and its state", async () => {
		// The observed bug's class: the append lands where the commit never reaches — the WO-477/424
		// stray append — and removing the worktree then destroys it. `git diff --quiet HEAD`
		// answers 0 for a path no commit holds, so this read as committed and nothing was reported.
		const root = makeRepo({ ignoreRecords: true });
		const { sent, meta } = await spawnAndClose(root, true);

		expect(meta.worktreePath).toBeTruthy();
		expect(sent).toContain("RECORD FAILURE");
		expect(sent).toContain(`${path.join(meta.worktreePath, RECORD_FILE)} is not committed in ${meta.worktreePath}`);
		// The parent's copy is not the stray one here: the record was written into the tree that
		// commits, and that tree's commit still does not carry it.
		expect(fs.existsSync(path.join(root, RECORD_FILE))).toBe(false);
		expect(committedRecord(root, meta.isolationBranch)).toBe("");
	}, 120_000);
});

describe("R4 — an entry missing at close fails the same way", () => {
	it("catches an append that no-ops, naming the entry and reporting it on the status surface", async () => {
		const root = makeRepo();
		// The tool's own no-op: it reports the entry as already recorded and writes nothing.
		fs.writeFileSync(path.join(root, "noop-on"), "completion");
		const { sid, sent, tools, ctx } = await spawnAndClose(root, true);

		expect(sent).toContain("RECORD FAILURE");
		expect(sent).toContain("missing completion(implementer=");
		// The close-time check can only run after the session left the running map, so the failure
		// is carried by the meta and a later status query reads it there (WO-2026-094 M3).
		const status = await tools.get("subagent_status").execute("ts", { session_id: sid }, undefined, undefined, ctx);
		expect(String(status.content[0].text)).toContain("RECORD FAILURE: record");
		expect(String(status.content[0].text)).toContain("missing completion(implementer=");
	}, 120_000);
});

describe("R4b — a record the harness cannot read is a failure, not a crash", () => {
	it("delivers the result with the failure named, after the work is committed", async () => {
		const root = makeRepo();
		// A summary whose entry list is not an entry list: the shape must fail, and it must fail
		// inside the close handler rather than throwing out of it.
		fs.writeFileSync(path.join(root, "summary-shape"), "entries-not-array");
		const { sent } = await spawnAndClose(root, true);

		expect(sent).toContain("RECORD FAILURE");
		expect(sent).toContain("not read, nothing written: summary carries no entries array");
		expect(sent).toContain("not readable in");
	}, 120_000);
});

describe("R6 — a dispatch append that failed survives the close", () => {
	it("is delivered with the result and stays on the status surface", async () => {
		const root = makeRepo();
		// The stub refuses the dispatch write, so this run has no record to complete: the spawn's
		// own result text is the only other place the failure appeared, and it is one shot
		// (WO-2026-094 round 3 — the same "downgraded to a note" class, one leg over).
		fs.writeFileSync(path.join(root, "fail-on"), "dispatch");
		const { sid, sent, meta, tools, ctx } = await spawnAndClose(root, false);

		expect(meta.workRecord).toBeUndefined();
		expect(sent).toContain("RECORD FAILURE: work-order record not written: stub refused dispatch");
		// The session has left the running map, so the meta is the only carrier a status query has.
		const status = await tools.get("subagent_status").execute("ts", { session_id: sid }, undefined, undefined, ctx);
		expect(String(status.content[0].text))
			.toContain("RECORD FAILURE: work-order record not written: stub refused dispatch");
	}, 120_000);
});

describe("R5 — a repo without wo_record.py gets no record and no failure", () => {
	it("spawns and delivers with neither", async () => {
		const root = makeRepo({ script: false });
		const { sent, spawnText, meta } = await spawnAndClose(root, false);

		expect(meta.workRecord).toBeUndefined();
		// Neither surface reports one: the spawn result and the delivered close message.
		expect(spawnText).not.toContain("RECORD FAILURE");
		expect(sent).not.toContain("RECORD FAILURE");
		expect(sent).not.toContain("work-order record");
		expect(fs.existsSync(path.join(root, RECORD_FILE))).toBe(false);
	}, 120_000);
});
