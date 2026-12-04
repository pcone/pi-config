/**
 * pi-config's registry: `scripts/agent_chat.py` (the funnel to agent-chat's core),
 * `reviews_status.py` and `registry_check.py` over `docs/reviews/`. The core's
 * grammar and views are agent-chat's, pinned by its own rows
 * (agent-chat:docs/design/registry.md). Rows run the real scripts on this checkout's
 * `docs/reviews/`, or on fixture checkouts in temp dirs.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateNextStepsOwnerState } from "../extensions/lib/owner-row.ts";
import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const SCRIPTS = join(REPO, "scripts");
const SCRIPT_FILES = ["agent_chat.py", "reviews_status.py", "registry_check.py"];
const HEADER = "| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |\n" +
	"|----|----------|------|----------------|------------|-------|---------|--------|-----|\n";
const OPEN_ROW = "| A1 | later | Ask? | open | not-started | — | — | asker | — |";

const roots: string[] = [];
afterAll(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * A checkout with its own `scripts/` copy (the scripts find the link from their
 * own location), `docs/reviews/` holding `reviews`, and `node_modules/agent-chat`
 * linked to this checkout's, dangling, or absent.
 */
function fixture(opts: { reviews?: Record<string, string>; link?: "live" | "dangling" | "none" }): string {
	const root = mkdtempSync(join(tmpdir(), "registry-"));
	roots.push(root);
	mkdirSync(join(root, "scripts"));
	for (const f of SCRIPT_FILES) copyFileSync(join(SCRIPTS, f), join(root, "scripts", f));
	mkdirSync(join(root, "docs", "reviews"), { recursive: true });
	for (const [name, text] of Object.entries(opts.reviews ?? {})) writeFileSync(join(root, "docs", "reviews", name), text);
	mkdirSync(join(root, "node_modules"));
	if (opts.link === "live") symlinkSync(join(REPO, "node_modules", "agent-chat"), join(root, "node_modules", "agent-chat"));
	if (opts.link === "dangling") symlinkSync(join(root, "no-such-agent-chat"), join(root, "node_modules", "agent-chat"));
	return root;
}

function review(rows: string[]): string {
	return `# Fixture\n\n${HEADER}${rows.join("\n")}\n`;
}

function script(root: string, name: string, args: string[] = []) {
	return spawnSync("python3", [join(root, "scripts", name), ...args], { cwd: root, encoding: "utf8", timeout: 60_000, env: childEnv() });
}

/** Runs `script` in REPO with a `bun` on PATH that logs each start: the status, and how many bun processes started. */
function countBunSpawns(script: string, args: string[]): { status: number | null; spawns: number } {
	const bin = mkdtempSync(join(tmpdir(), "bun-wrap-"));
	roots.push(bin);
	const log = join(bin, "spawns.log");
	writeFileSync(join(bin, "bun"), `#!/bin/sh\necho spawn >> "${log}"\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
	const r = spawnSync("python3", [script, ...args], {
		cwd: REPO,
		encoding: "utf8",
		timeout: 60_000,
		env: { ...childEnv(), PATH: `${bin}:${process.env.PATH}` },
	});
	const spawns = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
	return { status: r.status, spawns };
}

describe("registry_check.py", () => {
	it("passes on this checkout's docs/reviews", () => {
		const r = spawnSync("python3", [join(SCRIPTS, "registry_check.py")], { cwd: REPO, encoding: "utf8", timeout: 60_000, env: childEnv() });
		expect({ status: r.status, out: r.stdout + r.stderr }).toEqual({ status: 0, out: "" });
	});

	it("starts one bun for the check", () => {
		expect(countBunSpawns(join(SCRIPTS, "registry_check.py"), [])).toEqual({ status: 0, spawns: 1 });
	});

	it("fails naming docs/reviews when it is absent or holds no review files", () => {
		const absent = fixture({ link: "live" });
		rmSync(join(absent, "docs"), { recursive: true });
		const empty = fixture({ link: "live" });
		for (const root of [absent, empty]) {
			const r = script(root, "registry_check.py");
			expect(r.status).toBe(1);
			expect(r.stderr).toContain(join(root, "docs", "reviews"));
		}
	});

	it("reports a question-state outside the vocabulary", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review(["| A1 | later | Ask? | maybe | not-started | — | — | asker | — |"]) } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("docs/reviews/x.md: A1: invalid question-state 'maybe'");
	});

	it("reports a priority the question-state does not take", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review(["| A1 | blocking | Ask? | answered | not-started | 2026-12-01 | — | — | — |"]) } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("question-state 'answered' needs priority '—', found 'blocking'");
	});

	it("reports an id that two rows name", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review([OPEN_ROW, OPEN_ROW]) } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("A1: the item table names this id on 2 rows");
	});

	it("reports a review file with no item table", () => {
		const root = fixture({ link: "live", reviews: { "x.md": "# No table\n" } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("docs/reviews/x.md: no item table");
	});

	// An open row's block is checked by the core (`blocks.open_block_errors`); one row per code.
	const OPEN_BLOCK = "\n### A1 — the ask\n\n";
	const TWO_OPTIONS = "- **Yes** (recommended): keep it.\n- **No**: drop it.\n";

	// A block in the full shape for a two-way ask (agent-chat:docs/design/registry.md § Item shape).
	const WHOLE_BLOCK = "**Question**: Should model routes cap retries?\nNot asking: which cap value.\n" +
		"**Terms**: none\n" +
		"**Settled by**: `decisions/model-tiers/005-shared-allowance-not-buckets.md`\n**Example**: `cap = 3`\n" +
		"**Options**\n" + TWO_OPTIONS + "\n**Reversibility**: two-way — one config key\n" +
		"**Confidence**: medium — a guess\n**Unblocks**: the 429 work\n" +
		"**Fresh read**: 2026-12-04 claude-haiku-5-5: Choose whether model routes cap retries, and how many.\n";

	it("passes an open row whose block has two options, one recommended", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review([OPEN_ROW]) + OPEN_BLOCK + WHOLE_BLOCK } });
		const r = script(root, "registry_check.py");
		expect({ status: r.status, out: r.stdout }).toEqual({ status: 0, out: "" });
	});

	it("reports an open row with no block (OPEN_WITHOUT_BLOCK)", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review([OPEN_ROW]) } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("docs/reviews/x.md: A1: an open item needs a block under its own heading");
	});

	it("reports an open row whose block has fewer than two options (OPEN_WITHOUT_OPTIONS)", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review([OPEN_ROW]) + OPEN_BLOCK + "- **Yes** (recommended)\n" } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("docs/reviews/x.md: A1: an open item's block needs at least two options");
	});

	it("reports an open row whose options do not name exactly one recommended (OPTIONS_RECOMMENDED)", () => {
		const root = fixture({ link: "live", reviews: { "x.md": review([OPEN_ROW]) + OPEN_BLOCK + "- **Yes**: a\n- **No**: b\n" } });
		const r = script(root, "registry_check.py");
		expect(r.status).toBe(1);
		expect(r.stdout).toContain("docs/reviews/x.md: A1: exactly one option must be marked `(recommended)`");
	});
});

describe("reviews_status.py", () => {
	it("prints the model-route rows, MR1 and MR2, from this checkout", () => {
		const r = spawnSync("python3", [join(SCRIPTS, "reviews_status.py"), "--plain"], { cwd: REPO, encoding: "utf8", timeout: 60_000, env: childEnv() });
		expect(r.status).toBe(0);
		expect(r.stdout).toMatch(/^docs\/reviews\/model-routes\.md  MR1  later  /m);
		expect(r.stdout).toMatch(/^docs\/reviews\/model-routes\.md  MR2  later  /m);
	});

	it("starts one bun for the ask-list", () => {
		expect(countBunSpawns(join(SCRIPTS, "reviews_status.py"), ["--plain"])).toEqual({ status: 0, spawns: 1 });
	});

	it("resolves docs/reviews/model-routes.md#MR1 in the R6 existence check", () => {
		const text = "The owner's ruling on docs/reviews/model-routes.md#MR1 is pending.";
		expect(validateNextStepsOwnerState(text, REPO)).toEqual({ ok: true });
		const missing = validateNextStepsOwnerState(text.replace("#MR1", "#MR9"), REPO);
		expect(missing.ok).toBe(false);
	});
});

describe("scripts/agent_chat.py, the funnel to agent-chat's registry", () => {
	it("fails naming the registry path when the link is missing", () => {
		const root = fixture({ link: "none" });
		const r = script(root, "reviews_status.py");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(join(root, "node_modules", "agent-chat", "registry"));
	});

	it("fails naming the registry path when the link dangles", () => {
		const root = fixture({ link: "dangling" });
		const r = script(root, "reviews_status.py");
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(join(root, "node_modules", "agent-chat", "registry"));
	});

	it("names its link as a string literal, so bin/sibling-imports follows the import", () => {
		const funnel = readFileSync(join(SCRIPTS, "agent_chat.py"), "utf8");
		expect(funnel).toContain('LINK = "node_modules/agent-chat/registry"');
	});
});
