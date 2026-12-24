/**
 * Antigravity (`agy usage --json`) quota reader.
 *
 * Parses both the shared Gemini quota (`gemini-5h`, `gemini-weekly`) and `agy`'s own
 * private 3P Claude quota (`3p-5h`, `3p-weekly`). The 3P quota is returned separately
 * so callers can display it for `agy` without ever admitting it into the shared Claude
 * or sweep pools (owner 2026-12-22).
 */
import type { PlanUsage, UsageWindow } from "../quota.ts";
import { warn } from "../safe-notify.ts";

export interface AgyUsageResult {
	gemini?: PlanUsage;
	agy3p?: PlanUsage;
}

export interface AgyCommandOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

/** Injectable runner for `agy usage --json` so tests never spawn the real binary. */
export type AgyRunner = () => Promise<AgyCommandOutput>;

const AGY_TIMEOUT_MS = 15_000;

interface AgyBucket {
	id?: unknown;
	remaining_fraction?: unknown;
	reset_time?: unknown;
}

function parseBucket(bucket: AgyBucket): UsageWindow | undefined {
	if (typeof bucket.remaining_fraction !== "number" || !Number.isFinite(bucket.remaining_fraction)) return undefined;
	const clamped = Math.max(0, Math.min(1, bucket.remaining_fraction));
	const percent = Math.round((1 - clamped) * 100);
	if (typeof bucket.reset_time === "string" && bucket.reset_time !== "") {
		const resetsAtMs = Date.parse(bucket.reset_time);
		if (!Number.isFinite(resetsAtMs)) return undefined;
		return { percent, resetsAtMs };
	}
	// An unused window (0% used) has not started its timer yet, so `reset_time` is absent.
	if (percent === 0) return { percent: 0 };
	return undefined;
}

/** Parse the JSON printed by `agy usage --json`. Returns undefined when no usable bucket is present. */
export function parseAgyUsage(json: unknown): AgyUsageResult | undefined {
	const groups = (json as { command?: { data?: { groups?: unknown } } })?.command?.data?.groups;
	if (!Array.isArray(groups)) return undefined;
	const gemini: PlanUsage = {};
	const agy3p: PlanUsage = {};
	for (const group of groups) {
		const buckets = (group as { buckets?: unknown })?.buckets;
		if (!Array.isArray(buckets)) continue;
		for (const raw of buckets) {
			if (!raw || typeof raw !== "object") continue;
			const bucket = raw as AgyBucket;
			if (bucket.id !== "gemini-5h" && bucket.id !== "gemini-weekly" && bucket.id !== "3p-5h" && bucket.id !== "3p-weekly") {
				continue;
			}
			const parsed = parseBucket(bucket);
			// A recognized bucket that is malformed rejects the whole payload rather than silently dropping a cap window.
			if (!parsed) return undefined;
			switch (bucket.id) {
				case "gemini-5h":
					gemini.rolling = parsed;
					break;
				case "gemini-weekly":
					gemini.weekly = parsed;
					break;
				case "3p-5h":
					agy3p.rolling = parsed;
					break;
				case "3p-weekly":
					agy3p.weekly = parsed;
					break;
			}
		}
	}
	const hasGemini = Boolean(gemini.rolling || gemini.weekly);
	const has3p = Boolean(agy3p.rolling || agy3p.weekly);
	if (!hasGemini && !has3p) return undefined;
	return {
		...(hasGemini ? { gemini } : {}),
		...(has3p ? { agy3p } : {}),
	};
}

/** Default production runner: executes `agy usage --json` with a bounded timeout. */
export async function defaultAgyRunner(): Promise<AgyCommandOutput> {
	const proc = Bun.spawn(["agy", "usage", "--json"], { stdout: "pipe", stderr: "pipe" });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<"timeout">((resolve) => {
		timer = setTimeout(() => {
			try {
				proc.kill();
			} catch {
				/* already exited */
			}
			resolve("timeout");
		}, AGY_TIMEOUT_MS);
	});
	try {
		const outcome = await Promise.race([
			Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]),
			timeout,
		]);
		if (outcome === "timeout") {
			return { exitCode: 124, stdout: "", stderr: `agy usage --json timed out after ${AGY_TIMEOUT_MS} ms` };
		}
		const [exitCode, stdout, stderr] = outcome;
		return { exitCode, stdout, stderr };
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** Run `agy usage --json` (through `runner`) and parse its JSON. Warns and returns undefined on failure. */
export async function fetchAgyUsage(runner: AgyRunner = defaultAgyRunner): Promise<AgyUsageResult | undefined> {
	let out: AgyCommandOutput;
	try {
		out = await runner();
	} catch (err) {
		warn(`gemini quota: agy usage runner failed: ${err instanceof Error ? err.message : String(err)}`);
		return undefined;
	}
	if (out.exitCode !== 0) {
		const detail = out.stderr.trim() || `exit ${out.exitCode}`;
		warn(`gemini quota: agy usage exited ${out.exitCode}: ${detail}`);
		return undefined;
	}
	try {
		const parsed = parseAgyUsage(JSON.parse(out.stdout));
		if (!parsed) warn("gemini quota: agy usage returned an unexpected payload");
		return parsed;
	} catch (err) {
		warn(`gemini quota: agy usage JSON invalid: ${err instanceof Error ? err.message : String(err)}`);
		return undefined;
	}
}
