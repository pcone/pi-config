/**
 * Path of APPEND_ORCHESTRATE.md, the orchestration half of the global
 * instructions (APPEND_SYSTEM.md is the core). The file sits beside the real
 * file that <agentDir>/APPEND_SYSTEM.md links to, so bin/setup does not link it.
 * Returns undefined when the file is absent, as resolveGlobalAppendPrompt does.
 */

import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

export function orchestrateAppendPath(agentDir: string = getAgentDir()): string | undefined {
	let core: string;
	try {
		core = realpathSync(join(agentDir, "APPEND_SYSTEM.md"));
	} catch {
		return undefined;
	}
	const candidate = join(dirname(core), "APPEND_ORCHESTRATE.md");
	return existsSync(candidate) ? candidate : undefined;
}
