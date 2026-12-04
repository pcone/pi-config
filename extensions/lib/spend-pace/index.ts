/**
 * Entry point. Only this file reads the environment or the home directory;
 * the modules below take their directory and clock as arguments.
 */
import { homedir } from "node:os";
import { join } from "node:path";

export * from "./config.ts";
export * from "./pace.ts";
export * from "./ledger.ts";
export * from "./anchor.ts";
export * from "./state.ts";
export * from "./compose.ts";
export * from "./calibrate.ts";
export * from "./source.ts";
export * from "./hold.ts";
export * from "./notice.ts";
export * from "./files.ts";
export * from "./cli.ts";

/** `$SPEND_PACE_DIR`, else `~/.cache/spend-pace`. */
export function spendPaceDir(): string {
	return process.env.SPEND_PACE_DIR ?? join(homedir(), ".cache", "spend-pace");
}
