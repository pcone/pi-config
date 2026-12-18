/**
 * The spend pace's state dir in a test env is the preload's temp dir, never
 * under ~/.cache (tests/preload-subagent-roots.ts sets SPEND_PACE_DIR).
 */
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spendPaceDir } from "../extensions/lib/spend-pace/index.ts";

describe("spend pace hermeticity", () => {
	it("the resolved state dir is the preload's temp dir, not under ~/.cache", () => {
		const dir = spendPaceDir();
		expect(dir).toBe(process.env.SPEND_PACE_DIR!);
		expect(dir.startsWith(join(homedir(), ".cache"))).toBe(false);
	});
});

describe("test helper imports", () => {
	it("relative local imports in tests/helpers resolve", () => {
		const dir = join(import.meta.dir, "helpers");
		const unresolved: string[] = [];
		let checked = 0;
		for (const name of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
			const file = join(dir, name);
			const source = readFileSync(file, "utf8")
				.replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``")
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/^\s*\/\/.*$/gm, "");
			const specs = [
				...source.matchAll(/\bfrom\s+["'](\.\.?\/[^"']+)["']/g),
				...source.matchAll(/^\s*import\s+["'](\.\.?\/[^"']+)["']/gm),
				...source.matchAll(/\bimport\s*\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g),
			].map((m) => m[1]!);
			for (const spec of specs) {
				checked++;
				try {
					Bun.resolveSync(spec, dirname(file));
				} catch {
					unresolved.push(`${name}: ${spec}`);
				}
			}
		}
		expect(checked).toBeGreaterThan(0);
		expect(unresolved).toEqual([]);
	});
});
