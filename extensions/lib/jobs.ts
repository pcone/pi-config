/**
 * Job directories for detached commands: `~/.cache/pi-jobs/<session-id>/<job-id>/`.
 * The files in a dir are the job's whole state, so a reload or restart loses
 * nothing. Rules and format: `docs/design/background-jobs.md`.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { treeNewestWithin } from "./checkout-reaper.ts";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EXIT_VALUE = /^(0|[1-9][0-9]*)$/;
const TAIL_BYTES = 256 * 1024;
/** Lines in a completion notice. The tool's own default is 40. */
export const JOB_DONE_TAIL_LINES = 20;

let homeOverride: string | undefined;

/** Test seam: every path the module derives changes with the home. */
export function _testSetJobsHome(home?: string): void {
	homeOverride = home;
}

export function jobsHome(): string {
	return homeOverride ?? homedir();
}

export function jobsRoot(): string {
	return path.join(jobsHome(), ".cache", "pi-jobs");
}

function segment(what: string, value: string): string {
	if (!SEGMENT.test(value)) throw new Error(`jobs: invalid ${what} "${value}"`);
	return value;
}

/** The only constructors of a job path. The tools, watcher and sweep use these. */
export function sessionJobsDir(sessionId: string): string {
	return path.join(jobsRoot(), segment("session id", sessionId));
}

export function jobDir(sessionId: string, jobId: string): string {
	return path.join(sessionJobsDir(sessionId), segment("job id", jobId));
}

function stamp(date: Date): string {
	const p = (n: number): string => String(n).padStart(2, "0");
	return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`;
}

function newJobId(sessionId: string): string {
	const prefix = `${stamp(new Date())}-`;
	for (let attempt = 0; attempt < 64; attempt++) {
		const id = `${prefix}${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0")}`;
		if (!fs.existsSync(jobDir(sessionId, id))) return id;
	}
	throw new Error(`jobs: no free job id for session ${sessionId}`);
}

export interface StartJobOptions {
	sessionId: string;
	command: string;
	cwd: string;
}

export interface StartedJob {
	id: string;
	dir: string;
	logPath: string;
	pid: number;
}

/**
 * Start a command detached and return as soon as its wrapper is running.
 * `cmd` is written first: a dir without it was left by a creator that died
 * before the write and is not a job.
 */
export async function startJob({ sessionId, command, cwd }: StartJobOptions): Promise<StartedJob> {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(cwd);
	} catch (e) {
		throw new Error(`jobs: cannot use cwd "${cwd}": ${e instanceof Error ? e.message : String(e)}`, { cause: e });
	}
	if (!stat.isDirectory()) throw new Error(`jobs: cwd "${cwd}" is not a directory`);

	const id = newJobId(sessionId);
	const dir = jobDir(sessionId, id);
	const logPath = path.join(dir, "log");
	fs.mkdirSync(dir, { recursive: true });

	try {
		fs.writeFileSync(path.join(dir, "cmd"), `${command}\n`);
		const fd = fs.openSync(logPath, "a");
		let child: ChildProcess;
		try {
			// No `detached`: setsid would fork and the recorded pid would name
			// the process that exits. `$1` carries the dir, so the command
			// needs no quoting into the wrapper's `-c` string.
			child = spawn("setsid", ["sh", "-c", 'sh "$1/cmd"; printf "%s\\n" $? > "$1/exit"', "sh", dir], {
				cwd,
				stdio: ["ignore", fd, fd],
			});
		} catch (e) {
			fs.closeSync(fd);
			throw e;
		}
		fs.closeSync(fd);
		// The wrapper keeps running after this process exits.
		child.unref();
		const spawnError = once(child, "error");
		try {
			await Promise.race([once(child, "spawn"), spawnError]);
		} catch (e) {
			throw new Error(`jobs: job ${id} did not start from "${cwd}": ${e instanceof Error ? e.message : String(e)}`, { cause: e });
		}
		// An error after `spawn` belongs to the running wrapper, not to the
		// start; keep the rejected race observable without a second reporter.
		spawnError.catch(() => undefined);
		if (child.pid === undefined) throw new Error(`jobs: job ${id} has no wrapper pid`);
		fs.writeFileSync(path.join(dir, "pid"), `${child.pid}\n`);
		return { id, dir, logPath, pid: child.pid };
	} catch (e) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw e;
	}
}

export type JobStatus =
	| { state: "running"; elapsedMs: number }
	| { state: "exited"; code: number; durationMs: number };

/** Status from the files alone. No `exit` is running; a bad `exit` is an error. */
export function readJob({ sessionId, id, now = Date.now() }: { sessionId: string; id: string; now?: number }): JobStatus {
	const dir = jobDir(sessionId, id);
	if (!fs.existsSync(dir)) throw new Error(`jobs: no job ${id} in this session (${dir})`);
	const cmd = path.join(dir, "cmd");
	let cmdStat: fs.Stats;
	try {
		cmdStat = fs.statSync(cmd);
	} catch (e) {
		throw new Error(`jobs: job ${id} has no cmd (${cmd})`, { cause: e });
	}
	const exit = path.join(dir, "exit");
	let text: string;
	try {
		text = fs.readFileSync(exit, "utf8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: "running", elapsedMs: now - cmdStat.mtimeMs };
		throw new Error(`jobs: job ${id} cannot read ${exit}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
	}
	const value = text.trim();
	if (!EXIT_VALUE.test(value) || Number(value) > 255) {
		throw new Error(`jobs: job ${id} has a bad exit in ${exit}: ${JSON.stringify(text)}`);
	}
	const exitStat = fs.statSync(exit);
	return { state: "exited", code: Number(value), durationMs: exitStat.mtimeMs - cmdStat.mtimeMs };
}

/** The last `n` lines of at most the final 256 KiB, without a partial first or last line. */
export function readTail(file: string, n: number): string[] {
	let fd: number;
	try {
		fd = fs.openSync(file, "r");
	} catch (e) {
		throw new Error(`jobs: cannot read log ${file}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
	}
	try {
		const size = fs.fstatSync(fd).size;
		const start = Math.max(0, size - TAIL_BYTES);
		const buffer = Buffer.alloc(size - start + (start > 0 ? 1 : 0));
		fs.readSync(fd, buffer, 0, buffer.length, Math.max(0, start - 1));
		let text = buffer.toString("utf8");
		if (start > 0) {
			const preceding = buffer[0];
			text = text.slice(1);
			if (preceding !== 0x0a) {
				const cut = text.indexOf("\n");
				text = cut === -1 ? "" : text.slice(cut + 1);
			}
		}
		const lines = text.split("\n");
		if (lines[lines.length - 1] === "") lines.pop();
		return lines.slice(-n);
	} catch (e) {
		throw new Error(`jobs: cannot read log ${file}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
	} finally {
		fs.closeSync(fd);
	}
}

export function formatDuration(ms: number): string {
	const value = Math.max(0, Math.floor(ms));
	if (value < 1000) return `${(value / 1000).toFixed(1)}s`;
	if (value < 60_000) return `${Math.floor(value / 1000)}s`;
	if (value < 3_600_000) return `${Math.floor(value / 60_000)}m ${Math.floor((value % 60_000) / 1000)}s`;
	return `${Math.floor(value / 3_600_000)}h ${Math.floor((value % 3_600_000) / 60_000)}m`;
}

export function formatJobDone(id: string, code: number, durationMs: number, logPath: string, tail: string[]): string {
	return [`[job done] ${id} exit=${code} (${formatDuration(durationMs)}) log=${logPath}`, ...tail].join("\n");
}

function jobDirs(sessionId: string): string[] {
	const dir = sessionJobsDir(sessionId);
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw new Error(`jobs: cannot read ${dir}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
	}
	return entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => path.join(dir, entry.name))
		.sort();
}

/** A session dir that started no job has nothing to report; that is not an error. */
export function hasUnreportedRunningJob(sessionId: string): boolean {
	for (const dir of jobDirs(sessionId)) {
		if (!fs.existsSync(path.join(dir, "cmd"))) continue;
		if (fs.existsSync(path.join(dir, "exit")) || fs.existsSync(path.join(dir, "reported"))) continue;
		return true;
	}
	return false;
}

/** The one reporter. Marks before sending, then drops the mark if sending fails. */
export async function reportFinishedJobs({
	sessionId,
	send,
}: {
	sessionId: string;
	send: (text: string) => Promise<void>;
}): Promise<string[]> {
	const ids: string[] = [];
	for (const dir of jobDirs(sessionId)) {
		const id = path.basename(dir);
		const cmd = path.join(dir, "cmd");
		const exit = path.join(dir, "exit");
		const marker = path.join(dir, "reported");
		if (!fs.existsSync(cmd) || !fs.existsSync(exit) || fs.existsSync(marker)) continue;
		const status = readJob({ sessionId, id });
		if (status.state !== "exited") throw new Error(`jobs: job ${id} lost its exit while reporting (${dir})`);
		const text = formatJobDone(id, status.code, status.durationMs, path.join(dir, "log"), readTail(path.join(dir, "log"), JOB_DONE_TAIL_LINES));
		fs.writeFileSync(marker, `${new Date().toISOString()}\n`);
		try {
			await send(text);
		} catch (e) {
			fs.rmSync(marker, { force: true });
			throw e;
		}
		ids.push(id);
	}
	return ids;
}

/** The next representable double above a positive ms cutoff. */
function afterCutoff(cutoff: number): number {
	const view = new DataView(new ArrayBuffer(8));
	view.setFloat64(0, cutoff);
	view.setBigUint64(0, view.getBigUint64(0) + 1n);
	return view.getFloat64(0);
}

/** The reaper's jobs step: remove job dirs idle since `cutoffMs`, never throw. */
export async function dropOldJobDirs({
	cutoffMs,
	root = jobsRoot(),
}: {
	cutoffMs: number;
	root?: string;
}): Promise<{ dropped: string[]; problems: string[] }> {
	const result: { dropped: string[]; problems: string[] } = { dropped: [], problems: [] };
	let sessions: fs.Dirent[];
	try {
		sessions = fs.readdirSync(root, { withFileTypes: true });
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") result.problems.push(`${root} not read: ${e instanceof Error ? e.message : String(e)}`);
		return result;
	}
	const sessionDirs = sessions.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
	for (const session of sessionDirs) {
		const sessionDir = path.join(root, session.name);
		let jobs: fs.Dirent[];
		try {
			jobs = fs.readdirSync(sessionDir, { withFileTypes: true });
		} catch (e) {
			result.problems.push(`${sessionDir} not read: ${e instanceof Error ? e.message : String(e)}`);
			continue;
		}
		const jobDirs = jobs.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
		for (const job of jobDirs) {
			const dir = path.join(sessionDir, job.name);
			// The shared newest-file probe returns null when nothing is newer
			// than the cutoff; the next double keeps `<= cutoffMs` inclusive.
			if (treeNewestWithin(dir, afterCutoff(cutoffMs)) !== null) continue;
			try {
				fs.rmSync(dir, { recursive: true });
			} catch (e) {
				result.problems.push(`${dir} not removed: ${e instanceof Error ? e.message : String(e)}`);
				continue;
			}
			result.dropped.push(dir);
		}
		try {
			if (fs.readdirSync(sessionDir).length === 0) fs.rmdirSync(sessionDir);
		} catch (e) {
			result.problems.push(`${sessionDir} not removed: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return result;
}
