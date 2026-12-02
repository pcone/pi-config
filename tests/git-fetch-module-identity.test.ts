/**
 * The shared checkout fetch must hold across the two extensions that call it:
 * `owner-asks` (background) and `seat-sync` (awaited).
 *
 * pi loads each extension through its own jiti instance with `moduleCache: false`
 * (`dist/core/extensions/loader.js`, `loadExtensionModule`), so
 * `extensions/lib/git-fetch.ts` is evaluated once per extension's graph — twice
 * in one process. State at module top level, like `inFlight`, is then two
 * separate maps and the second caller never joins the first.
 *
 * The row loads two copies of the module's own bytes, which are two module
 * instances in one process: the same shape the loader produces. It fails while
 * the in-flight map is per instance and passes when the join is process-wide.
 * Duplicating by path (`?query=`, a symlink) does not work here: bun resolves
 * both to one module.
 *
 * Run: bun test tests/git-fetch-module-identity.test.ts
 */

import { afterAll, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { childEnv } from "./helpers/subagent-env.ts";

const roots: string[] = [];
function tmp(name: string): string {
	const dir = mkdtempSync(join(tmpdir(), `pi-git-fetch-${name}-`));
	roots.push(dir);
	return dir;
}

afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { env: childEnv(), encoding: "utf8" }).trim();

/** A `git` that logs its argv and dwells on `fetch`, so a second caller arrives mid-fetch. */
function gitShim(): { dir: string; calls: () => string[] } {
	const dir = tmp("shim");
	const log = join(dir, "calls.log");
	writeFileSync(
		join(dir, "git"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nif [ "$1" = "fetch" ]; then sleep 0.4; exit 0; fi\nexec '${REAL_GIT}' "$@"\n`,
	);
	chmodSync(join(dir, "git"), 0o755);
	const calls = () =>
		existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter((line) => line !== "") : [];
	return { dir, calls };
}

/** A second copy of the module's bytes, which is a second module instance. */
function copyOfModule(name: string): string {
	const src = join(import.meta.dir, "..", "extensions", "lib");
	const dest = tmp(name);
	mkdirSync(dest, { recursive: true });
	for (const file of ["git-fetch.ts", "git-run.ts"]) {
		writeFileSync(join(dest, file), readFileSync(join(src, file)));
	}
	return join(dest, "git-fetch.ts");
}

async function withPathPrefix<T>(dir: string, body: () => Promise<T>): Promise<T> {
	const saved = process.env.PATH;
	process.env.PATH = saved === undefined ? dir : `${dir}:${saved}`;
	try {
		return await body();
	} finally {
		if (saved === undefined) delete process.env.PATH;
		else process.env.PATH = saved;
	}
}

it("one fetch in flight per checkout, across two module instances in one process", async () => {
	const first = await import(join(import.meta.dir, "..", "extensions", "lib", "git-fetch.ts"));
	const second = await import(copyOfModule("graph"));
	expect(first.fetchCheckout).not.toBe(second.fetchCheckout);

	const root = tmp("checkout");
	const shim = gitShim();
	const calls = await withPathPrefix(shim.dir, async () => {
		// Both calls land in one tick, so the second arrives while the first is running.
		const [a, b] = await Promise.all([
			first.fetchCheckout(root, { timeoutMs: 5_000 }),
			second.fetchCheckout(root, { timeoutMs: 5_000 }),
		]);
		expect(a.ok).toBe(true);
		expect(b.ok).toBe(true);
		expect(b.joined).toBe(true);
		return shim.calls();
	});

	expect(calls.filter((call) => call === "fetch --quiet")).toHaveLength(1);
});
