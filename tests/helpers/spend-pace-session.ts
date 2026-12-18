/**
 * Real in-process pi sessions with the spend-pace extension, on a faux provider named
 * `opencode-go`. Shared by the measure and hold rows. The usage endpoint is stubbed on
 * the global fetch: any other fetch throws. Faux reports cost 0, so tests/helpers/faux-priced.ts
 * prices each assistant message from a queue.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
// Compaction runs on pi-ai's global API registry; the faux API is registered there for the session.
import { registerApiProvider, unregisterApiProviders } from "../../node_modules/@earendil-works/pi-ai/dist/compat.js";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type AgentSession,
	type ExtensionMode,
} from "@earendil-works/pi-coding-agent";
import { FLEET_COMPACTION_EVENT } from "../extensions/lib/fleet-model.ts";
import { disposeSessionLikeTheRuntime } from "./session-teardown.ts";

export const EXTENSION = join(import.meta.dir, "..", "..", "extensions", "spend-pace.ts");
export const COMPACTION_MODEL = join(import.meta.dir, "..", "..", "extensions", "compaction-model.ts");
export const PRICER = join(import.meta.dir, "faux-priced.ts");
export const GO = "opencode-go";
export const GO_MODEL = "deepseek-v4.1-flash";
export const OTHER = "faux-other";

const roots: string[] = [];
export function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	roots.push(dir);
	return dir;
}
/** Call from `afterAll`: every temp dir this file's rows made. */
export function removeTempDirs(): void {
	for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export interface Row {
	t: number;
	sid: string;
	cls: string;
	model: string;
	cost: number;
	kind: string;
}

/** Every ledger row in `dir`, read straight from the segments. */
export function readRows(dir: string): Row[] {
	const ledger = join(dir, "ledger");
	if (!existsSync(ledger)) return [];
	return readdirSync(ledger)
		.flatMap((file) => readFileSync(join(ledger, file), "utf8").split("\n"))
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as Row);
}

/** A complete usage reading in the endpoint's JSON shape. */
export const USAGE_PAYLOAD = {
	usage: {
		rolling: { status: "ok", percent: 1, resetsAt: "2026-12-04T15:00:00.000Z" },
		weekly: { status: "ok", percent: 17, resetsAt: "2026-12-10T00:00:00.000Z" },
		monthly: { status: "ok", percent: 52, resetsAt: "2026-12-16T21:19:11.000Z" },
	},
};

/** Route the usage endpoint; a hang never answers. Installed for one session; the returned restore puts fetch back. */
export function stubUsageFetch(hang: boolean, payload: () => unknown = () => USAGE_PAYLOAD): () => void {
	const real = globalThis.fetch;
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input instanceof Request ? input.url : input);
		if (!url.includes("/zen/go/v1/usage")) throw new Error(`test: unexpected fetch ${url}`);
		if (hang) return new Promise<Response>(() => {});
		return new Response(JSON.stringify(payload()), { status: 200 });
	}) as typeof fetch;
	return () => {
		globalThis.fetch = real;
	};
}

/** Resolve with `p`, or reject after `ms`: a hook that waits on the network fails the row, not the run. */
export function withinMs<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} did not return within ${ms} ms`)), ms);
	});
	return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

export interface Notice {
	level: string;
	text: string;
}

export interface Harness {
	session: AgentSession;
	/** Model requests the faux provider has served. */
	requests(): number;
	notes: Notice[];
	statuses: { key: string; text: string | undefined }[];
	dispose(): Promise<void>;
}

/** A UI stub that records notifications and status updates. Other UI methods are no-ops. */
export function stubUI(notes: Notice[], statuses: { key: string; text: string | undefined }[]): any {
	const recorder = {
		notify(text: string, level: string = "info") {
			notes.push({ level, text });
		},
		setStatus(key: string, text: string | undefined) {
			statuses.push({ key, text });
		},
	};
	return new Proxy(recorder, {
		get: (target: any, prop) => (prop in target ? target[prop] : () => undefined),
	});
}

export interface SessionOptions {
	settings?: Record<string, unknown>;
	/** The extension run mode the session binds with; default `tui`. */
	mode?: ExtensionMode;
	/** Load tests/helpers/faux-priced.ts's prices and compaction-model.ts, in that order, before the extension. */
	compactionModel?: boolean;
	/** The usage endpoint never answers. */
	hangUsage?: boolean;
	/** The usage endpoint's JSON for each fetch; default USAGE_PAYLOAD. */
	usagePayload?: () => unknown;
	/** The provider declares no API key: the extension's refresh has nothing to fetch with. */
	noKey?: boolean;
}

type Stream = (model: any, context: any, options: any) => any;

const ZERO_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * The faux provider never calls `onPayload`, which a real provider awaits before it sends:
 * the seam of `before_provider_request`. This wraps a faux stream so it does, and so a
 * request an abort ended while held is never served (the real provider fails it as aborted).
 */
function awaitingPayloadHook(stream: Stream): Stream {
	return (model, context, options) => {
		const outer = createAssistantMessageEventStream();
		void (async () => {
			try {
				await options?.onPayload?.({}, model);
				if (options?.signal?.aborted) {
					const aborted = {
						role: "assistant" as const,
						content: [],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage: ZERO_USAGE,
						stopReason: "aborted" as const,
						errorMessage: "Request was aborted",
						timestamp: Date.now(),
					};
					outer.push({ type: "error", reason: "aborted", error: aborted });
					outer.end(aborted);
					return;
				}
				const inner = stream(model, context, options);
				for await (const event of inner) outer.push(event);
				outer.end(await inner.result());
			} catch (error) {
				const failed = {
					role: "assistant" as const,
					content: [],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: ZERO_USAGE,
					stopReason: "error" as const,
					errorMessage: error instanceof Error ? error.message : String(error),
					timestamp: Date.now(),
				};
				outer.push({ type: "error", reason: "error", error: failed });
				outer.end(failed);
			}
		})();
		return outer;
	};
}

/**
 * A root pi session on a faux `provider`/`modelId`. `texts` are the scripted replies in
 * order; `costs` the dollars each finalized assistant message is priced at, in order.
 */
export async function startSession(
	provider: string,
	modelId: string,
	texts: string[],
	costs: number[],
	options: SessionOptions = {},
): Promise<Harness> {
	const agentDir = tempDir("spend-pace-agent-");
	const cwd = tempDir("spend-pace-cwd-");
	const restoreFetch = stubUsageFetch(options.hangUsage === true, options.usagePayload);

	const handle = fauxProvider({ provider, models: [{ id: modelId, reasoning: false }] });
	handle.setResponses(texts.map((t) => fauxAssistantMessage(t)));
	(handle.provider as any).stream = awaitingPayloadHook((handle.provider as any).stream);
	(handle.provider as any).streamSimple = awaitingPayloadHook((handle.provider as any).streamSimple);
	const modelRuntime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: join(agentDir, "models.json"),
	});
	// The faux provider declares a fake API key, so the extension's usage refresh runs (against the stub).
	const keyed = options.noKey
		? handle.provider
		: { ...handle.provider, auth: { apiKey: { name: "test key", resolve: async () => ({ auth: { apiKey: "test-key" } }) } } };
	modelRuntime.registerNativeProvider(keyed as typeof handle.provider);
	const apiId = (handle as unknown as { api: string }).api;
	registerApiProvider({
		api: apiId,
		stream: (handle.provider as any).stream,
		streamSimple: (handle.provider as any).streamSimple,
	} as any, apiId);
	const model = modelRuntime.getModel(provider, modelId);
	if (!model) throw new Error(`faux model ${provider}/${modelId} not registered`);
	(globalThis as { __fauxCosts?: number[] }).__fauxCosts = [...costs];
	const settingsManager = SettingsManager.inMemory(options.settings ?? {});
	const extensions = [PRICER, ...(options.compactionModel ? [COMPACTION_MODEL] : []), EXTENSION];
	const loader = new DefaultResourceLoader({
		cwd,
		agentDir,
		additionalExtensionPaths: extensions,
		noSkills: true,
		noThemes: true,
		noPromptTemplates: true,
		noContextFiles: true,
		settingsManager,
	});
	await loader.reload();
	const created = await createAgentSession({
		cwd,
		model,
		thinkingLevel: "off",
		modelRuntime,
		resourceLoader: loader,
		tools: [],
		sessionManager: SessionManager.inMemory(cwd),
		settingsManager,
	});
	const notes: Notice[] = [];
	const statuses: { key: string; text: string | undefined }[] = [];
	await created.session.bindExtensions({ uiContext: stubUI(notes, statuses), mode: options.mode ?? "tui" });
	return {
		session: created.session,
		requests: () => handle.state.callCount,
		notes,
		statuses,
		async dispose() {
			try {
				await disposeSessionLikeTheRuntime(created.session);
			} finally {
				unregisterApiProviders(apiId);
				restoreFetch();
			}
		},
	};
}

