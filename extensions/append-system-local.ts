/**
 * Append-System-Prompt Shim
 *
 * Places extra system-prompt fragments directly after the shared
 * APPEND_SYSTEM.md section, in this order:
 *
 *   1. APPEND_ORCHESTRATE.md, the orchestration instructions, read from the
 *      repo beside the real file of <agentDir>/APPEND_SYSTEM.md. Only for a
 *      top-level session (PI_SUBAGENT_DEPTH 0 or unset). Subagents get it
 *      from extensions/subagent-async/rpc.ts when their role is orchestrator.
 *   2. <agentDir>/APPEND_SYSTEM.local.md, a personal fragment that lives
 *      outside this repo (e.g. "it's okay to be a little jokey sometimes").
 *
 * Each file is optional: a missing or empty file adds nothing. <agentDir> is
 * pi's agent config dir (default ~/.pi/agent/, overridable via
 * PI_CODING_AGENT_DIR).
 *
 * Placement: the fragments go right after the shared append section, ahead
 * of any project context / skills / cwd that pi appends afterwards. With no
 * shared append section to anchor on (e.g. a custom --system-prompt), they go
 * at the end instead.
 *
 * before_agent_start rebuilds the system prompt fresh for each agent run, so
 * this never accumulates across turns. Each file is cached by mtime and
 * re-read on the next agent run after a save, so edits apply live.
 */

import { readFileSync, statSync } from "node:fs";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { orchestrateAppendPath } from "./lib/append-orchestrate.ts";
import { subagentDepth } from "./lib/subagent-depth.ts";

const LOCAL_APPEND_FILENAME = "APPEND_SYSTEM.local.md";

const cache = new Map<string, { mtimeMs: number; content: string }>();

/**
 * Return the trimmed contents of `filePath`, or undefined when the file is
 * absent or empty. Cached by mtime so an unchanged file costs one stat per
 * agent run; editing the file invalidates the cache automatically.
 */
function readFragment(filePath: string): string | undefined {
	let mtimeMs: number;
	try {
		mtimeMs = statSync(filePath).mtimeMs;
	} catch {
		// Missing file is the normal, expected state — stay silent.
		cache.delete(filePath);
		return undefined;
	}
	const hit = cache.get(filePath);
	if (hit && hit.mtimeMs === mtimeMs) {
		return hit.content || undefined;
	}
	let content: string;
	try {
		content = readFileSync(filePath, "utf-8").trim();
	} catch {
		cache.delete(filePath);
		return undefined;
	}
	if (content) cache.set(filePath, { mtimeMs, content });
	else cache.delete(filePath);
	return content || undefined;
}

/** The fragments for this run, in placement order. */
function appendFragments(): string[] {
	const files: string[] = [];
	if (subagentDepth() === 0) {
		const orchestrate = orchestrateAppendPath();
		if (orchestrate) files.push(orchestrate);
	}
	files.push(`${getAgentDir()}/${LOCAL_APPEND_FILENAME}`);
	return files.map(readFragment).filter((f): f is string => f !== undefined);
}

/**
 * Splice `fragment` into the assembled prompt directly after the shared
 * append section (when present), otherwise at the end. Pure so it can be
 * unit-tested without a running pi session.
 *
 * pi builds the prompt as: base → tools/guidelines → append section →
 * <project_context> → skills → cwd. Anchoring on `baseAppend` (the exact
 * injected APPEND_SYSTEM.md text) places the fragment right after the
 * shared append section and ahead of the project context. With no anchor the
 * fragment falls to the end of the prompt.
 */
export function injectFragment(
	prompt: string,
	baseAppend: string | undefined,
	fragment: string,
): string {
	const at = baseAppend && prompt.includes(baseAppend)
		? prompt.indexOf(baseAppend) + baseAppend.length
		: prompt.length;
	return `${prompt.slice(0, at)}\n\n${fragment}${prompt.slice(at)}`;
}

export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", async (event) => {
		const fragments = appendFragments();
		if (fragments.length === 0) return;
		return {
			systemPrompt: injectFragment(
				event.systemPrompt,
				event.systemPromptOptions.appendSystemPrompt,
				fragments.join("\n\n"),
			),
		};
	});
}
