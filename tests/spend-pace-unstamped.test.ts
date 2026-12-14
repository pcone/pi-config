/**
 * WO-spend-why S2i: under `.env.test`'s depth 1 with no stamp and no scrub, the extension's rows
 * are unattributed:unstamped. The row clears the two spend stamps, which `.env.test` cannot (a real
 * variable wins over that file), and leaves `PI_SUBAGENT_DEPTH` ambient: that depth is the class.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPEND_ROLE_ENV, SPEND_SEAT_ENV } from "../extensions/lib/spend-attribution.ts";
import { UNSTAMPED_SEAT } from "../extensions/lib/spend-pace/index.ts";
import { GO, GO_MODEL, readRows, removeTempDirs, startSession } from "./helpers/spend-pace-session.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

afterAll(removeTempDirs);

describe("S2i: an unstamped run under the ambient depth is the unstamped seat", () => {
	it("the extension's turn row is seat unattributed:unstamped, role subagent, wo null", async () => {
		const dir = mkdtempSync(join(tmpdir(), "spend-pace-unstamped-"));
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
		// A pusher running the suite from inside a spend-stamped seat carries its stamp,
		// and `.env.test` never overrides a real variable (gh #72). Stamping one here is
		// what makes the clears below load-bearing in a bare run too. The work-order
		// stamp needs no clear: the unstamped arm records `wo: null` (spend-recorder.ts:66).
		const restoreStampSeat = setEnvForRow(SPEND_SEAT_ENV, "pi-pusher");
		const restoreStampRole = setEnvForRow(SPEND_ROLE_ENV, "orchestrator");
		const restoreSeat = setEnvForRow(SPEND_SEAT_ENV, undefined);
		const restoreRole = setEnvForRow(SPEND_ROLE_ENV, undefined);
		try {
			const h = await startSession(GO, GO_MODEL, ["hi"], [0.01]);
			try {
				expect(process.env.PI_SUBAGENT_DEPTH).toBe("1");
				expect(process.env.PI_SPEND_SEAT).toBeUndefined();
				await h.session.prompt("hello", { source: "rpc" });
				const turns = readRows(dir).filter((r) => r.kind === "turn") as Array<Record<string, unknown>>;
				expect(turns.map((r) => ({ seat: r.seat, role: r.role, cls: r.cls, wo: r.wo }))).toEqual([
					{ seat: UNSTAMPED_SEAT, role: "subagent", cls: "subagent", wo: null },
				]);
			} finally {
				await h.dispose();
			}
		} finally {
			restoreRole();
			restoreSeat();
			restoreStampRole();
			restoreStampSeat();
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
