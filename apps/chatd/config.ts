/**
 * chatd's configuration: the environment, with production defaults
 * (docs/design/chat.md § Configuration).
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
	homeserver: string;
	serverName: string;
	listen: { host: string; port: number };
	socket: string;
	owner: string;
	tokensFile: string;
	asToken: string;
	hsToken: string;
	disk: DiskConfig;
}

/** The disk watch's paths and thresholds, in percent used (015/45). `clearPct < warnPct < criticalPct`. */
export interface DiskConfig {
	paths: string[];
	warnPct: number;
	criticalPct: number;
	clearPct: number;
}

/** The socket path clients and chatd agree on. */
export function socketPath(env: NodeJS.ProcessEnv = process.env): string {
	if (env.CHATD_SOCKET) return env.CHATD_SOCKET;
	if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, "chatd.sock");
	throw new Error("chatd: neither CHATD_SOCKET nor XDG_RUNTIME_DIR is set, so there is no socket path");
}

/** `KEY=value` lines; `#` comments and blank lines ignored. */
function readTokens(file: string): { asToken: string; hsToken: string } {
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch (err) {
		throw new Error(`chatd: cannot read the token file ${file}: ${(err as NodeJS.ErrnoException).code ?? err}`);
	}
	const values = new Map<string, string>();
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const eq = line.indexOf("=");
		if (eq < 0) continue;
		values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
	}
	const asToken = values.get("AS_TOKEN");
	const hsToken = values.get("HS_TOKEN");
	const missing = [!asToken && "AS_TOKEN", !hsToken && "HS_TOKEN"].filter(Boolean);
	if (missing.length > 0) throw new Error(`chatd: the token file ${file} has no ${missing.join(" or ")}`);
	return { asToken: asToken!, hsToken: hsToken! };
}

function pct(env: NodeJS.ProcessEnv, key: string, dflt: number): number {
	const n = Number(env[key] ?? dflt);
	if (!Number.isInteger(n) || n <= 0 || n > 100) throw new Error(`chatd: ${key} ${env[key]} is not a whole percentage from 1 to 100`);
	return n;
}

function diskConfig(env: NodeJS.ProcessEnv): DiskConfig {
	const paths = (env.CHATD_DISK_PATHS ?? "/,/tmp").split(",").map((p) => p.trim());
	if (paths.some((p) => !p.startsWith("/"))) throw new Error(`chatd: CHATD_DISK_PATHS ${env.CHATD_DISK_PATHS} must list absolute paths, comma-separated`);
	const disk = { paths, warnPct: pct(env, "CHATD_DISK_WARN_PCT", 80), criticalPct: pct(env, "CHATD_DISK_CRITICAL_PCT", 90), clearPct: pct(env, "CHATD_DISK_CLEAR_PCT", 75) };
	if (!(disk.clearPct < disk.warnPct && disk.warnPct < disk.criticalPct)) {
		throw new Error(`chatd: the disk thresholds must satisfy clear < warn < critical, got ${disk.clearPct}, ${disk.warnPct}, ${disk.criticalPct}`);
	}
	return disk;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
	const listenRaw = env.CHATD_LISTEN ?? "10.213.47.1:9009";
	const colon = listenRaw.lastIndexOf(":");
	const port = Number(listenRaw.slice(colon + 1));
	if (colon < 0 || !Number.isInteger(port) || port <= 0) throw new Error(`chatd: CHATD_LISTEN ${listenRaw} is not host:port`);
	const tokensFile = env.CHATD_TOKENS ?? join(homedir(), ".config", "chatd", "tokens");
	return {
		homeserver: (env.CHATD_HOMESERVER ?? "https://chat.sjmcd.me").replace(/\/$/, ""),
		serverName: env.CHATD_SERVER_NAME ?? "chat.sjmcd.me",
		listen: { host: listenRaw.slice(0, colon), port },
		socket: socketPath(env),
		owner: env.CHATD_OWNER ?? "@scott:chat.sjmcd.me",
		tokensFile,
		...readTokens(tokensFile),
		disk: diskConfig(env),
	};
}
