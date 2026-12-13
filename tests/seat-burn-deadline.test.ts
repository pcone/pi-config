/**
 * `tests/seat-burn.test.ts`'s row must carry its own deadline. This pin sets
 * PI_TEST_TIMEOUT_MS to 100 ms in the child, far below the selftest's floor
 * (1.86 s CPU, 2.0 s wall at light load), so only the row's own declaration
 * keeps it alive. The preload reads the lever in every process; bun's
 * `--timeout` is overridden there. The duration check keeps the pin from going
 * quietly vacuous if the child gets faster than the lever: then the row would
 * pass without a deadline of its own.
 *
 * The evidence is the child's junit report: the console reporter's shape depends
 * on its environment (agent mode, which `CLAUDECODE` and `AGENT` set, drops the
 * per-test lines), while a junit testcase carries the row's name, its duration
 * and its skipped or failure children in every mode.
 */

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { childEnv } from "./helpers/subagent-env.ts";

const REPO = join(import.meta.dir, "..");
const RUNNER_DEFAULT_MS = 100;
const SPAWN_TIMEOUT_MS = 120_000;
const ROW_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 30_000;
// The junit testcase's name: the row's own, without its suite's.
const CASE = "passes every fixture case and the live-table case";
// The attribute is XML-escaped and matched as a regex, so escape it for both.
const CASE_PATTERN = RegExp.escape(
	CASE.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;"),
);

describe("seat-burn's row deadline", () => {
	it("the selftest row outlives a runner default below its child's floor", { timeout: ROW_TIMEOUT_MS }, () => {
		const dir = mkdtempSync(join(tmpdir(), "seat-burn-pin-"));
		try {
			const outfile = join(dir, "seat-burn.xml");
			const r = spawnSync(
				process.execPath,
				[
					"test",
					"tests/seat-burn.test.ts",
					"--reporter=junit",
					`--reporter-outfile=${outfile}`,
				],
				{
					cwd: REPO,
					encoding: "utf8",
					timeout: SPAWN_TIMEOUT_MS,
					// Plain output: a red quotes this report, and a coloured nested run
					// prints ANSI instead of readable diagnostics. The preload, not
					// bun's flag, applies this default to the nested run.
					env: childEnv({
						PI_TEST_TIMEOUT_MS: String(RUNNER_DEFAULT_MS),
						FORCE_COLOR: "0",
					}),
				}
			);
			const report = `${r.stdout ?? ""}${r.stderr ?? ""}`;
			// The child's report is the only thing that says why; "Received: 1" is not actionable.
			if (r.status !== 0) {
				// A killed child has no exit status: say what killed it, or the message reads "exited null".
				const cause = [r.signal ? `signal ${r.signal}` : undefined, r.error?.message].filter(Boolean).join("; ");
				throw new Error(`the child run exited ${r.status}${cause ? ` (${cause})` : ""}; the row "${CASE}" did not pass: ${report}`);
			}

			let xml: string;
			try {
				xml = readFileSync(outfile, "utf8");
			} catch (err) {
				throw new Error(`the child wrote no junit report, so the row "${CASE}" could not be read: ${String(err)}\n${report}`);
			}
			// The open tag is matched lazily: a greedy `[^>]*` reaches the maximally
			// long prefix and then takes the `>…</testcase>` branch on a self-closing
			// element, attributing a later testcase's body to this one.
			const element = new RegExp(
				`<testcase\\b[^>]*\\bname="${CASE_PATTERN}"[^>]*?(?:/>|>([\\s\\S]*?)</testcase>)`,
			).exec(xml);
			if (element === null) {
				// Under agent mode the console report carries no names, and the file is gone
				// by the time this throws: the testcase names are the evidence.
				const names = [...xml.matchAll(/<testcase\b[^>]*>/g)].map(
					(m) => /\bname="([^"]*)"/.exec(m[0])?.[1] ?? "(unnamed)",
				);
				throw new Error(
					`the child's junit report has no row "${CASE}"; its testcase names are: ${names.join(", ") || "(none)"}: ${report}`,
				);
			}
			// A self-closing testcase is a pass: the format marks a skipped or failed
			// case with a child element, never with an attribute.
			const body = element[1] ?? "";
			if (body.includes("<skipped")) throw new Error(`the row "${CASE}" was skipped: ${report}`);
			if (body.includes("<failure")) throw new Error(`the row "${CASE}" failed: ${report}`);

			const openTag = element[0].slice(0, element[0].indexOf(">") + 1);
			const seconds = Number(/\btime="([^"]+)"/.exec(openTag)?.[1]);
			if (!Number.isFinite(seconds))
				throw new Error(`the child's junit report has no duration for the row "${CASE}": ${openTag}\n${report}`);
			// A child faster than the lever would let a row without its own deadline
			// pass, so the pin would stop discriminating.
			expect(seconds * 1000, "pin vacuous: the child now runs under the lever's default").toBeGreaterThan(RUNNER_DEFAULT_MS);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
		// The green path is the one that can show the cleanup ran; a red throws past this.
		expect(existsSync(dir), "the pin left its temp dir behind").toBe(false);
	});
});
