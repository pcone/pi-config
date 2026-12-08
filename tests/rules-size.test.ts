/**
 * Write-time rule size check.
 *
 * Rules load whole, so the 200-line limit is enforced by ruleSizeProblems in the
 * suite instead of by truncation at load. The first row is the repo's own check:
 * a rule over 200 lines without `<!-- allow-large -->` fails the push.
 *
 * Run: bun test tests/rules-size.test.ts
 */

import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ruleSizeProblems } from "../extensions/rules.ts";

const bodyOf = (lines: number, allowLarge = false) =>
	`---\npaths: "**/*.tfd"\n---\n${allowLarge ? "<!-- allow-large -->\n\n" : "\n"}` +
	Array.from({ length: lines }, (_, i) => `line ${i}`).join("\n");

function problemsFor(content: string): string[] {
	const dir = mkdtempSync(join(tmpdir(), "rules-size-"));
	writeFileSync(join(dir, "sample.md"), content);
	try {
		return ruleSizeProblems(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("ruleSizeProblems", () => {
	it("pi-config's own rules/ directory has no oversize rule", () => {
		expect(ruleSizeProblems(join(import.meta.dir, "..", "rules"))).toEqual([]);
	});

	it("reports a 201-line rule, naming the file and its line count", () => {
		const problems = problemsFor(bodyOf(201));
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain("sample.md");
		expect(problems[0]).toContain("201 lines");
	});

	it("does not report a 200-line rule", () => {
		expect(problemsFor(bodyOf(200))).toEqual([]);
	});

	it("does not report a 300-line rule that carries allow-large", () => {
		expect(problemsFor(bodyOf(300, true))).toEqual([]);
	});
});
