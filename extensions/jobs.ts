/**
 * Background commands: `bash_background` starts one and `job_output` reads it.
 * One watcher reports each finished job to the session, including a session
 * that finished a job while it was reloading. Rules: `docs/design/background-jobs.md`.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";
import { Type } from "typebox";
import {
	jobDir,
	formatDuration,
	hasUnreportedRunningJob,
	readJob,
	readTail,
	reportFinishedJobs,
	startJob,
} from "./lib/jobs.ts";

const DEFAULT_TAIL = 40;
const TICK_MS = 1000;

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

function failure(e: unknown) {
	return {
		content: [{ type: "text" as const, text: message(e) }],
		isError: true as const,
		details: {},
	};
}

export default function jobsExtension(pi: ExtensionAPI): void {
	let currentSessionId: string | undefined;
	let watcher: ReturnType<typeof setInterval> | undefined;
	const send = (text: string): Promise<void> => pi.sendUserMessage(text, { deliverAs: "followUp" }) as Promise<void>;

	const ensureWatcher = (ctx: ExtensionContext): void => {
		currentSessionId = ctx.sessionManager.getSessionId();
		if (watcher) return;
		const interval = setInterval(async () => {
			const sessionId = currentSessionId;
			if (sessionId === undefined) return;
			try {
				const reported = await reportFinishedJobs({ sessionId, send });
				if (reported.length === 0 && !hasUnreportedRunningJob(sessionId)) {
					clearInterval(interval);
					if (watcher === interval) watcher = undefined;
				}
			} catch {
				// The reporter removes `reported` on a failed send, so the next
				// tick retries. There is no ctx to warn into from here.
			}
		}, TICK_MS);
		interval.unref();
		watcher = interval;
	};

	pi.registerTool({
		name: "bash_background",
		label: "Bash Background",
		description:
			"Start a shell command detached and return at once with a job id and log path. " +
			"For a command expected to run longer than about two minutes (a full test suite, a release build), " +
			"start it here and keep working or end the turn; the session is woken when it finishes.",
		promptSnippet: "Start a long shell command in the background",
		promptGuidelines: [
			"Keep a command whose output you need before your next step in `bash`; `bash_background` is for work you can leave running.",
		],
		parameters: Type.Object({
			command: Type.String({ description: "The shell command to run." }),
			cwd: Type.Optional(Type.String({ description: "Directory to run in; defaults to the session cwd." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			try {
				const started = await startJob({
					sessionId: ctx.sessionManager.getSessionId(),
					command: params.command,
					cwd: params.cwd ?? ctx.sessionManager.getCwd(),
				});
				ensureWatcher(ctx);
				return {
					content: [
						{
							type: "text" as const,
							text: `job ${started.id} started (pid ${started.pid})\nlog ${started.logPath}\njob_output id=${started.id} for status`,
						},
					],
					details: { id: started.id, pid: started.pid, logPath: started.logPath },
				};
			} catch (e) {
				return failure(e);
			}
		},
	});

	pi.registerTool({
		name: "job_output",
		label: "Job Output",
		description:
			"Read a background job's status, duration and log tail. Use the id returned by `bash_background`.",
		promptSnippet: "Check a background job and read its log tail",
		parameters: Type.Object({
			id: Type.String({ description: "The job id." }),
			tail: Type.Optional(Type.Number({ description: "Last lines to show, 1–1000 (default 40)." })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			try {
				const requested = params.tail ?? DEFAULT_TAIL;
				if (!Number.isInteger(requested)) throw new Error(`jobs: tail must be an integer, got ${requested}`);
				const tail = Math.max(1, Math.min(1000, requested));
				const sessionId = ctx.sessionManager.getSessionId();
				const status = readJob({ sessionId, id: params.id });
				const logPath = path.join(jobDir(sessionId, params.id), "log");
				const lines = readTail(logPath, tail);
				const first =
					status.state === "running"
						? `job ${params.id} running (${formatDuration(status.elapsedMs)} elapsed)`
						: `job ${params.id} exit=${status.code} (${formatDuration(status.durationMs)})`;
				return {
					content: [
						{
							type: "text" as const,
							text: [first, `log ${logPath}`, `--- last ${lines.length} lines ---`, ...lines].join("\n"),
						},
					],
					details: {
						id: params.id,
						state: status.state,
						...(status.state === "exited" ? { exit: status.code } : {}),
						logPath,
						tail,
					},
				};
			} catch (e) {
				return failure(e);
			}
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		currentSessionId = ctx.sessionManager.getSessionId();
		await reportFinishedJobs({ sessionId: currentSessionId, send });
		if (hasUnreportedRunningJob(currentSessionId)) ensureWatcher(ctx);
	});

	pi.on("session_shutdown", () => {
		if (watcher) clearInterval(watcher);
		watcher = undefined;
		currentSessionId = undefined;
	});
}
