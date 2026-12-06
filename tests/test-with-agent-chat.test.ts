/**
 * bin/test-with-agent-chat, on fixtures. A temp origin repo stands in for pi-config, a
 * temp work clone of it stands in for the running checkout, and a temp dir stands in
 * for an agent-chat worktree. TEST_WITH_CMD replaces `bin/test`, so no suite runs; it
 * records the clone's link targets outside the clone.
 */

import { afterEach, describe, expect, it } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv } from "./helpers/subagent-env.ts";

const SCRIPT_SRC = join(import.meta.dir, "..", "bin", "test-with-agent-chat");
const RECORD_CMD =
	'for p in node_modules/agent-chat node_modules/@earendil-works node_modules/typebox; do printf "%s %s\\n" "$p" "$(readlink "$p")"; done > "$RECORD"';

const temps: string[] = [];
afterEach(() => {
	for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
	const r = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {
		cwd,
		encoding: "utf8",
		env: childEnv(),
	});
	if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout;
}

interface Fixture {
	/** Stands in for the running pi-config checkout; its bin/ holds the script. */
	work: string;
	/** The agent-chat dir the script is given. */
	agent: string;
	/** CROSS_TEST_DIR: where clones go. Not created up front. */
	cross: string;
	/** File the recording command writes the clone's link targets to. */
	record: string;
	/** The running checkout's live agent-chat link, which must survive a run. */
	live: string;
}

function fixture({ withNodeModules = true, withPackage = false, withRegistry = true } = {}): Fixture {
	const root = mkdtempSync(join(tmpdir(), "twac-"));
	temps.push(root);

	const origin = join(root, "origin");
	mkdirSync(origin);
	git(origin, ["init", "-q", "-b", "main"]);
	writeFileSync(join(origin, "README.md"), "pi-config stand-in\n");
	if (withPackage) {
		mkdirSync(join(origin, "extensions"));
		writeFileSync(join(origin, "extensions", "package.json"), '{"name":"stand-in","private":true}\n');
	}
	git(origin, ["add", "."]);
	git(origin, ["commit", "-q", "-m", "init"]);

	const work = join(root, "work");
	git(root, ["clone", "-q", origin, work]);
	mkdirSync(join(work, "bin"));
	const script = join(work, "bin", "test-with-agent-chat");
	copyFileSync(SCRIPT_SRC, script);
	chmodSync(script, 0o755);

	const live = join(root, "live-agent-chat");
	mkdirSync(join(work, "node_modules"));
	symlinkSync(live, join(work, "node_modules", "agent-chat"));
	if (withNodeModules) {
		mkdirSync(join(work, "node_modules", "@earendil-works"), { recursive: true });
		mkdirSync(join(work, "node_modules", "typebox"));
	}

	const agent = join(root, "agent-chat");
	mkdirSync(agent);
	if (withRegistry) mkdirSync(join(agent, "registry"));

	return { work, agent, cross: join(root, "cross"), record: join(root, "record.txt"), live };
}

function runScript(f: Fixture, dir: string, extra: Record<string, string> = {}) {
	return spawnSync("bash", [join(f.work, "bin", "test-with-agent-chat"), dir], {
		cwd: f.work,
		encoding: "utf8",
		timeout: 60_000,
		env: childEnv({ CROSS_TEST_DIR: f.cross, TEST_WITH_CMD: RECORD_CMD, RECORD: f.record, ...extra }),
	});
}

/** The same run, for a row that needs two in flight at once. */
function spawnScript(f: Fixture, extra: Record<string, string>) {
	return new Promise<{ status: number | null }>((resolve) => {
		const child = spawn("bash", [join(f.work, "bin", "test-with-agent-chat"), f.agent], {
			cwd: f.work,
			env: childEnv({ CROSS_TEST_DIR: f.cross, RECORD: f.record, ...extra }),
		});
		child.on("close", (status) => resolve({ status }));
	});
}

function crossClones(f: Fixture): string[] {
	if (!existsSync(f.cross)) return [];
	return readdirSync(f.cross).filter((n) => n.startsWith("pi-config-"));
}

describe("bin/test-with-agent-chat", () => {
	it("points the clone's links at the given agent-chat dir and this checkout's pi packages", () => {
		const f = fixture();
		const r = runScript(f, f.agent);
		expect(r.stderr).toBe("");
		expect(r.status).toBe(0);
		expect(readFileSync(f.record, "utf8")).toBe(
			[
				`node_modules/agent-chat ${f.agent}`,
				`node_modules/@earendil-works ${join(f.work, "node_modules", "@earendil-works")}`,
				`node_modules/typebox ${join(f.work, "node_modules", "typebox")}`,
				"",
			].join("\n"),
		);
	});

	it("removes the clone on success", () => {
		const f = fixture();
		const r = runScript(f, f.agent);
		expect(r.status).toBe(0);
		expect(crossClones(f)).toEqual([]);
	});

	it("two runs at one sha do not delete each other's clone", async () => {
		// Mutation: name the clone by sha alone and rm -rf it unconditionally. The second run
		// then deletes the first run's tree while its command is still inside it, so that run
		// exits nonzero and both report the same clone path.
		const f = fixture();
		// The probe reads a file the fixture origin commits, so it exits nonzero once the
		// clone it stands in is gone.
		const probe = (tag: string) => `sleep 1; printf "%s %s\\n" ${tag} "$PWD" >> "$RECORD"; test -f README.md`;
		const first = spawnScript(f, { TEST_WITH_CMD: probe("A") });
		await new Promise((r) => setTimeout(r, 300));
		const second = spawnScript(f, { TEST_WITH_CMD: probe("B") });
		const [a, b] = await Promise.all([first, second]);
		expect(a.status).toBe(0);
		expect(b.status).toBe(0);
		const dirs = readFileSync(f.record, "utf8").trim().split("\n").map((line) => line.split(" ")[1]);
		expect(dirs.length).toBe(2);
		expect(dirs[0]).not.toBe(dirs[1]);
	});

	it("a failed run keeps its clone, and a second failure at the same sha leaves both", () => {
		// Mutation: name the clone by sha alone and rm -rf it before cloning. The second run
		// then deletes the first run's leftover, so one directory is left instead of two.
		const f = fixture();
		const keptPath = (stderr: string) => {
			const found = /clone kept at (\S+)/.exec(stderr);
			if (!found) throw new Error(`no kept-clone path in stderr: ${stderr}`);
			return found[1];
		};
		const first = runScript(f, f.agent, { TEST_WITH_CMD: "false" });
		const second = runScript(f, f.agent, { TEST_WITH_CMD: "false" });
		expect(first.status).not.toBe(0);
		expect(second.status).not.toBe(0);
		const firstKept = keptPath(first.stderr);
		const secondKept = keptPath(second.stderr);
		expect(crossClones(f).length).toBe(2);
		expect(existsSync(firstKept)).toBe(true);
		expect(existsSync(secondKept)).toBe(true);
		expect(firstKept).not.toBe(secondKept);
	});

	it("leaves the running checkout's agent-chat link unchanged", () => {
		const f = fixture();
		expect(readlinkSync(join(f.work, "node_modules", "agent-chat"))).toBe(f.live);
		const r = runScript(f, f.agent);
		expect(r.status).toBe(0);
		expect(readlinkSync(join(f.work, "node_modules", "agent-chat"))).toBe(f.live);
	});

	it("installs the clone's extensions/ dependencies from its lockfile, in extensions/", () => {
		// Revert: drop the install step -> the shim records nothing, and the suite cannot resolve its packages.
		const f = fixture({ withPackage: true });
		const shims = join(f.work, "..", "shims");
		mkdirSync(shims);
		const calls = join(f.work, "..", "bun-calls");
		writeFileSync(join(shims, "bun"), `#!/bin/sh\necho "$PWD $@" >> "${calls}"\n`, { mode: 0o755 });
		const r = runScript(f, f.agent, { PATH: `${shims}:${process.env.PATH}` });
		expect(r.status).toBe(0);
		expect(readFileSync(calls, "utf8")).toMatch(/\/extensions install --frozen-lockfile/);
	});

	it("stops naming registry/ when the given dir has none", () => {
		const f = fixture({ withRegistry: false });
		const r = runScript(f, f.agent);
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain(`${f.agent}/registry`);
		expect(existsSync(f.record)).toBe(false);
		expect(crossClones(f)).toEqual([]);
	});

	it("stops naming node_modules when this checkout has none", () => {
		const f = fixture({ withNodeModules: false });
		const r = runScript(f, f.agent);
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain(`${f.work}/node_modules`);
		expect(existsSync(f.record)).toBe(false);
		expect(crossClones(f)).toEqual([]);
	});
});
