/**
 * Pin for the duplicate import declaration in tests/work-record-landing.test.ts:
 * Bun accepts it, while a strict TS parser (and the repaired sibling-imports
 * census) rejects the file. One declaration per binding line is the lower-bound row.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("work-record-landing.test.ts imports", () => {
	it("declares no import twice", () => {
		const source = readFileSync(join(import.meta.dir, "work-record-landing.test.ts"), "utf8");
		const imports = source.split("\n").filter((line) => line.startsWith("import "));
		const duplicates = imports.filter((line, i) => imports.indexOf(line) !== i);
		expect(duplicates).toEqual([]);
	});
});
