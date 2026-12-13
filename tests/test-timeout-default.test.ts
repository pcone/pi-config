/**
 * pi-config#3: bun's 5 s default killed a registry python row at 5014 ms on a
 * loaded box. The suite's deadline now has one home, the shared preload. This
 * gives a nested run a 200 ms default and a 400 ms row, so dropping the
 * preload's `setDefaultTimeout` lets the row pass under bun's 5 s default.
 */
import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const CHILD_DEFAULT_MS = 200;
const ROW_SLEEP_MS = 400;
const CASE = "sleeps past the runner default";

describe("suite-wide test default", () => {
	it("the preload's default is live and settable from the child env", () => {
		const dir = mkdtempSync(join(tmpdir(), "test-timeout-pin-"));
		try {
			const file = join(dir, "child.test.ts");
			writeFileSync(
				file,
				`import { expect, it } from "bun:test";\n` +
					`it(${JSON.stringify(CASE)}, async () => {\n` +
					`\tawait new Promise((resolve) => setTimeout(resolve, ${ROW_SLEEP_MS}));\n` +
					`\texpect(1).toBe(1);\n` +
					`});\n`,
			);
			const r = spawnSync(process.execPath, ["test", file], {
				cwd: REPO,
				encoding: "utf8",
				timeout: 10_000,
				env: childEnv({ PI_TEST_TIMEOUT_MS: String(CHILD_DEFAULT_MS), FORCE_COLOR: "0" }),
			});
			const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			expect(r.status, `the child run did not fail: ${out}`).not.toBe(0);
			expect(out).toContain(`this test timed out after ${CHILD_DEFAULT_MS}ms`);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
