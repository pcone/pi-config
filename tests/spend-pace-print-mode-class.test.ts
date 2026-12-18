/**
 * A scripted `pi -p -ne -e extensions/spend-pace.ts …` run is not the owner talking
 * to a session. Print mode calls `session.prompt(text, { images })` with no source,
 * and `AgentSession.prompt` defaults `source` to "interactive"
 * (pi's `PromptOptions.source`), so the recorder's `source === "interactive"`
 * condition promotes a non-interactive run to the owner tier: rows carry
 * `cls: "owner"`, `role: "owner"`, and it is held only at the owner threshold.
 *
 * The owner tier means the owner is talking to the session: input typed at a TUI
 * (`source` interactive in mode `tui`), or owner chat mail (`[owner, …`). A print
 * mode run is `seat`.
 *
 * Run: bun test tests/spend-pace-print-mode-class.test.ts
 */
import { afterAll, describe, expect, it } from "bun:test";
import { GO, GO_MODEL, readRows, removeTempDirs, startSession, tempDir } from "./helpers/spend-pace-session.ts";
import { scrubSubagentEnv, setEnvForRow } from "./helpers/subagent-env.ts";

const restoreEnv = scrubSubagentEnv();
afterAll(restoreEnv);
afterAll(removeTempDirs);

describe("print mode is not the owner class", () => {
	it("a print-mode prompt with the default source is recorded as seat, not owner", async () => {
		const dir = tempDir("spend-pace-print-class-");
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		const h = await startSession(GO, GO_MODEL, ["done"], [0.01], { mode: "print" });
		try {
			// Exactly print-mode.js's call: no source, so pi supplies "interactive".
			await h.session.prompt("Review the landing at b714686.");
			const turns = readRows(dir).filter((r) => r.kind === "turn");
			expect(turns.map((r) => ({ cls: r.cls, role: r.role }))).toEqual([{ cls: "seat", role: "seat" }]);
			expect(turns[0].seat).toStartWith("pi-");
		} finally {
			await h.dispose();
			restore();
		}
	}, 20_000);
});
