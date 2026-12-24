/**
 * Entry point. Only this file reads the environment or the home directory;
 * the modules below take their directory and clock as arguments.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { envOverride } from "../env-path.ts";

export * from "./config.ts";
export * from "./pace.ts";
export * from "./ledger.ts";
export * from "./anchor.ts";
export * from "./state.ts";
export * from "./compose.ts";
export * from "./calibrate.ts";
export * from "./agy-usage.ts";
export * from "./source.ts";
export * from "./hold.ts";
export * from "./notice.ts";
export * from "./files.ts";
export * from "./lean.ts";
export * from "./sweep-due.ts";
export * from "./cli.ts";

/** The program label a `$SPEND_PACE_DIR` failure carries, and the label the extension's notice strips. */
export const SPEND_PACE_LABEL = "spend-pace";

/**
 * `$SPEND_PACE_DIR`, else `~/.cache/spend-pace`.
 *
 * A variable set but blank is an error, never an empty path: `""` names the cwd, so
 * the ledger, its reader and `bin/spend-pace status` would look somewhere nobody
 * chose. The rule is `envOverride`'s (`extensions/lib/env-path.ts`).
 * Rule: docs/design/spend-pace.md § Ledger.
 */
export function spendPaceDir(): string {
	return envOverride("SPEND_PACE_DIR", join(homedir(), ".cache", "spend-pace"), SPEND_PACE_LABEL);
}

/** The `bin/spend-pace` of the checkout this module is loaded from. */
export function spendPaceBin(): string {
	return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "bin", "spend-pace");
}
