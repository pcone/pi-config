/**
 * WO-spend-why S2i: under `.env.test`'s depth 1 with no stamp and no scrub, the extension's rows
 * are unattributed:unstamped. This file does not scrub the env, so the subagent class is the ambient one.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNSTAMPED_SEAT } from "../extensions/lib/spend-pace/index.ts";
import { GO, GO_MODEL, readRows, removeTempDirs, startSession } from "./helpers/spend-pace-session.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

afterAll(removeTempDirs);

describe("S2i: an unstamped run under the ambient depth is the unstamped seat", () => {
	it("the extension's turn row is seat unattributed:unstamped, role subagent, wo null", async () => {
		const dir = mkdtempSync(join(tmpdir(), "spend-pace-unstamped-"));
		const restore = setEnvForRow("SPEND_PACE_DIR", dir);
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
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
