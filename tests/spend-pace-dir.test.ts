/**
 * The `SPEND_PACE_DIR` rule: unset takes `~/.cache/spend-pace`, set but blank is
 * an error naming the variable, any other value is used unchanged. A blank value
 * used to answer `""`, a directory relative to cwd, so the ledger, its reader and
 * `bin/spend-pace status` could all look somewhere nobody chose.
 */
import { describe, expect, it } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";

import { UnusableEnvPathError } from "../extensions/lib/env-path.ts";
import { spendPaceDir } from "../extensions/lib/spend-pace/index.ts";
import { setEnvForRow } from "./helpers/subagent-env.ts";

const BLANK = "spend-pace: SPEND_PACE_DIR is set but empty";

describe("spendPaceDir — the SPEND_PACE_DIR rule", () => {
	it("throws naming the variable when set to an empty string", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", "");
		try {
			expect(() => spendPaceDir()).toThrow(BLANK);
			expect(() => spendPaceDir()).toThrow(UnusableEnvPathError);
		} finally {
			restore();
		}
	});

	it("throws for a whitespace-only value", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", "   ");
		try {
			expect(() => spendPaceDir()).toThrow(BLANK);
			expect(() => spendPaceDir()).toThrow(UnusableEnvPathError);
		} finally {
			restore();
		}
	});

	it("unset gives ~/.cache/spend-pace", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", undefined);
		try {
			expect(spendPaceDir()).toBe(join(homedir(), ".cache", "spend-pace"));
		} finally {
			restore();
		}
	});

	it("a set path is returned unchanged", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", "/tmp/x");
		try {
			expect(spendPaceDir()).toBe("/tmp/x");
		} finally {
			restore();
		}
	});

	it("a relative path is used unchanged", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", "rel/ledger");
		try {
			expect(spendPaceDir()).toBe("rel/ledger");
		} finally {
			restore();
		}
	});

	it("a path with surrounding whitespace is returned unchanged, not trimmed", () => {
		const restore = setEnvForRow("SPEND_PACE_DIR", " /tmp/x ");
		try {
			expect(spendPaceDir()).toBe(" /tmp/x ");
		} finally {
			restore();
		}
	});
});
