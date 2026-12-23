/**
 * PI_SUBAGENT_META_DIR must redirect the metas registry for the writer and
 * `resolveSubagentMeta`. Both still use the box's live `/tmp` (decision 053
 * deferred moving them together): a meta written through metaPath ignores the
 * overridden dir, a meta in that dir is invisible, and a lookup miss parses
 * every meta in `/tmp`.
 *
 * Run: HEAVY_SLOT_HELD=1 bun test tests/subagent-meta-dir.test.ts
 */

import { describe, expect, it, spyOn } from "bun:test";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	PI_SUBAGENT_META_DIR_ENV,
	resolveSubagentMeta,
} from "../extensions/lib/subagent-state.ts";
import { metaPath, readMetaJson, resolveRunningSession, writeMetaJson } from "../extensions/subagent-async/index.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

function tempMetaDir(): string {
	return mkdtempSync(join(tmpdir(), "pi-subagent-meta-dir-"));
}

describe("PI_SUBAGENT_META_DIR for resolveSubagentMeta", () => {
	it("resolves a meta in the overridden metas dir, not /tmp", () => {
		const dir = tempMetaDir();
		const sid = `subagent-${randomUUID()}`;
		writeFileSync(join(dir, `pi-subagent-${sid}.meta.json`), JSON.stringify({ piSessionId: sid }));
		const restore = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, dir);
		try {
			expect(resolveSubagentMeta(sid.slice(-12))?.sid).toBe(sid);
		} finally {
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("writes a meta in the overridden metas dir, not /tmp", () => {
		const dir = tempMetaDir();
		const sid = `subagent-${randomUUID()}`;
		const legacyPath = `/tmp/pi-subagent-${sid}.meta.json`;
		const restore = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, dir);
		try {
			expect(metaPath(sid)).toBe(join(dir, `pi-subagent-${sid}.meta.json`));
			writeMetaJson(sid, { piSessionId: sid });
			expect(existsSync(join(dir, `pi-subagent-${sid}.meta.json`))).toBe(true);
			expect(existsSync(legacyPath)).toBe(false);
			expect(readMetaJson(sid)?.piSessionId).toBe(sid);
		} finally {
			restore();
			try { unlinkSync(legacyPath); } catch { /* not there */ }
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not scan /tmp for an unknown id when the metas dir is overridden", () => {
		const dir = tempMetaDir();
		const restore = setEnvForRow(PI_SUBAGENT_META_DIR_ENV, dir);
		const scanned: string[] = [];
		const spy = spyOn(fs, "readdirSync").mockImplementation(((path: fs.PathLike) => {
			scanned.push(String(path));
			return [];
		}) as typeof fs.readdirSync);
		try {
			expect(resolveRunningSession(`subagent-${randomUUID()}`)).toBeNull();
			expect(scanned).not.toContain("/tmp");
		} finally {
			spy.mockRestore();
			restore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
