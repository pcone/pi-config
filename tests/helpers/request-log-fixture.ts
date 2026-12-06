/** A fixed request log: seven requests on one host, two models, three 429s (one quota), one unfinished. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LogEvent } from "../../extensions/lib/request-log/index.ts";

export const T0 = Date.UTC(2026, 11, 6, 3, 0, 0);
export const HOST = "api.example:443";
const t = (ms: number) => T0 + ms;
const start = (id: string, ms: number, model: string): LogEvent => ({ ev: "start", t: t(ms), pid: 1, id, host: HOST, path: "/v1/chat", model });
const head = (id: string, ms: number, status: number, extra: object = {}): LogEvent => ({ ev: "head", id, t: t(ms), status, ...extra }) as LogEvent;
const end = (id: string, ms: number): LogEvent => ({ ev: "end", id, t: t(ms), outcome: "done" });

const LATE = 11 * 3_600_000;

export const FIXTURE: LogEvent[] = [
	start("r1", 1000, "A"), head("r1", 1100, 200),
	start("r2", 1500, "A"), head("r2", 1600, 429, { type: "RateLimitError", message: "slow down", retryAfter: "2" }), end("r2", 1650),
	start("r3", 2000, "B"), start("r7", 2050, "B"),
	head("r3", 2100, 429, { type: "GoUsageLimitError", message: "Monthly usage limit reached" }), end("r3", 2150),
	head("r7", 2200, 200), end("r7", 2500),
	start("r4", 3000, "A"), head("r4", 3100, 200), end("r4", 4000),
	start("r6", 4000, "B"),
	end("r1", 5000),
	start("r5", LATE, "A"), head("r5", LATE + 100, 429, { type: "RateLimitError", message: "slow down" }), end("r5", LATE + 150),
];

/** The fixture as two files, split at the r4 line, so a report reads more than one day. */
export function writeFixture(dir: string): void {
	mkdirSync(dir, { recursive: true });
	const cut = FIXTURE.findIndex((e) => e.ev === "start" && e.id === "r4");
	const lines = (es: LogEvent[]) => es.map((e) => JSON.stringify(e)).join("\n") + "\n";
	writeFileSync(join(dir, "2026-12-06.jsonl"), lines(FIXTURE.slice(0, cut)));
	writeFileSync(join(dir, "2026-12-07.jsonl"), lines(FIXTURE.slice(cut)));
}
