/**
 * Pin for pi-config spend-pace: the Go hold's status and orchestration rule
 * must say which plan's work they cover (docs/design/spend-pace.md § The hold).
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composePace, runCli, storedAnchor, writeAnchor } from "../extensions/lib/spend-pace/index.ts";

const roots: string[] = [];
afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "spend-pace-hold-scope-"));
	roots.push(dir);
	return dir;
}

const NOW = Date.parse("2026-12-04T10:00:00Z");
const RENEWAL = Date.parse("2026-12-16T21:19:11Z");
function seed(dir: string, monthly: number, at = NOW): void {
	writeAnchor(dir, {
		at,
		rolling: { percent: 1, resetsAtMs: at + 4 * 3_600_000 },
		weekly: { percent: 10, resetsAtMs: at + 3 * 86_400_000 },
		monthly: { percent: monthly, resetsAtMs: RENEWAL },
	});
}
function run(dir: string, argv: string[], now = NOW): string[] {
	const out: string[] = [];
	const err: string[] = [];
	const code = runCli(argv, { dir, claudeLimits: join(dir, "rate-limits.json"), now, out: (l) => out.push(l), err: (l) => err.push(l) });
	expect(code).toBe(0);
	return out;
}

describe("spend-pace hold scope", () => {
	it("status held now names the plan the hold gates", () => {
		const dir = tempDir();
		seed(dir, 52);
		composePace(dir, NOW, storedAnchor(dir, NOW));
		seed(dir, 56, NOW + 1000);
		const line = run(dir, ["status"], NOW + 2000).find((l) => l.startsWith("held now"));
		expect(line).toStartWith("held now (opencode-go): subagent yes (");
		expect(line).toEndWith("), seat no, owner no");
	});

	it("APPEND_ORCHESTRATE's hold rule names opencode-go and limits the rule to that plan", () => {
		const text = readFileSync(join(import.meta.dir, "..", "APPEND_ORCHESTRATE.md"), "utf8");
		const start = text.indexOf("**A spend-pace hold is a pause");
		expect(start).toBeGreaterThanOrEqual(0);
		const rule = text.slice(start, text.indexOf("## ", start + 1));
		expect(rule).toContain("start no new pi work");
		expect(rule).toContain("opencode-go");
		expect(rule).toMatch(/only/i);
	});
});
