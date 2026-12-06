/**
 * The request log's report (`bin/request-log`; docs/design/model-proxy.md § Stage 1): per host and
 * per model, the requests in flight (peak, and at each 429), the start rate over the last 1 s and
 * 60 s at each 429, and 429s by UTC hour. A 429 is a quota 429 when pi-ai's retry classifier
 * finds it not retryable (the non-retryable provider-limit pattern), else a rate 429.
 *
 * The log names a host, not a provider: each host is one paced provider's `baseUrl` host.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRetryableAssistantError } from "@earendil-works/pi-ai";
import type { EndEvent, HeadEvent, LogEvent, StartEvent } from "./events.ts";

export type Request = {
	id: string;
	start: StartEvent;
	head?: HeadEvent;
	end?: EndEvent;
	/** When the request stopped being in flight: its last event, and at least 1 ms after its start. */
	until: number;
};

export type Throttle = {
	t: number;
	model?: string;
	kind: "quota" | "rate";
	type?: string;
	message?: string;
	retryAfter?: string;
	/** Requests of the group in flight at the 429, the 429's own included. */
	inFlight: number;
	/** Starts of the group within the last 1 s and 60 s, the 429's own included. */
	starts1s: number;
	starts60s: number;
};

export type Group = {
	host: string;
	/** Absent for the host's own group. */
	model?: string;
	requests: number;
	/** Requests with no end line: the process died, or the body was never read to its end. */
	unfinished: number;
	peakInFlight: number;
	quota: number;
	rate: number;
	/** 429 counts by UTC hour of day, index 0 to 23. */
	byHour: number[];
	throttles: Throttle[];
};

/** Every `*.jsonl` file of the directory, in name (date) order. A line that is not JSON is an error. */
export function readEvents(dir: string): LogEvent[] {
	const events: LogEvent[] = [];
	for (const name of readdirSync(dir).filter((n) => n.endsWith(".jsonl")).sort()) {
		const lines = readFileSync(join(dir, name), "utf8").split("\n");
		lines.forEach((line, i) => {
			if (!line) return;
			try {
				events.push(JSON.parse(line) as LogEvent);
			} catch {
				throw new Error(`${join(dir, name)}:${i + 1}: not JSON`);
			}
		});
	}
	return events;
}

/** Join the events of each request by id. A head or end with no start is an error. */
export function joinRequests(events: readonly LogEvent[]): Request[] {
	const byId = new Map<string, Request>();
	for (const e of events) {
		if (e.ev === "start") {
			byId.set(e.id, { id: e.id, start: e, until: e.t + 1 });
			continue;
		}
		const r = byId.get(e.id);
		if (!r) throw new Error(`request log: ${e.ev} for unknown request ${e.id}`);
		if (e.ev === "head") r.head = e;
		else r.end = e;
		r.until = Math.max(r.until, e.t);
	}
	return [...byId.values()];
}

/** A 429 is a quota 429 when pi-ai will not retry it by its type and message; a 429 it retries is a rate 429. */
export function throttleKind(head: HeadEvent): "quota" | "rate" {
	const errorMessage = `429 ${head.type ?? ""}: ${head.message ?? ""}`;
	return isRetryableAssistantError({ stopReason: "error", errorMessage } as Parameters<typeof isRetryableAssistantError>[0])
		? "rate"
		: "quota";
}

function peak(reqs: readonly Request[]): number {
	// Ends sort before starts at the same instant: back-to-back requests do not overlap.
	const edges = reqs.flatMap((r) => [
		{ t: r.start.t, d: 1 },
		{ t: r.until, d: -1 },
	]);
	edges.sort((a, b) => a.t - b.t || a.d - b.d);
	let cur = 0;
	let max = 0;
	for (const e of edges) {
		cur += e.d;
		max = Math.max(max, cur);
	}
	return max;
}

function summarize(host: string, model: string | undefined, reqs: readonly Request[]): Group {
	const group: Group = {
		host,
		requests: reqs.length,
		unfinished: reqs.filter((r) => !r.end).length,
		peakInFlight: peak(reqs),
		quota: 0,
		rate: 0,
		byHour: new Array(24).fill(0),
		throttles: [],
	};
	if (model !== undefined) group.model = model;
	for (const r of reqs) {
		if (r.head?.status !== 429) continue;
		const t = r.head.t;
		const kind = throttleKind(r.head);
		group[kind] += 1;
		group.byHour[new Date(t).getUTCHours()] += 1;
		group.throttles.push({
			t,
			model: r.start.model,
			kind,
			type: r.head.type,
			message: r.head.message,
			retryAfter: r.head.retryAfter,
			inFlight: reqs.filter((o) => o.start.t <= t && (o.until > t || o === r)).length,
			starts1s: reqs.filter((o) => o.start.t <= t && o.start.t > t - 1_000).length,
			starts60s: reqs.filter((o) => o.start.t <= t && o.start.t > t - 60_000).length,
		});
	}
	group.throttles.sort((a, b) => a.t - b.t);
	return group;
}

/** One group per host, each followed by one per model of that host (requests with no model: "(none)"). */
export function buildReport(events: readonly LogEvent[]): Group[] {
	const byHost = new Map<string, Request[]>();
	for (const r of joinRequests(events)) {
		const list = byHost.get(r.start.host) ?? [];
		list.push(r);
		byHost.set(r.start.host, list);
	}
	const groups: Group[] = [];
	for (const host of [...byHost.keys()].sort()) {
		const reqs = byHost.get(host) as Request[];
		groups.push(summarize(host, undefined, reqs));
		const byModel = new Map<string, Request[]>();
		for (const r of reqs) {
			const key = r.start.model ?? "(none)";
			byModel.set(key, [...(byModel.get(key) ?? []), r]);
		}
		for (const model of [...byModel.keys()].sort()) groups.push(summarize(host, model, byModel.get(model) as Request[]));
	}
	return groups;
}

export function formatReport(groups: readonly Group[]): string[] {
	const out: string[] = [];
	for (const g of groups) {
		const pad = g.model === undefined ? "" : "  ";
		const name = g.model === undefined ? `host ${g.host}` : `model ${g.model}`;
		out.push(
			`${pad}${name}: ${g.requests} requests (${g.unfinished} unfinished), peak in flight ${g.peakInFlight}, 429s ${g.quota + g.rate} (quota ${g.quota}, rate ${g.rate})`,
		);
		const hours = g.byHour.map((n, h) => (n ? `${String(h).padStart(2, "0")}h:${n}` : "")).filter(Boolean);
		if (hours.length) out.push(`${pad}  429s by UTC hour: ${hours.join(" ")}`);
		for (const th of g.throttles) {
			const detail = [th.type, th.message].filter(Boolean).join(": ");
			out.push(
				`${pad}  429 ${new Date(th.t).toISOString()} ${th.kind}${th.model ? ` ${th.model}` : ""} in flight ${th.inFlight}, starts 1s ${th.starts1s} 60s ${th.starts60s}${th.retryAfter ? `, retry-after ${th.retryAfter}` : ""}${detail ? `, ${detail}` : ""}`,
			);
		}
	}
	return out;
}
