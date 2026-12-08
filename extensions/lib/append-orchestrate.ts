/**
 * Path of APPEND_ORCHESTRATE.md, the orchestration half of the global
 * instructions (APPEND_SYSTEM.md is the core). The file sits beside the real
 * file that <agentDir>/APPEND_SYSTEM.md links to, so bin/setup does not link it.
 * Undefined only when there is no APPEND_SYSTEM.md at all (pi without this config).
 * The two files ship together, so a core without its orchestration half is a broken
 * install: throw, rather than run a seat without its dispatch and landing rules.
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
	if (!existsSync(candidate)) throw new Error(`APPEND_ORCHESTRATE.md is missing beside ${core}; it ships with APPEND_SYSTEM.md`);
	return candidate;
}
