/**
 * The logging `fetch` wrapper (docs/design/model-proxy.md § Shape, § Stage 1). A request to a paced
 * host is logged start, head and end. The wrapper changes neither request nor response bytes and
 * never waits on the log: a failed write goes to `onFault` and the request goes on.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { endEvent, errorBodyFields, headEvent, type EndOutcome, type LogEvent, logFile, requestLogDir, startEvent } from "./events.ts";

/** Marks a wrapper and holds the `fetch` it wraps, so a reloaded extension wraps once. */
export const WRAPPED_FETCH = Symbol.for("pi-config.request-log.wrapped-fetch");

type Fetch = typeof globalThis.fetch;

/** Append each event as one line to the day's file; the first failure goes to `onFault`, once per process. */
export function logWriter(onFault: (err: Error) => void, dir: () => string = requestLogDir): (e: LogEvent) => void {
	let faulted = false;
	return (e) => {
		try {
			const file = logFile(dir(), e.t);
			try {
				appendFileSync(file, `${JSON.stringify(e)}\n`, { mode: 0o600 });
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
				mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
				appendFileSync(file, `${JSON.stringify(e)}\n`, { mode: 0o600 });
			}
		} catch (err) {
			if (faulted) return;
			faulted = true;
			onFault(err instanceof Error ? err : new Error(String(err)));
		}
	};
}

export type WrapperDeps = {
	inner: Fetch;
	/** The hosts to log; read on every request. */
	hosts: () => ReadonlySet<string>;
	write: (e: LogEvent) => void;
	now?: () => number;
	newId?: () => string;
	pid?: number;
};

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function requestUrl(input: Parameters<Fetch>[0]): URL | undefined {
	try {
		return new URL(input instanceof Request ? input.url : String(input));
	} catch {
		return undefined;
	}
}

/** The `model` of a string JSON body; absent for any other body. */
function bodyModel(body: unknown): string | undefined {
	if (typeof body !== "string") return undefined;
	try {
		const model = (JSON.parse(body) as { model?: unknown } | null)?.model;
		return typeof model === "string" ? model : undefined;
	} catch {
		return undefined;
	}
}

export function createLoggingFetch(deps: WrapperDeps): Fetch {
	const now = deps.now ?? Date.now;
	const newId = deps.newId ?? (() => crypto.randomUUID());
	const pid = deps.pid ?? process.pid;
	const { write, inner } = deps;

	const wrapper = (async (input: Parameters<Fetch>[0], init?: RequestInit): Promise<Response> => {
		const url = requestUrl(input);
		if (!url || !deps.hosts().has(url.host)) return inner(input, init);

		const id = newId();
		const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? undefined;
		write(startEvent({ t: now(), pid, id, host: url.host, path: url.pathname, model: bodyModel(init?.body) }));

		let ended = false;
		let onAbort: (() => void) | undefined;
		let headDone: Promise<void> = Promise.resolve();
		/** Once: the first outcome is the request's. `end` follows the 429 head's body read. */
		const finish = (outcome: EndOutcome, err?: unknown): void => {
			if (ended) return;
			ended = true;
			if (onAbort) signal?.removeEventListener("abort", onAbort);
			const t = now();
			void headDone.then(() => write(endEvent({ id, t, outcome, error: err === undefined ? undefined : message(err) })));
		};
		const failure = (err: unknown): void => (signal?.aborted ? finish("aborted") : finish("failed", err));
		if (signal) {
			onAbort = () => finish("aborted");
			signal.addEventListener("abort", onAbort, { once: true });
		}

		let res: Response;
		try {
			res = await inner(input, init);
		} catch (err) {
			failure(err);
			throw err;
		}

		const retryAfter = res.headers.get("retry-after");
		if (res.status === 429) {
			// A clone: the caller's body stays unread.
			const copy = res.clone();
			headDone = copy
				.text()
				.then((text) => errorBodyFields(text))
				.catch((err: unknown) => ({ message: `(unreadable body: ${message(err)})` }))
				.then((body) => write(headEvent({ id, t: now(), status: res.status, body, retryAfter })));
		} else {
			write(headEvent({ id, t: now(), status: res.status, retryAfter }));
		}

		if (!res.body || res.status < 200 || res.status > 599) {
			finish("done");
			return res;
		}
		const reader = res.body.getReader();
		const out = new ReadableStream<Uint8Array>(
			{
				async pull(controller) {
					try {
						const { done, value } = await reader.read();
						if (done) {
							controller.close();
							finish("done");
						} else controller.enqueue(value);
					} catch (err) {
						controller.error(err);
						failure(err);
					}
				},
				cancel(reason) {
					finish("cancelled");
					return reader.cancel(reason);
				},
			},
			{ highWaterMark: 0 },
		);
		const wrapped = new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
		Object.defineProperty(wrapped, "url", { value: res.url });
		Object.defineProperty(wrapped, "redirected", { value: res.redirected });
		return wrapped;
	}) as Fetch;
	(wrapper as unknown as Record<symbol, unknown>)[WRAPPED_FETCH] = inner;
	return wrapper;
}

/** The `fetch` a wrapper wraps, or the `fetch` itself when it is no wrapper. */
export function unwrapFetch(f: Fetch): Fetch {
	return ((f as unknown as Record<symbol, Fetch | undefined>)[WRAPPED_FETCH]) ?? f;
}
