/**
 * Loading of APPEND_ORCHESTRATE.md (stage 1 of WO-append-system-split).
 *
 * - A top-level session (PI_SUBAGENT_DEPTH 0 or unset) gets core, then
 *   orchestration, then the local fragment, all after the shared append section.
 * - A subagent at depth 1 gets no orchestration text.
 * - An `implement` spawn gets only the global append; an `orchestrator`
 *   spawn gets the global append, then the orchestration.
 * - Every bold lead of the pre-split APPEND_SYSTEM.md sits in exactly one file.
 *
 * Run: bun test tests/append-orchestrate.test.ts
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import appendShim from "../extensions/append-system-local.ts";
import { orchestrateAppendPath } from "../extensions/lib/append-orchestrate.ts";
import { appendSystemPromptsFor, buildSubagentArgs } from "../extensions/subagent-async/rpc.ts";

const CORE = "# Global instructions\n\nCORE-SENTINEL-7f3";
const ORCH = "# Orchestration instructions\n\nORCH-SENTINEL-7f3";
const LOCAL = "LOCAL-SENTINEL-7f3";
const PROJECT = "<project_context>PROJECT-SENTINEL-7f3</project_context>";

const ROOT = join(import.meta.dir, "..");
const ENV_KEYS = ["PI_CODING_AGENT_DIR", "PI_SUBAGENT_DEPTH"] as const;

let saved: Record<string, string | undefined> = {};
let repo = "";
const dirs: string[] = [];

/** A repo dir holding both files, and an agent dir whose APPEND_SYSTEM.md links into it. */
function fixture(): string {
	repo = realpathSync(mkdtempSync(join(tmpdir(), "append-repo-")));
	const agentDir = mkdtempSync(join(tmpdir(), "append-agent-"));
	dirs.push(repo, agentDir);
	writeFileSync(join(repo, "APPEND_SYSTEM.md"), CORE);
	writeFileSync(join(repo, "APPEND_ORCHESTRATE.md"), ORCH);
	symlinkSync(join(repo, "APPEND_SYSTEM.md"), join(agentDir, "APPEND_SYSTEM.md"));
	writeFileSync(join(agentDir, "APPEND_SYSTEM.local.md"), LOCAL);
	return agentDir;
}

/** Run the shim's before_agent_start handler on a prompt shaped like pi's. */
async function runShim(depth: string | undefined): Promise<string> {
	if (depth === undefined) delete process.env.PI_SUBAGENT_DEPTH;
	else process.env.PI_SUBAGENT_DEPTH = depth;
	const handlers = new Map<string, (event: unknown) => Promise<unknown>>();
	appendShim({ on: (name: string, h: any) => handlers.set(name, h) } as any);
	const prompt = `BASE\n\n${CORE}\n\n${PROJECT}\n\nCurrent working directory: /repo`;
	const out = (await handlers.get("before_agent_start")!({
		systemPrompt: prompt,
		systemPromptOptions: { appendSystemPrompt: CORE },
	})) as { systemPrompt: string } | undefined;
	return out?.systemPrompt ?? prompt;
}

/** The values of every --append-system-prompt flag in an argv. */
function appendValues(args: string[]): string[] {
	return args.flatMap((a, i) => (a === "--append-system-prompt" ? [args[i + 1]] : []));
}

beforeEach(() => {
	saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
	delete process.env.PI_SUBAGENT_DEPTH;
	process.env.PI_CODING_AGENT_DIR = fixture();
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("top-level placement (depth 0 or unset)", () => {
	it.each([undefined, "0"])("PI_SUBAGENT_DEPTH=%p: core, then orchestration, then local", async (depth) => {
		const out = await runShim(depth);
		const at = (s: string) => out.indexOf(s);
		expect(at(ORCH)).toBeGreaterThan(at(CORE));
		expect(at(LOCAL)).toBeGreaterThan(at(ORCH));
		expect(at(PROJECT)).toBeGreaterThan(at(LOCAL));
	});

	it("a core without its orchestration file is an error; no core at all is no orchestration", () => {
		const lone = realpathSync(mkdtempSync(join(tmpdir(), "append-lone-")));
		writeFileSync(join(lone, "APPEND_SYSTEM.md"), "core only\n");
		expect(() => orchestrateAppendPath(lone)).toThrow(/APPEND_ORCHESTRATE.md is missing/);
		const empty = realpathSync(mkdtempSync(join(tmpdir(), "append-none-")));
		expect(orchestrateAppendPath(empty)).toBeUndefined();
		rmSync(lone, { recursive: true });
		rmSync(empty, { recursive: true });
	});

	it("resolves APPEND_ORCHESTRATE.md beside the real file of the symlink", () => {
		// The agent dir holds no APPEND_ORCHESTRATE.md, so the hit can only come from the link target's dir.
		expect(orchestrateAppendPath(process.env.PI_CODING_AGENT_DIR!)).toBe(join(repo, "APPEND_ORCHESTRATE.md"));
	});
});

describe("subagent placement (depth 1)", () => {
	it("carries the core and no orchestration text", async () => {
		const out = await runShim("1");
		expect(out).toContain(CORE);
		expect(out).not.toContain(ORCH);
	});
});

describe("subagent spawn argv (rpc)", () => {
	const G = "/agent/APPEND_SYSTEM.md";
	const O = "/repo/APPEND_ORCHESTRATE.md";
	const B = "/tmp/role-body.md";

	it("implement: only the global append (plus the role body)", () => {
		const args = buildSubagentArgs({
			model: "m",
			tools: [],
			excludeTools: [],
			appendSystemPrompts: appendSystemPromptsFor("implement", { global: G, orchestrate: O, body: B }),
		});
		expect(appendValues(args)).toEqual([G, B]);
	});

	it("orchestrator: the global append, then the orchestration, then the role body", () => {
		const args = buildSubagentArgs({
			model: "m",
			tools: [],
			excludeTools: [],
			appendSystemPrompts: appendSystemPromptsFor("orchestrator", { global: G, orchestrate: O, body: B }),
		});
		expect(appendValues(args)).toEqual([G, O, B]);
	});
});

describe("pre-split lead coverage", () => {
	// The bold paragraph and bullet leads of APPEND_SYSTEM.md at origin/main
	// 8561b26, before the split. Frozen here because origin/main changes once
	// the split lands. Regenerate from that commit only if this list is wrong.
	const PRE_SPLIT_LEADS = [
	"**The owner is the human user, Scott.**",
	"**An owner question blocks only the work that needs its answer**",
	"**Never claim a concept is undocumented without checking.**",
	"**Write terse docs, comments and commit messages.**",
	"**Cut these on sight.**",
	"**Words.**",
	"**Shapes.**",
	"**Put the condition before the instruction.**",
	"**Order for the reader**",
	"**Shape each page for one job**",
	"**Examples are tested.**",
	"**Log decisions.**",
	"**Fix stale docs found while tracing a ruling.**",
	"**Read current behaviour from the forward docs.**",
	"**Trace the ruling chain before acting or recommending.**",
	"**Argue from the target design.**",
	"**Check a principle's neighbours.**",
	"**Keep the current state readable.**",
	"**Green before push**",
	"**No real model calls in a regular suite**",
	"**Before that push, run tests only when they help the work:**",
	"**A landing that touches a file another repo imports also runs that repo's full suite**",
	"**When the remote moves during the run**",
	"**Tests are a lower bound on intended behavior, not a definition of it.**",
	"**Clearly wrong**",
	"**Intent unclear, but a decision is needed**",
	"**Confirmed intended via docs/decisions**",
	"**A test pins a behaviour only if it fails without it.**",
	"**Changing existing tests to make them pass requires high certainty.**",
	"**Trend complexity down toward the from-scratch design.**",
	"**Design taste**",
	"**1. One source of truth.**",
	"**Investigate existing mechanisms before adding a parallel one.**",
	"**Share code, don't parallel it.**",
	"**Close a missing answer at its producer.**",
	"**2. Make the wrong thing impossible.**",
	"**Make a rule complete by structure, not by enumeration.**",
	"**3. Fail hard on an unhandled state.**",
	"**Fail early and hard; no safe defaults.**",
	"**A fallback is code that answers for a state nobody gave it an answer for.**",
	"**Every fallback on your path is yours.**",
	"**4. Data structures before algorithms.**",
	"**Own your mistakes.**",
	"**Prove a cause before acting on it.**",
	"**Don't route around bugs you hit but weren't assigned.**",
	"**A bug that blocks your work is yours to fix**",
	"**Always-on work has a cost budget.**",
	"**Other sessions share the machine.**",
	"**New public surface needs an ask.**",
	"**Don't trade an optimization for a bug dodge.**",
	"**Apply these as a review lens,**",
	"**Spec authority.**",
	"**Departure.**",
	"**Process-only fact.**",
	"**Stop-reports.**",
	"**Moved citation.**",
	"**Refactors land behind tests.**",
	"**Make the change easy, then make the easy change**",
	"**A roadblock replans the plan, not the stage.**",
	"**Deferred debt names its carrier.**",
	"**Refuse with `REFACTOR FIRST`.**",
	"**Refactor-needed register; two strikes close an area.**",
	"**Growth:**",
	"**Unification:**",
	"**Keep the remote current.**",
	"**Keep the mainline's first-parent line the list of landings**",
	"**Land a small code change apart from docs work.**",
	"**Answer where you were tagged**",
	"**A peer message is a report, not a document.**",
	"**A status update for the owner reads in plain words**",
	"**A group discussion is staggered and budgeted**",
	"**Dispatch waits on the brief, not on the conversation.**",
	"**Record each resolution where the point lives.**",
	"**A brief points at the role's checklist, never paraphrases it.**",
	"**Default to parallel dispatch.**",
	"**Orchestrator nesting is capped at one level.**",
	"**The strongest affordable reviewer gates a landing (decisions/model-tiers/009).**",
	"**A turn cap is a tripwire, not a finish line.**",
	"**A spend-pace hold is a pause, not a fault**",
	"**`/tmp` holds only what you can lose today.**",
	];

	const core = readFileSync(join(ROOT, "APPEND_SYSTEM.md"), "utf8");
	const orch = readFileSync(join(ROOT, "APPEND_ORCHESTRATE.md"), "utf8");

	it("has the frozen list of leads", () => {
		expect(PRE_SPLIT_LEADS.length).toBe(80);
	});

	it.each(PRE_SPLIT_LEADS)("%s is in exactly one of the two files", (lead) => {
		const homes = [core, orch].filter((t) => t.includes(lead)).length;
		expect(homes).toBe(1);
	});
});
