/**
 * A `RunningSubagent`-shaped stub: just enough for the footer, delivery,
 * notify, detach and timer paths. Shared by the lifetime rows and the drop-log
 * row, which runs the delivery in its own process to see `PI_ASYNC_DEBUG` at
 * module load.
 */
import { randomUUID } from "node:crypto";

export function stubRunningSubagent(agentName = "test-agent"): any {
	return {
		proc: null,
		sessionId: `subagent-${randomUUID()}`,
		agentName,
		task: "test task",
		cwd: "/tmp",
		startedAt: Date.now(),
		progress: { turns: 3, filesRead: new Set(), filesModified: new Set(), errors: [], currentActivity: "testing" },
		messages: [],
		stdin: null,
		resolveOnStop: null,
		isDone: false,
		killedExplicitly: false,
		stoppedExplicitly: false,
		recoveredFinal: null,
		turnNudged: false,
		logPath: `/tmp/pi-subagent-test-${randomUUID()}.log`,
		logLines: [],
		stderrLines: [],
		watchHandle: null,
		sockPath: "",
		sockServer: null,
		sockClients: new Set(),
		worktreePath: null,
		isolationBranch: null,
		parentHeadCommit: null,
		parentCwd: "/tmp",
		parentTrackerKey: "test",
		usageStats: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, latestCacheHitRate: undefined },
		staleTimer: null,
		lastActivityMs: Date.now(),
		silenceTimer: null,
		silenceTimeoutMs: 0,
		killedVia: null,
	};
}
