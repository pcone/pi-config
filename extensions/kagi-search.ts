/**
 * Kagi Search Extension
 *
 * Provides a `kagi_search` tool that the LLM can use to search the web
 * via the Kagi Search API, plus a `/kagi-key` command to set the API key.
 *
 * Configuration (in priority order):
 * 1. Environment variable KAGI_API_KEY
 * 2. ~/.pi/agent/kagi.json  {"apiKey": "..."}
 */

import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { Type } from "typebox";
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface KagiConfig {
	apiKey?: string;
}

interface KagiSearchMeta {
	trace: string;
	node: string;
	ms: number;
}

interface KagiSearchResult {
	url: string;
	title: string;
	snippet?: string;
	time?: string;
	image?: { url: string };
	props?: Record<string, unknown>;
}

interface KagiRelatedSearch {
	url: string;
	title: string;
	snippet?: string;
	props?: Record<string, unknown>;
}

interface KagiSearchError {
	code: string;
	message: string;
	url?: string;
}

interface KagiSearchResponse {
	meta: KagiSearchMeta;
	data: {
		search?: KagiSearchResult[];
		related_search?: KagiRelatedSearch[];
	} | null;
	errors?: KagiSearchError[];
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

const KAGI_CONFIG_PATH = join(homedir(), ".pi", "agent", "kagi.json");

/**
 * Build the Authorization header value for the Kagi v1 API.
 *
 * Kagi requires the `Bearer` scheme and answers any other scheme, including
 * the retired `Bot`, with HTTP 400 `general.malformed_token`. A key carrying a
 * scheme prefix or whitespace is a broken config, so it throws here, before a
 * request is made, rather than being silently repaired.
 *
 * The messages never echo the key.
 */
export function authHeader(apiKey: string): string {
	const key = apiKey.trim();
	if (key === "") {
		throw new Error(
			"Kagi API key is empty. Set the bare key with `/kagi-key <key>` " +
				`(stored in ${KAGI_CONFIG_PATH}) or in the KAGI_API_KEY environment variable.`,
		);
	}
	if (/\s/.test(key)) {
		throw new Error(
			"Kagi API key contains whitespace. Store the bare key, with no " +
				"`Bot `/`Bearer ` prefix and no line breaks, via `/kagi-key <key>` " +
				`(rewrites ${KAGI_CONFIG_PATH}).`,
		);
	}
	return `Bearer ${key}`;
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
	// Load API key: env var > global config > empty
	let apiKey = process.env.KAGI_API_KEY ?? "";

	// Try loading from ~/.pi/agent/kagi.json (global config). The key is loaded
	// once at extension init, so a hand-edited file needs a pi restart.
	try {
		if (existsSync(KAGI_CONFIG_PATH)) {
			const config: KagiConfig = JSON.parse(readFileSync(KAGI_CONFIG_PATH, "utf-8"));
			if (config.apiKey) {
				apiKey = config.apiKey;
			}
		}
	} catch {
		// Ignore read errors
	}

	const KAGI_API_URL = "https://kagi.com/api/v1/search";

	// Shared temp directory under ~/.pi/tmp/<extension-name>/. Search results
	// are saved here for later inspection via `read`. This is NOT a cache —
	// every kagi_search call hits the API fresh. Only the saved-JSON mechanism
	// reads from this dir (never the search).
	const tempRoot = resolve(homedir(), ".pi", "tmp");
	const searchDir = join(tempRoot, "kagi-search");
	mkdirSync(searchDir, { recursive: true });

	// Sweep stale temp files older than TEMP_TTL_MS on each pi startup.
	// Cleanup runs only here — no periodic or close-time sweeps.
	const TEMP_TTL_MS = 72 * 60 * 60 * 1000;
	try {
		const now = Date.now();
		for (const f of readdirSync(searchDir)) {
			const fp = join(searchDir, f);
			try {
				const age = now - statSync(fp).mtimeMs;
				if (age > TEMP_TTL_MS) rmSync(fp);
			} catch { /* race with concurrent removal */ }
		}
	} catch { /* dir may not exist yet */ }

	// ---- kagi_search tool --------------------------------------------------

	pi.registerTool({
		name: "kagi_search",
		label: "Kagi Search",
		description:
			"Search the web using the Kagi Search API. Returns a list of relevant results " +
			"with titles, URLs, and snippets. Use when you need up-to-date information " +
			"that is not in the model's training data.",
		promptSnippet: "Search the web for current information on any topic",
		promptGuidelines: [
			"Use kagi_search when you need up-to-date information from the web that is not in the model's training data.",
			"For programming questions, include specific error messages, library names, and version numbers in the query.",
			"Set limit to 3-5 for targeted queries, or omit for broader discovery.",
		],
		parameters: Type.Object({
			query: Type.String({ description: "Search query" }),
			limit: Type.Optional(
				Type.Integer({
					description: "Maximum number of results (default 10, max 20)",
					minimum: 1,
					maximum: 20,
				}),
			),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, _ctx) {
			if (!apiKey) {
				return {
					content: [
						{
							type: "text",
							text:
								"Kagi API key is not configured.\n\n" +
								"Set the **KAGI_API_KEY** environment variable, or create " +
								"`~/.pi/agent/kagi.json` with:\n\n" +
								'```json\n{"apiKey": "your-key-here"}\n```\n\n' +
								"Use `/kagi-key <your-key>` to save it right now.",
						},
					],
					details: { error: "no_api_key" },
					isError: true,
				};
			}

			const query = params.query;
			const body = { query };

			const response = await fetch(KAGI_API_URL, {
				method: "POST",
				headers: {
					Authorization: authHeader(apiKey),
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body),
				signal,
			});

			if (!response.ok) {
				const body = await response.text();

				// A rejected auth scheme is a config fault, not a transient API error:
				// name the scheme and the fix instead of echoing the raw body, which is
				// how a `Bot` token went unnoticed across many calls.
				if ((response.status === 400 || response.status === 401) && /malformed_token|invalid_token/.test(body)) {
					return {
						content: [
							{
								type: "text",
								text:
									`Kagi Search rejected the API key (HTTP ${response.status} ${response.statusText}).\n\n` +
									"The authorization scheme is `Bearer`. Kagi's v1 API requires it and " +
									"answers any other scheme, including the retired `Bot`, with " +
									"`general.malformed_token`.\n\n" +
									"The key is read from `~/.pi/agent/kagi.json` or the `KAGI_API_KEY` " +
									"environment variable, and must be stored bare — no `Bot `/`Bearer ` " +
									"prefix, no whitespace. Fix it with `/kagi-key <key>`, which also " +
									"updates this process. Editing `~/.pi/agent/kagi.json` by hand needs " +
									"a pi restart, since the key is loaded at extension init.\n\n" +
									`Response body:\n${body.slice(0, 1000)}`,
							},
						],
						details: { error: "auth_scheme", status: response.status },
						isError: true,
					};
				}

				return {
					content: [
						{
							type: "text",
							text:
								`Kagi Search API returned HTTP ${response.status} ${response.statusText}\n` +
								body.slice(0, 2000),
						},
					],
					details: { error: "api_error", status: response.status },
					isError: true,
				};
			}

			let json: KagiSearchResponse;
			try {
				json = (await response.json()) as KagiSearchResponse;
			} catch {
				return {
					content: [
						{
							type: "text",
							text: "Kagi Search API returned non-JSON response.",
						},
					],
					details: { error: "parse_error" },
					isError: true,
				};
			}

			// Check for API-level error
			if (json.errors && json.errors.length > 0) {
				const err = json.errors[0];
				return {
					content: [
						{
							type: "text",
							text: `Kagi Search API error [${err.code}]: ${err.message}`,
						},
					],
					details: { error: "api_error", code: err.code },
					isError: true,
				};
			}

			// No results or empty data
			if (!json.data || (!json.data.search && !json.data.related_search)) {
				return {
					content: [{ type: "text", text: `Search for "${query}" returned no results (${json.meta.ms}ms)` }],
					details: { query, resultCount: 0, responseTimeMs: json.meta.ms },
				};
			}

			// Save full results to temp file (always)
			const safeName = query.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 80);
			const dumpFile = join(searchDir, `${safeName}.json`);
			writeFileSync(dumpFile, JSON.stringify(json, null, 2));

			// Build inline summary for the LLM. Respect the requested limit:
			// if the caller asked for N results, show up to N; otherwise
			// default to 8. Always save the full response to disk.
			const results = json.data.search ?? [];
			const related = json.data.related_search ?? [];
			const inlineCount = params.limit ? Math.min(params.limit, results.length) : Math.min(8, results.length);

			const lines: string[] = [];
			for (const item of results.slice(0, inlineCount)) {
				const published = item.time ? ` _(Published: ${item.time})_` : "";
				lines.push(
					`- [${item.title}](${item.url})${published}`,
				);
			}
			if (results.length > inlineCount) {
				lines.push(`- *… and ${results.length - inlineCount} more results*`);
			}

			if (related.length > 0) {
				lines.push(
					`\n**Related:** ${related.map((r) => r.title).join(", ")}`,
				);
			}

			const summary = `Search for "${query}" — ${results.length} results (${json.meta.ms}ms). Full data saved to \`${dumpFile}\`. Use \`read\` to inspect it.`;

			return {
				content: [
					{
						type: "text",
						text: `${summary}\n\n${lines.join("\n")}`,
					},
				],
				details: {
					query,
					resultCount: results.length,
					relatedCount: related.length,
					responseTimeMs: json.meta.ms,
					savedTo: dumpFile,
				},
			};
		},
	});

	// ---- /kagi-key command --------------------------------------------------

	pi.registerCommand("kagi-key", {
		description: "View or set the Kagi Search API key (saved to ~/.pi/agent/kagi.json)",
		handler: async (args, ctx) => {
			const key = args?.trim();

			if (!key) {
				// Show current status
				if (apiKey) {
					const masked = apiKey.slice(0, 4) + "…" + apiKey.slice(-4);
					ctx.ui.notify(`Kagi API key is set: ${masked}`, "info");
				} else {
					ctx.ui.notify(
						"Kagi API key is not configured. " +
							"Pass it as an argument, set KAGI_API_KEY env var, " +
							"or create ~/.pi/agent/kagi.json manually.",
						"warn",
					);
				}
				return;
			}

			// Save to global config
			try {
				writeFileSync(KAGI_CONFIG_PATH, JSON.stringify({ apiKey: key }, null, 2));
			} catch (err) {
				ctx.ui.notify(
					`Failed to write ${KAGI_CONFIG_PATH}: ${(err as Error).message}`,
					"error",
				);
				return;
			}

			apiKey = key;
			ctx.ui.notify("Kagi API key saved to " + KAGI_CONFIG_PATH, "info");
		},
	});
}
