/**
 * The request log's pure parts: the paced hosts, the event lines, the log file path.
 * Design: docs/design/model-proxy.md § Stage 1.
 */
import { homedir } from "node:os";
import { join } from "node:path";

import { UnusableEnvPathError } from "../env-path.ts";

/** The providers whose requests are logged (docs/design/model-proxy.md § Shape). */
export const PACED_PROVIDERS: readonly string[] = ["opencode-go", "anthropic", "openrouter"];

/** Overrides the log directory (tests, and `bin/request-log --dir` reads its own flag). */
export const REQUEST_LOG_DIR_ENV = "PI_REQUEST_LOG_DIR";

/** A 429 head carries the body's error type and message cut to this many characters. */
export const BODY_FIELD_MAX = 200;

/** The log files older than this many days are swept (`bin/scratch-sweep`). */
export const LOG_RETENTION_DAYS = 14;

/**
 * `$PI_REQUEST_LOG_DIR`, else `~/.cache/pi-requests`; `bin/request-log --dir` bypasses both.
 * A blank value throws naming it, never a relative directory: the write path reports that
 * once and the request goes on (docs/design/model-proxy.md § Stage 1).
 */
export function requestLogDir(): string {
	const dir = process.env[REQUEST_LOG_DIR_ENV];
	if (dir === undefined) return join(homedir(), ".cache", "pi-requests");
	if (dir.trim() === "") throw new UnusableEnvPathError(`${REQUEST_LOG_DIR_ENV} is set but empty`);
	return dir;
}

export type StartEvent = {
	ev: "start";
	t: number;
	pid: number;
	id: string;
	host: string;
	path: string;
	model?: string;
};
export type HeadEvent = {
	ev: "head";
	id: string;
	t: number;
	status: number;
	type?: string;
	message?: string;
	retryAfter?: string;
};
export type EndOutcome = "done" | "cancelled" | "aborted" | "failed";
export type EndEvent = { ev: "end"; id: string; t: number; outcome: EndOutcome; error?: string };
export type LogEvent = StartEvent | HeadEvent | EndEvent;

const cut = (s: string): string => (s.length > BODY_FIELD_MAX ? s.slice(0, BODY_FIELD_MAX) : s);

/**
 * The hosts of the paced providers' models: the host of each model's `baseUrl`. A paced model
 * without a parsable `baseUrl` throws: its requests would pass unlogged otherwise.
 */
export function pacedHosts(models: readonly { provider: string; id: string; baseUrl?: string }[]): Set<string> {
	const hosts = new Set<string>();
	for (const m of models) {
		if (!PACED_PROVIDERS.includes(m.provider)) continue;
		if (!m.baseUrl) throw new Error(`request log: model ${m.provider}/${m.id} has no baseUrl`);
		try {
			hosts.add(new URL(m.baseUrl).host);
		} catch {
			throw new Error(`request log: model ${m.provider}/${m.id} has an unparsable baseUrl ${m.baseUrl}`);
		}
	}
	return hosts;
}

export const startEvent = (a: { t: number; pid: number; id: string; host: string; path: string; model?: string }): StartEvent => {
	// An undefined model is left out of the JSON line.
	return { ev: "start", t: a.t, pid: a.pid, id: a.id, host: a.host, path: a.path, model: a.model };
};

/** A head line. A 429 adds the body's error `type` and `message` and any `retry-after` header. */
export function headEvent(a: {
	id: string;
	t: number;
	status: number;
	body?: { type?: string; message?: string };
	retryAfter?: string | null;
}): HeadEvent {
	const e: HeadEvent = { ev: "head", id: a.id, t: a.t, status: a.status };
	if (a.body?.type !== undefined) e.type = cut(a.body.type);
	if (a.body?.message !== undefined) e.message = cut(a.body.message);
	if (a.retryAfter) e.retryAfter = a.retryAfter;
	return e;
}

export function endEvent(a: { id: string; t: number; outcome: EndOutcome; error?: string }): EndEvent {
	const e: EndEvent = { ev: "end", id: a.id, t: a.t, outcome: a.outcome };
	if (a.outcome === "failed") e.error = a.error ?? "unknown error";
	return e;
}

/**
 * The error `type` and `message` of a provider's error body. Both shapes in use: the nested
 * `{"error":{"type","message"}}` and the flat `{"type","message"}`. A body that is not JSON
 * gives its text as the message.
 */
export function errorBodyFields(text: string): { type?: string; message?: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return text ? { message: text } : {};
	}
	const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);
	const root = obj(parsed);
	const inner = obj(root?.error);
	const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
	const type = str(inner?.type) ?? str(root?.type) ?? str(inner?.code) ?? str(root?.code);
	const message = str(inner?.message) ?? str(root?.message) ?? str(root?.error);
	return { ...(type !== undefined && { type }), ...(message !== undefined && { message }) };
}

/** `<dir>/<UTC date>.jsonl` */
export function logFile(dir: string, t: number): string {
	return join(dir, `${new Date(t).toISOString().slice(0, 10)}.jsonl`);
}
