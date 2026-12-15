/**
 * `bin/setup` — the one script that makes a checkout runnable on a machine
 * (owner-approved Linux support, 2026-11-26): the `~/.pi/agent` symlinks pi
 * reads, the `node_modules` links into the globally installed pi, and one line
 * stating whether baba is available here.
 *
 * Every row runs the real script against a skeleton repo in a temp dir, with
 * `HOME` moved and `npm` / `uname` / `bun` replaced on `PATH`, so nothing here
 * touches the checkout's own node_modules or the real `~/.pi/agent`.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";
import { run, writeShims } from "./helpers/setup-shims.ts";

const SETUP = join(import.meta.dir, "..", "bin", "setup");
const HOOK = join(import.meta.dir, "..", "bin", "pre-push");
const INSTALL_SH = join(import.meta.dir, "..", "bin", "lib", "install.sh");
const SYSTEMD_DIR = join(import.meta.dir, "..", "systemd");
const SYSTEMD_FILES = ["heavy.slice", "scratch-sweep.service", "scratch-sweep.timer", "reaper.service", "reaper.timer", "seat-supervisor.service", "seat-supervisor.timer", "burst-ci.service", "burst-ci.timer", "transcript-backup.service", "transcript-backup.timer"];
const SWEEP = join(import.meta.dir, "..", "bin", "scratch-sweep");
const BACKUP = join(import.meta.dir, "..", "bin", "transcript-backup");
const REAP = join(import.meta.dir, "..", "bin", "reap");
const SUPERVISE = join(import.meta.dir, "..", "bin", "supervise-seats");
const HEAVY_SLOT = join(import.meta.dir, "..", "bin", "heavy_slot.py");
const CARGO = join(import.meta.dir, "..", "bin", "cargo");
/** The calls a main-checkout run makes for the units: the timer's enable, after the reload. */
const TIMER_ENABLE =
	"--user daemon-reload\n--user enable --now scratch-sweep.timer\n--user daemon-reload\n--user enable --now reaper.timer\n--user daemon-reload\n--user enable --now seat-supervisor.timer\n--user daemon-reload\n--user enable --now transcript-backup.timer\n";
/** name in `~/.pi/agent` -> the repo path it links to. */
const AGENT_LINKS: Record<string, string> = {
	agents: "agents",
	"APPEND_SYSTEM.md": "APPEND_SYSTEM.md",
	"auto-checkpoint.json": ".pi/auto-checkpoint.json",
	extensions: "extensions",
	"keybindings.json": "keybindings.json",
	"mcp.json": "mcp.json",
	"models.json": "models.json",
	prompts: "prompts",
	rules: "rules",
	"settings.json": "settings.json",
	skills: "skills",
	themes: "themes",
	"trust.json": "trust.json",
};
const AGENT_ENTRIES = Object.keys(AGENT_LINKS);
const PI_PACKAGES = ["pi-coding-agent", "pi-agent-core", "pi-ai", "pi-tui"];

const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

interface Skeleton {
	root: string;
	repo: string;
	home: string;
	bin: string;
	globalRoot: string;
	bunCalls: string;
}

async function skeleton(opts: {
	/** Omit one package from the fake global install. */
	missingPackage?: string;
	/**
	 * `"repo"` links baba at a real dir, `"dangling"` at a missing one, `"dir"` puts a real
	 * directory where the link belongs (baba cloned in place), `"absent"` leaves nothing.
	 */
	baba?: "repo" | "dangling" | "dir" | "absent";
	/** Platform `uname -s` answers. */
	platform?: string;
	/** The `extensions` array of the repo's settings.json. */
	settingsExtensions?: string[];
	/** Put a real file where `~/.pi/agent/settings.json`'s link belongs. */
	realSettingsFile?: boolean;
	/** Omit typebox from the fake global pi, so the second link's target is missing. */
	missingTypebox?: boolean;
	/** Leave `npm` off PATH so `GLOBAL_MODULES` is the only way to resolve pi. */
	noNpm?: boolean;
	/** Leave `extensions/node_modules` out, so the install has to run `bun install`. */
	extensionsInstalled?: boolean;
	/** Put the checkout in a clone outside `$HOME/Developer/pi-config`. Default: at that path. */
	outside?: boolean;
	/** Leave `~/Developer/agent-chat` uncloned (the default clones it into the fake home). */
	noAgentChat?: boolean;
}): Promise<Skeleton> {
	const root = await mkdtemp(join(tmpdir(), "pi-setup-"));
	roots.push(root);
	const home = join(root, "home");
	const repo = opts.outside ? join(root, "clone", "pi-config") : join(home, "Developer", "pi-config");
	const bin = join(root, "bin");
	const globalRoot = join(root, "npm-global", "@earendil-works");
	await mkdir(join(repo, "bin"), { recursive: true });
	await mkdir(join(repo, "extensions"), { recursive: true });
	if (opts.extensionsInstalled !== false) await mkdir(join(repo, "extensions", "node_modules"), { recursive: true });
	await mkdir(home, { recursive: true });
	if (!opts.noAgentChat) await mkdir(join(home, "Developer", "agent-chat"), { recursive: true });
	await mkdir(bin, { recursive: true });
	for (const source of Object.values(AGENT_LINKS)) {
		if (source === "extensions") continue;
		const path = join(repo, source);
		if (["agents", "prompts", "rules", "skills", "themes"].includes(source)) await mkdir(path, { recursive: true });
		else {
			await mkdir(join(path, ".."), { recursive: true });
			await writeFile(path, "{}\n");
		}
	}

	// The fake global pi: pi-coding-agent at the top, its dependencies nested the
	// way a real global install puts them, typebox under pi-coding-agent.
	await mkdir(join(globalRoot, "pi-coding-agent", "node_modules", "@earendil-works"), { recursive: true });
	await writeFile(join(globalRoot, "pi-coding-agent", "package.json"), '{"name":"@earendil-works/pi-coding-agent"}\n');
	for (const pkg of PI_PACKAGES) {
		if (pkg === opts.missingPackage) continue;
		const dir = pkg === "pi-coding-agent" ? join(globalRoot, "pi-coding-agent") : join(globalRoot, "pi-coding-agent", "node_modules", "@earendil-works", pkg);
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, "package.json"), JSON.stringify({ name: `@earendil-works/${pkg}` }));
	}
	if (!opts.missingTypebox) {
		await mkdir(join(globalRoot, "pi-coding-agent", "node_modules", "typebox"), { recursive: true });
		await writeFile(join(globalRoot, "pi-coding-agent", "node_modules", "typebox", "package.json"), '{"name":"typebox"}');
	}

	// baba: the tracked symlink into the baba-pi repo.
	if (opts.baba === "dir") {
		await mkdir(join(repo, "extensions", "baba"), { recursive: true });
	} else if (opts.baba !== "absent") {
		const target = opts.baba === "repo" ? join(root, "baba-pi") : join(root, "no-such-baba-pi");
		if (opts.baba === "repo") await mkdir(target, { recursive: true });
		symlinkSync(target, join(repo, "extensions", "baba"));
	}

	if (opts.realSettingsFile) {
		await mkdir(join(home, ".pi", "agent"), { recursive: true });
		await writeFile(join(home, ".pi", "agent", "settings.json"), '{"real":true}\n');
	}

	const bunCalls = join(root, "bun-calls");
	writeFileSync(bunCalls, "");

	writeShims({ root, bin, bunCalls, platform: opts.platform, noNpm: opts.noNpm });
	if (opts.settingsExtensions) {
		writeFileSync(join(repo, "settings.json"), JSON.stringify({ extensions: opts.settingsExtensions }));
	}

	const source = readFileSync(SETUP, "utf-8");
	await writeFile(join(repo, "bin", "setup"), source);
	chmodSync(join(repo, "bin", "setup"), 0o755);
	// setup installs bin/pre-push into the repo's git hooks, so the skeleton is a git repo holding it.
	writeFileSync(join(repo, "bin", "pre-push"), readFileSync(HOOK), { mode: 0o755 });
	// The systemd units and the sweep they run, as the checkout has them.
	await mkdir(join(repo, "systemd"), { recursive: true });
	for (const f of SYSTEMD_FILES) writeFileSync(join(repo, "systemd", f), readFileSync(join(SYSTEMD_DIR, f)));
	writeFileSync(join(repo, "bin", "scratch-sweep"), readFileSync(SWEEP), { mode: 0o755 });
	writeFileSync(join(repo, "bin", "transcript-backup"), readFileSync(BACKUP), { mode: 0o755 });
	writeFileSync(join(repo, "bin", "reap"), readFileSync(REAP), { mode: 0o755 });
	writeFileSync(join(repo, "bin", "supervise-seats"), readFileSync(SUPERVISE), { mode: 0o755 });
	writeFileSync(join(repo, "bin", "heavy_slot.py"), readFileSync(HEAVY_SLOT));
	// setup links ~/bin/cargo to this file.
	writeFileSync(join(repo, "bin", "cargo"), readFileSync(CARGO), { mode: 0o755 });
	// setup sources bin/lib/install.sh from beside itself.
	await mkdir(join(repo, "bin", "lib"), { recursive: true });
	writeFileSync(join(repo, "bin", "lib", "install.sh"), readFileSync(INSTALL_SH));
	execFileSync("git", ["init", "-q"], { cwd: repo, env: childEnv() });

	return { root, repo, home, bin, globalRoot, bunCalls };
}

describe("bin/setup — heavy-job core token files (#65, owner ruling 2026-12-15)", () => {
	it("creates one token file per HEAVY_CORES index in $HOME and leaves out the rest", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env, { HEAVY_CORES: "3" });
		expect(result.code).toBe(0);
		const dir = join(env.home, ".cache", "heavy-slots");
		expect(["core-0.lock", "core-1.lock", "core-2.lock"].map((f) => existsSync(join(dir, f)))).toEqual([true, true, true]);
		expect(existsSync(join(dir, "core-3.lock"))).toBe(false);
	});
});

describe("bin/setup — node_modules links into the global pi", () => {
	it("links every package the extensions import, plus typebox, resolved from npm root -g", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env);
		expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: "" });

		const scope = join(env.repo, "node_modules", "@earendil-works");
		for (const pkg of ["pi-agent-core", "pi-ai", "pi-tui"]) {
			const link = join(scope, pkg);
			expect(lstatSync(link).isSymbolicLink()).toBe(true);
			expect(existsSync(join(link, "package.json"))).toBe(true);
		}
		expect(readlinkSync(join(scope, "pi-coding-agent"))).toBe(join(env.globalRoot, "pi-coding-agent"));
		expect(existsSync(join(env.repo, "node_modules", "typebox", "package.json"))).toBe(true);
	}, 20_000);

	it("fails with both paths named, and leaves no dangling link, when a package is missing", async () => {
		const env = await skeleton({ baba: "repo", missingPackage: "pi-ai" });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("cannot find a global install of pi-ai");
		expect(result.err).toContain(join(env.globalRoot, "pi-ai"));
		// No half-made link for the package that failed or the ones after it.
		expect(existsSync(join(env.repo, "node_modules", "@earendil-works", "pi-ai"))).toBe(false);
		expect(existsSync(join(env.repo, "node_modules", "typebox"))).toBe(false);
	}, 20_000);

	it("refuses a link whose target is missing, and leaves no dangling link", async () => {
		const env = await skeleton({ baba: "repo", missingTypebox: true });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("typebox: ");
		expect(result.err).toContain(join(env.globalRoot, "pi-coding-agent", "node_modules", "typebox"));
		// The failed link is not left pointing at nothing: a dangling specifier makes
		// bun's resolver spin and hides the real cause behind a hang.
		expect(existsSync(join(env.repo, "node_modules", "typebox"))).toBe(false);
		// The packages linked before it still resolve.
		expect(existsSync(join(env.repo, "node_modules", "@earendil-works", "pi-coding-agent", "package.json"))).toBe(true);
	}, 20_000);

	it("is idempotent: a second run relinks and still resolves", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const again = await run(env);
		expect(again.code).toBe(0);
		expect(existsSync(join(env.repo, "node_modules", "typebox", "package.json"))).toBe(true);
		for (const entry of AGENT_ENTRIES) expect(existsSync(join(env.home, ".pi", "agent", entry))).toBe(true);
	}, 20_000);

	it("installs extensions/ dependencies only when they are missing", async () => {
		const env = await skeleton({ baba: "repo", extensionsInstalled: false });
		expect((await run(env)).code).toBe(0);
		expect(readFileSync(env.bunCalls, "utf-8").trim()).toBe("install --frozen-lockfile");
		// The second run sees the tree the first one installed and stays off the network.
		expect((await run(env)).code).toBe(0);
		expect(readFileSync(env.bunCalls, "utf-8").trim()).toBe("install --frozen-lockfile");
	}, 20_000);
});

describe("bin/setup — node_modules/agent-chat link", () => {
	it("links node_modules/agent-chat to ~/Developer/agent-chat", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env);
		expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: "" });
		expect(readlinkSync(join(env.repo, "node_modules", "agent-chat"))).toBe(join(env.home, "Developer", "agent-chat"));
	}, 20_000);

	it("fails naming ~/Developer/agent-chat, and leaves no link, when it is not cloned", async () => {
		const env = await skeleton({ baba: "repo", noAgentChat: true });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain(join(env.home, "Developer", "agent-chat"));
		expect(existsSync(join(env.repo, "node_modules", "agent-chat"))).toBe(false);
	}, 20_000);
});

describe("bin/setup — ~/.pi/agent links", () => {
	it("links every entry pi reads, each resolving into the repo", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env);
		expect(result.code).toBe(0);
		for (const [name, source] of Object.entries(AGENT_LINKS)) {
			const link = join(env.home, ".pi", "agent", name);
			expect(lstatSync(link).isSymbolicLink()).toBe(true);
			expect(readlinkSync(link)).toBe(join(env.repo, source));
			expect(existsSync(link)).toBe(true);
		}
		// The count the script prints, so an entry added to `bin/setup` alone turns this red
		// instead of going untested behind this map's smaller list.
		expect(result.out).toContain(`(${AGENT_ENTRIES.length} entries)`);
		// The two renamed on the way in, spelled out: a wrong source path here is a
		// link that resolves to nothing pi can read.
		expect(readlinkSync(join(env.home, ".pi", "agent", "auto-checkpoint.json")))
			.toBe(join(env.repo, ".pi", "auto-checkpoint.json"));
		expect(readlinkSync(join(env.home, ".pi", "agent", "trust.json"))).toBe(join(env.repo, "trust.json"));
	}, 20_000);

	it("refuses to replace a real file, naming it, and leaves it as it was", async () => {
		const env = await skeleton({ baba: "repo", realSettingsFile: true });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain(join(env.home, ".pi", "agent", "settings.json"));
		expect(lstatSync(join(env.home, ".pi", "agent", "settings.json")).isSymbolicLink()).toBe(false);
		expect(readFileSync(join(env.home, ".pi", "agent", "settings.json"), "utf-8")).toBe('{"real":true}\n');
	}, 20_000);

	it("keeps the working link when a later run fails, instead of leaving the dir half-installed", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const settings = join(env.home, ".pi", "agent", "settings.json");
		expect(existsSync(settings)).toBe(true);

		// The repo loses the file the link points at — a stale checkout, a partial pull.
		await rm(join(env.repo, "settings.json"));
		const failed = await run(env);
		expect(failed.code).toBe(1);
		expect(failed.err).toContain("settings.json: ");
		// The link that worked before is still there: a failed install reports, it does not
		// dismantle the machine's config on its way out. It dangles now, because the file it
		// points at is the one that went missing — that is the state the next good run repairs.
		expect(lstatSync(settings).isSymbolicLink()).toBe(true);
		expect(readlinkSync(settings)).toBe(join(env.repo, "settings.json"));
	}, 20_000);

	it("uses GLOBAL_MODULES when npm is not on PATH, and says so when neither answers", async () => {
		const env = await skeleton({ baba: "repo", noNpm: true });
		const missing = await run(env);
		expect(missing.code).toBe(1);
		expect(missing.err).toContain("npm is not on PATH");

		const overridden = await run(env, { GLOBAL_MODULES: env.globalRoot });
		expect(overridden.code).toBe(0);
		expect(overridden.out).toContain(`Global pi: ${env.globalRoot}`);
	}, 20_000);
});

describe("bin/setup — which checkout may link ~/.pi/agent", () => {
	const linked = (path: string) => {
		try {
			lstatSync(path);
			return true;
		} catch {
			return false;
		}
	};

	it("makes no ~/.pi/agent link from a clone outside $HOME/Developer/pi-config, and still makes the repo-local links", async () => {
		const env = await skeleton({ baba: "repo", outside: true });
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(result.out).toContain(`~/.pi/agent: not linked; ${realpathSync(env.repo)} is not $HOME/Developer/pi-config`);
		for (const name of AGENT_ENTRIES) expect(linked(join(env.home, ".pi", "agent", name))).toBe(false);
		expect(lstatSync(join(env.repo, "node_modules", "@earendil-works", "pi-coding-agent")).isSymbolicLink()).toBe(true);
	}, 20_000);

	it("still stops on a bad sibling entry in settings.json from a clone outside home", async () => {
		const env = await skeleton({ baba: "dangling", platform: "Linux", outside: true, settingsExtensions: ["~/Developer/sibling/extensions/ext/index.ts"] });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("~/Developer/sibling/extensions/ext/index.ts");
		expect(result.out).toContain("~/.pi/agent: not linked");
	}, 20_000);

	for (const outside of [false, true]) {
		const where = outside ? "a clone outside $HOME/Developer/pi-config" : "$HOME/Developer/pi-config";
		it(`links PI_CODING_AGENT_DIR when it names another target, from ${where}`, async () => {
			const env = await skeleton({ baba: "repo", outside });
			const agentDir = join(env.root, "agent-dir");
			const result = await run(env, { PI_CODING_AGENT_DIR: agentDir });
			expect(result.code).toBe(0);
			for (const [name, source] of Object.entries(AGENT_LINKS)) {
				expect(readlinkSync(join(agentDir, name))).toBe(join(env.repo, source));
			}
			expect(linked(join(env.home, ".pi", "agent", "settings.json"))).toBe(false);
		}, 20_000);
	}

	for (const suffix of ["", "/../agent"]) {
		it(`makes no link from a clone outside the home checkout when PI_CODING_AGENT_DIR is ~/.pi/agent${suffix}`, async () => {
			const env = await skeleton({ baba: "repo", outside: true });
			const result = await run(env, { PI_CODING_AGENT_DIR: `${env.home}/.pi/agent${suffix}` });
			expect(result.code).toBe(0);
			expect(result.out).toContain("~/.pi/agent: not linked");
			for (const name of AGENT_ENTRIES) expect(linked(join(env.home, ".pi", "agent", name))).toBe(false);
		}, 20_000);
	}
});

describe("bin/setup — pre-push hook and pi.mainline", () => {
	const hookPath = (env: Skeleton) => join(realpathSync(env.repo), ".git", "hooks", "pre-push");
	const mainline = (env: Skeleton) => {
		const r = spawnSync("git", ["-C", env.repo, "config", "--get", "pi.mainline"], {
			encoding: "utf-8",
			env: childEnv({ HOME: env.home }),
		});
		return { status: r.status, out: r.stdout.trim() };
	};

	it("links the hook as a relative symlink that resolves to bin/pre-push", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		expect(lstatSync(hookPath(env)).isSymbolicLink()).toBe(true);
		expect(readlinkSync(hookPath(env))).toBe("../../bin/pre-push");
		expect(realpathSync(hookPath(env))).toBe(realpathSync(join(env.repo, "bin", "pre-push")));
	}, 20_000);

	it("is idempotent: a second run relinks the hook and keeps pi.mainline", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		expect((await run(env)).code).toBe(0);
		expect(readlinkSync(hookPath(env))).toBe("../../bin/pre-push");
		expect(mainline(env).out).toBe("main");
	}, 20_000);

	it("refuses a real file at the hook path, naming it, and leaves it as it was", async () => {
		const env = await skeleton({ baba: "repo" });
		writeFileSync(hookPath(env), "#!/bin/sh\necho mine\n");
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain(hookPath(env));
		expect(lstatSync(hookPath(env)).isSymbolicLink()).toBe(false);
		expect(readFileSync(hookPath(env), "utf-8")).toBe("#!/bin/sh\necho mine\n");
	}, 20_000);

	it("sets pi.mainline to main when unset", async () => {
		const env = await skeleton({ baba: "repo" });
		expect(mainline(env).status).toBe(1);
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(mainline(env).out).toBe("main");
		expect(result.out).toContain("pi.mainline: unset, set to main");
	}, 20_000);

	it("leaves pi.mainline alone when it is already set", async () => {
		const env = await skeleton({ baba: "repo" });
		execFileSync("git", ["-C", env.repo, "config", "--local", "pi.mainline", "hamster"], { env: childEnv({ HOME: env.home }) });
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(mainline(env).out).toBe("hamster");
		expect(result.out).not.toContain("pi.mainline");
	}, 20_000);
});

describe("bin/setup — systemd units: heavy.slice, the scratch sweep and the reaper", () => {
	const calls = (env: Skeleton) => readFileSync(join(env.root, "systemctl-calls"), "utf8");
	const unitDir = (env: Skeleton) => join(env.home, ".config", "systemd", "user");

	it("in the main checkout writes heavy.slice with the caps and weights, and the sweep's service and timer", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const slice = readFileSync(join(unitDir(env), "heavy.slice"), "utf8");
		for (const line of ["MemoryHigh=16G", "MemoryMax=18G", "CPUWeight=20", "IOWeight=20"]) expect(slice).toContain(`\n${line}\n`);
		const service = readFileSync(join(unitDir(env), "scratch-sweep.service"), "utf8");
		expect(service).toContain(`ExecStart=${env.repo}/bin/scratch-sweep\n`);
		expect(service).not.toContain("@");
		const timer = readFileSync(join(unitDir(env), "scratch-sweep.timer"), "utf8");
		expect(timer).toContain("\nOnCalendar=daily\n");
		expect(timer).toContain("\nPersistent=true\n");
	}, 20_000);

	it("writes the reaper's service and an hourly timer", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const service = readFileSync(join(unitDir(env), "reaper.service"), "utf8");
		expect(service).toContain(`\nExecStart=${env.repo}/bin/reap\n`);
		expect(service).toContain("\nType=oneshot\n");
		expect(service).not.toContain("@");
		const timer = readFileSync(join(unitDir(env), "reaper.timer"), "utf8");
		expect(timer).toContain("\nOnCalendar=hourly\n");
		expect(timer).toContain("\nPersistent=true\n");
	}, 20_000);

	it("writes the supervisor service and enables its 2-minute timer after the reaper's", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const service = readFileSync(join(unitDir(env), "seat-supervisor.service"), "utf8");
		expect(service).toContain("\nType=oneshot\n");
		expect(service).toContain(`\nExecStart=${env.repo}/bin/supervise-seats\n`);
		const timer = readFileSync(join(unitDir(env), "seat-supervisor.timer"), "utf8");
		expect(timer).toContain("\nOnCalendar=*:0/2\n");
		expect(timer).toContain("\nPersistent=true\n");
		const log = calls(env).trim().split("\n");
		expect(log.indexOf("--user enable --now seat-supervisor.timer")).toBe(log.indexOf("--user enable --now reaper.timer") + 2);
	}, 20_000);

	it("enables only the timers, each after a reload", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		expect(calls(env)).toBe(TIMER_ENABLE);
	}, 20_000);

	it("outside the main checkout writes no unit and says so", async () => {
		const env = await skeleton({ baba: "repo", outside: true });
		const r = await run(env);
		expect(r.code).toBe(0);
		expect(r.out).toContain(`systemd units: not installed; ${env.repo} is not ${env.home}/Developer/pi-config`);
		for (const f of SYSTEMD_FILES) expect(existsSync(join(unitDir(env), f))).toBe(false);
		expect(calls(env)).toBe("");
	}, 20_000);

	it("with SYSTEMD_USER_DIR, writes the units there and touches no systemd", async () => {
		const env = await skeleton({ baba: "repo" });
		const dir = join(env.root, "units");
		expect((await run(env, { SYSTEMD_USER_DIR: dir })).code).toBe(0);
		for (const f of SYSTEMD_FILES) expect(existsSync(join(dir, f))).toBe(true);
		expect(existsSync(join(unitDir(env), "heavy.slice"))).toBe(false);
		expect(calls(env)).toBe("");
	}, 20_000);

	it.skipIf(spawnSync("systemd-analyze", ["--version"], { env: childEnv() }).status !== 0)("systemd-analyze --user verify accepts the units", async () => {
		const env = await skeleton({ baba: "repo" });
		expect((await run(env)).code).toBe(0);
		const files = SYSTEMD_FILES.map((f) => join(unitDir(env), f));
		const v = spawnSync("systemd-analyze", ["--user", "verify", ...files], { encoding: "utf-8", env: childEnv({ HOME: env.home }) });
		expect(v.stderr + v.stdout).toBe("");
		expect(v.status).toBe(0);
	}, 20_000);
});

describe("bin/setup — baba", () => {
	it("names the repo it links when the checkout can load baba", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(result.out).toContain(`baba: ${join(env.root, "baba-pi")}`);
	}, 20_000);

	it("says where baba is when it is a real directory, not a link", async () => {
		const env = await skeleton({ baba: "dir" });
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(result.out).toContain(`baba: in place at ${join(env.repo, "extensions", "baba")}`);
	}, 20_000);

	it("states baba unavailable on Linux, and still installs", async () => {
		const env = await skeleton({ baba: "dangling", platform: "Linux" });
		const result = await run(env);
		expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: "" });
		expect(result.out).toContain("baba: unavailable here");
		expect(result.out).toContain("semantic_search");
		// The install still finished: baba's absence is not a reason to leave a box unconfigured.
		expect(existsSync(join(env.home, ".pi", "agent", "settings.json"))).toBe(true);
	}, 20_000);

	it("stops the install on macOS, where a missing baba is a broken setup", async () => {
		const env = await skeleton({ baba: "dangling", platform: "Darwin" });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("extensions/baba does not resolve");
		expect(result.err).toContain(join(env.root, "no-such-baba-pi"));
	}, 20_000);
});

describe("bin/setup — settings.json extensions in sibling checkouts", () => {
	it("stops, naming the entry, when an extension under ~/Developer/ does not exist", async () => {
		// Revert: drop the settings.json check → the run succeeds.
		const env = await skeleton({ baba: "dangling", platform: "Linux", settingsExtensions: ["extensions/checkpoint.ts", "~/Developer/sibling/extensions/ext/index.ts"] });
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("~/Developer/sibling/extensions/ext/index.ts");
		expect(result.err).toContain(join(env.home, "Developer", "sibling", "extensions", "ext", "index.ts"));
	}, 20_000);

	it("passes when every entry under ~/Developer/ exists", async () => {
		const env = await skeleton({ baba: "dangling", platform: "Linux", settingsExtensions: ["~/Developer/sibling/extensions/ext/index.ts"] });
		await mkdir(join(env.home, "Developer", "sibling", "extensions", "ext"), { recursive: true });
		await writeFile(join(env.home, "Developer", "sibling", "extensions", "ext", "index.ts"), "");
		const result = await run(env);
		expect(result.err).toBe("");
		expect(result.code).toBe(0);
	}, 20_000);
});

describe("bin/setup — ~/bin/cargo, the heavy-job stand-in", () => {
	const isLink = (path: string) => {
		try {
			return lstatSync(path).isSymbolicLink();
		} catch {
			return false;
		}
	};

	it("links ~/bin/cargo to the checkout's bin/cargo from the main checkout, creating ~/bin", async () => {
		const env = await skeleton({ baba: "repo" });
		const result = await run(env);
		expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: "" });
		expect(readlinkSync(join(env.home, "bin", "cargo"))).toBe(join(env.repo, "bin", "cargo"));
	}, 20_000);

	it("does not link ~/bin/cargo from a worktree outside $HOME/Developer/pi-config", async () => {
		const env = await skeleton({ baba: "repo", outside: true });
		const result = await run(env);
		expect(result.code).toBe(0);
		expect(result.out).toContain(`~/bin/cargo: not linked; ${realpathSync(env.repo)} is not $HOME/Developer/pi-config`);
		expect(isLink(join(env.home, "bin", "cargo"))).toBe(false);
	}, 20_000);

	it("refuses to overwrite a regular file at ~/bin/cargo, and leaves it as it was", async () => {
		const env = await skeleton({ baba: "repo" });
		mkdirSync(join(env.home, "bin"), { recursive: true });
		writeFileSync(join(env.home, "bin", "cargo"), "a real binary\n");
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain(`${join(env.home, "bin", "cargo")} exists and is not a symlink`);
		expect(readFileSync(join(env.home, "bin", "cargo"), "utf-8")).toBe("a real binary\n");
	}, 20_000);

	it("refuses to replace a symlink that names some other file at ~/bin/cargo", async () => {
		const env = await skeleton({ baba: "repo" });
		mkdirSync(join(env.home, "bin"), { recursive: true });
		symlinkSync("/usr/bin/true", join(env.home, "bin", "cargo"));
		const result = await run(env);
		expect(result.code).toBe(1);
		expect(result.err).toContain("links to /usr/bin/true, not to a bin/cargo");
		expect(readlinkSync(join(env.home, "bin", "cargo"))).toBe("/usr/bin/true");
	}, 20_000);

	it("replaces a link it owns: one into an older checkout's bin/cargo", async () => {
		const env = await skeleton({ baba: "repo" });
		mkdirSync(join(env.home, "bin"), { recursive: true });
		symlinkSync(join(env.root, "old-checkout", "bin", "cargo"), join(env.home, "bin", "cargo"));
		const result = await run(env);
		expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: "" });
		expect(readlinkSync(join(env.home, "bin", "cargo"))).toBe(join(env.repo, "bin", "cargo"));
	}, 20_000);
});
