/**
 * The in-flight map is one per process, so its lifecycle holds across module
 * instances: an entry is deleted when its fetch settles, and a caller that
 * arrives afterwards starts its own fetch.
 *
 * Companion to `git-fetch-module-identity.test.ts`, which pins the join. This
 * file pins the delete, on a completed fetch and on a failed one. The two
 * module instances mirror the production graph; the rule itself does not need
 * them (the rows pass with a module-scope map too), so nothing here should be
 * read as evidence about the join.
 *
 * Run: bun test tests/git-fetch-module-identity-lifecycle.test.ts
 */

import { afterAll, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitShim, withPathPrefix } from "./helpers/git-shim.ts";

const roots: string[] = [];
function tmp(name: string): string {
	const dir = mkdtempSync(join(tmpdir(), `pi-git-fetch-lifecycle-${name}-`));
	roots.push(dir);
	return dir;
}

afterAll(() => {
	for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

/** A second copy of the module's bytes, which is a second module instance. */
function copyOfModule(name: string): string {
	const src = join(import.meta.dir, "..", "extensions", "lib");
	const dest = tmp(name);
	for (const file of ["git-fetch.ts", "git-run.ts"]) {
		writeFileSync(join(dest, file), readFileSync(join(src, file)));
	}
	return join(dest, "git-fetch.ts");
}

function fetches(calls: string[]): number {
	return calls.filter((call) => call === "fetch --quiet").length;
}

it("a caller after the first fetch finished spawns its own", async () => {
	const first = await import(join(import.meta.dir, "..", "extensions", "lib", "git-fetch.ts"));
	const second = await import(copyOfModule("graph"));
	expect(first.fetchCheckout).not.toBe(second.fetchCheckout);

	const root = tmp("checkout");
	const shim = gitShim(tmp("shim"), { fetch: "exit 0" });
	const calls = await withPathPrefix(shim.dir, async () => {
		// Awaited in turn, so the second call arrives after the first finished.
		const a = await first.fetchCheckout(root, { timeoutMs: 5_000 });
		const b = await second.fetchCheckout(root, { timeoutMs: 5_000 });
		expect(a.ok).toBe(true);
		expect(a.joined).toBe(false);
		expect(b.ok).toBe(true);
		expect(b.joined).toBe(false);
		return shim.calls();
	});

	expect(fetches(calls)).toBe(2);
});

it("a failed fetch leaves no entry behind", async () => {
	const first = await import(join(import.meta.dir, "..", "extensions", "lib", "git-fetch.ts"));
	const second = await import(copyOfModule("failed-graph"));
	expect(first.fetchCheckout).not.toBe(second.fetchCheckout);

	const root = tmp("checkout");
	const shim = gitShim(tmp("shim"), { fetch: 'echo "fatal: nope" >&2\nexit 128' });
	const calls = await withPathPrefix(shim.dir, async () => {
		const a = await first.fetchCheckout(root, { timeoutMs: 5_000 });
		const b = await second.fetchCheckout(root, { timeoutMs: 5_000 });
		expect(a).toEqual({ ok: false, stderr: "fatal: nope", joined: false });
		expect(b).toEqual({ ok: false, stderr: "fatal: nope", joined: false });
		return shim.calls();
	});

	expect(fetches(calls)).toBe(2);
});
