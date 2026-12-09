/**
 * bin/request-log and its report (docs/design/model-proxy.md § Stage 1) on a fixed log fixture.
 *
 * Run: env -u LIVE_MODEL_TESTS bun test tests/request-log-report.test.ts
 */
import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReport, formatReport, readEvents, throttleKind } from "../extensions/lib/request-log/report.ts";
import { childEnv } from "./helpers/subagent-env.ts";
import { FIXTURE, HOST, T0, writeFixture } from "./helpers/request-log-fixture.ts";

const roots: string[] = [];
const tmp = (): string => {
	const d = mkdtempSync(join(tmpdir(), "request-log-report-"));
	roots.push(d);
	return d;
};
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const BIN = join(import.meta.dir, "..", "bin", "request-log");

describe("request-log report", () => {
	const groups = buildReport(FIXTURE);
	const host = groups.find((g) => g.model === undefined)!;
	const model = (m: string) => groups.find((g) => g.model === m)!;

	it("counts the host's requests, unfinished requests and in-flight peak", () => {
		expect(groups.map((g) => [g.host, g.model])).toEqual([[HOST, undefined], [HOST, "A"], [HOST, "B"]]);
		expect(host).toMatchObject({ requests: 7, unfinished: 1, peakInFlight: 3 });
		expect(model("A")).toMatchObject({ requests: 4, peakInFlight: 2 });
		expect(model("B")).toMatchObject({ requests: 3, peakInFlight: 2 });
	});

	it("splits quota 429s from rate 429s", () => {
		expect(host).toMatchObject({ quota: 1, rate: 2 });
		expect(model("A")).toMatchObject({ quota: 0, rate: 2 });
		expect(model("B")).toMatchObject({ quota: 1, rate: 0 });
		expect(host.throttles.map((x) => x.kind)).toEqual(["rate", "quota", "rate"]);
	});

	it("gives in-flight and start rates at each 429", () => {
		expect(host.throttles.map((x) => [x.t - T0, x.inFlight, x.starts1s, x.starts60s])).toEqual([
			[1600, 2, 2, 2],
			[2100, 3, 3, 4],
			[11 * 3_600_000 + 100, 1, 1, 1],
		]);
		expect(model("B").throttles.map((x) => [x.inFlight, x.starts1s])).toEqual([[2, 2]]);
		expect(host.throttles[0]).toMatchObject({ retryAfter: "2", type: "RateLimitError" });
	});

	it("counts 429s by UTC hour", () => {
		expect(host.byHour[3]).toBe(2);
		expect(host.byHour[14]).toBe(1);
		expect(host.byHour.reduce((a, b) => a + b, 0)).toBe(3);
	});

	it("classifies by the pi-ai pattern: a usage-limit 429 is quota, an unknown 429 is rate", () => {
		const h = (type?: string, message?: string) => ({ ev: "head", id: "x", t: 0, status: 429, type, message }) as never;
		expect(throttleKind(h("GoUsageLimitError", "x"))).toBe("quota");
		expect(throttleKind(h("error", "insufficient_quota"))).toBe("quota");
		expect(throttleKind(h("RateLimitError", "slow down"))).toBe("rate");
		expect(throttleKind(h())).toBe("rate");
	});

	it("reads every file of the directory in order and prints the report", () => {
		const dir = tmp();
		writeFixture(dir);
		writeFileSync(join(dir, "notes.txt"), "not a log");
		expect(readEvents(dir)).toEqual(FIXTURE);
		const r = spawnSync(BIN, ["--dir", dir], { encoding: "utf-8", env: childEnv({}) });
		expect(r.status).toBe(0);
		expect(r.stdout.trimEnd().split("\n")).toEqual(formatReport(groups));
		expect(r.stdout).toContain(`host ${HOST}: 7 requests (1 unfinished), peak in flight 3, 429s 3 (quota 1, rate 2)`);
		expect(r.stdout).toContain("429s by UTC hour: 03h:2 14h:1");
		expect(r.stdout).toContain("quota B in flight 3, starts 1s 3 60s 4, GoUsageLimitError: Monthly usage limit reached");
	}, 20_000);

	it("--dir wins over a blank override, which alone is an error naming the variable", () => {
		const dir = tmp();
		writeFixture(dir);
		const withFlag = spawnSync(BIN, ["--dir", dir], { encoding: "utf-8", env: childEnv({ PI_REQUEST_LOG_DIR: "" }) });
		expect(withFlag.status).toBe(0);
		expect(withFlag.stdout).toContain(`host ${HOST}: 7 requests`);
		const withoutFlag = spawnSync(BIN, [], { encoding: "utf-8", env: childEnv({ PI_REQUEST_LOG_DIR: "" }) });
		expect(withoutFlag.status).not.toBe(0);
		expect(withoutFlag.stderr).toContain("PI_REQUEST_LOG_DIR is set but empty");
	}, 20_000);

	it("fails on a line that is not JSON", () => {
		const dir = tmp();
		writeFileSync(join(dir, "2026-12-06.jsonl"), "{oops\n");
		const r = spawnSync(BIN, ["--dir", dir], { encoding: "utf-8", env: childEnv({}) });
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("2026-12-06.jsonl:1: not JSON");
	}, 20_000);
});
