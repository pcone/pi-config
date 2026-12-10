/**
 * Extension code warns through `warn` (extensions/lib/safe-notify.ts). A raw
 * console write under the TUI stays in the editor area.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
// safe-notify.ts is the sink's home; watch-session.ts is a standalone CLI run
// with npx tsx, never loaded inside pi.
const EXEMPT = new Set(["extensions/lib/safe-notify.ts", "extensions/subagent-async/watch-session.ts"]);
const RAW_CONSOLE = /console\.(log|warn|error|info|debug)\(/;

describe("extension runtime code", () => {
	it("makes no raw console call outside the exempt files", async () => {
		const listed = [...new Bun.Glob("extensions/**/*.ts").scanSync({ cwd: ROOT })];
		const files = listed.filter(
			(f) => f.endsWith(".ts") && !f.includes("node_modules/") && !/(^|\/)test-[^/]*$/.test(f) && !f.endsWith(".test.ts") && !EXEMPT.has(f),
		);
		const hits: string[] = [];
		for (const f of files) {
			const lines = (await Bun.file(join(ROOT, f)).text()).split("\n");
			lines.forEach((line, i) => {
				if (RAW_CONSOLE.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
			});
		}
		expect(hits).toEqual([]);
	});
});
