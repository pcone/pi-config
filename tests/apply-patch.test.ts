/**
 * Tests for the apply_patch opt-in tool (extensions-optin/apply-patch.ts).
 * Each row drives the registered tool against a temp dir. The tool is
 * captured from a fake pi, as the extension would register it.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import applyPatch from "../extensions-optin/apply-patch";

function captureTool(): any {
	let tool: any;
	applyPatch({
		registerTool: (t: any) => {
			tool = t;
		},
	} as any);
	return tool;
}

const tool = captureTool();
let root = "";
let cwd = "";

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "apply-patch-test-"));
	cwd = join(root, "work");
	mkdirSync(cwd);
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

const apply = (input: string) => tool.execute("call-1", { input }, undefined, undefined, { cwd, mode: "print" });

function put(rel: string, text: string): string {
	const abs = join(cwd, rel);
	mkdirSync(dirname(abs), { recursive: true });
	writeFileSync(abs, text);
	return abs;
}

const read = (abs: string) => readFileSync(abs, "utf8");

describe("apply_patch", () => {
	it("Add File writes a new file under a new relative directory", async () => {
		await apply("*** Begin Patch\n*** Add File: pkg/new.txt\n+hello\n+world\n*** End Patch");
		expect(read(join(cwd, "pkg", "new.txt"))).toBe("hello\nworld\n");
	});

	it("Delete File removes the file", async () => {
		const abs = put("gone.txt", "bye\n");
		await apply("*** Begin Patch\n*** Delete File: gone.txt\n*** End Patch");
		expect(existsSync(abs)).toBe(false);
	});

	it("Update File replaces the changed line and keeps context lines", async () => {
		const abs = put("a.ts", "one\ntwo\nthree\n");
		await apply("*** Begin Patch\n*** Update File: a.ts\n@@\n one\n-two\n+TWO\n three\n*** End Patch");
		expect(read(abs)).toBe("one\nTWO\nthree\n");
	});

	it("Update File with Move to writes the destination and removes the source", async () => {
		const src = put("old.txt", "keep\nchange\n");
		const dst = join(cwd, "moved", "new.txt");
		await apply(
			"*** Begin Patch\n*** Update File: old.txt\n*** Move to: moved/new.txt\n@@\n keep\n-change\n+changed\n*** End Patch",
		);
		expect(existsSync(src)).toBe(false);
		expect(read(dst)).toBe("keep\nchanged\n");
	});

	it("Update File keeps a CRLF file CRLF on every line, added lines included", async () => {
		const abs = put("w.txt", "one\r\ntwo\r\nthree\r\n");
		await apply("*** Begin Patch\n*** Update File: w.txt\n@@\n one\n-two\n+TWO\n+2b\n three\n*** End Patch");
		expect(read(abs)).toBe("one\r\nTWO\r\n2b\r\nthree\r\n");
	});

	it("Update File refuses a file mixing CRLF and LF, and leaves it unchanged", async () => {
		const abs = put("m.txt", "one\r\ntwo\nthree\r\n");
		await expect(apply("*** Begin Patch\n*** Update File: m.txt\n@@\n one\n-two\n+TWO\n*** End Patch")).rejects.toThrow(
			/mixes CRLF and LF/,
		);
		expect(read(abs)).toBe("one\r\ntwo\nthree\r\n");
	});

	it("fuzzy context prefers a trailing-whitespace match over an indentation-only match, keeping the file's line", async () => {
		const abs = put("f.txt", "  foo\nX\nfoo  \nX\n");
		await apply("*** Begin Patch\n*** Update File: f.txt\n@@\n foo\n-X\n+Y\n*** End Patch");
		expect(read(abs)).toBe("  foo\nX\nfoo  \nY\n");
	});

	it("fuzzy context prefers a trimmed match over a punctuation-normalised one", async () => {
		const abs = put("g.txt", "say \u201chi\u201d\nX\n  say \"hi\"\nX\n");
		await apply('*** Begin Patch\n*** Update File: g.txt\n@@\n say "hi"\n-X\n+Y\n*** End Patch');
		expect(read(abs)).toBe("say \u201chi\u201d\nX\n  say \"hi\"\nY\n");
	});

	it("fuzzy context matches typographic quotes in the file against ASCII quotes in the patch", async () => {
		const abs = put("h.txt", "say “hi”\nnext\n");
		await apply('*** Begin Patch\n*** Update File: h.txt\n@@\n say "hi"\n-next\n+NEXT\n*** End Patch');
		expect(read(abs)).toBe("say “hi”\nNEXT\n");
	});

	it("a failing hunk in the second file leaves both files unchanged and names the file and hunk", async () => {
		const first = put("first.txt", "alpha\n");
		const second = put("second.txt", "beta\n");
		await expect(
			apply(
				"*** Begin Patch\n*** Update File: first.txt\n@@\n-alpha\n+ALPHA\n*** Update File: second.txt\n@@\n-missing\n+X\n*** End Patch",
			),
		).rejects.toThrow(/hunk 2 of 2 \(\*\*\* Update File: second\.txt\) failed: Failed to find expected lines in second\.txt/);
		expect(read(first)).toBe("alpha\n");
		expect(read(second)).toBe("beta\n");
	});

	it("an absolute path outside the cwd is written as given", async () => {
		const outside = join(root, "outside", "x.txt");
		await apply(`*** Begin Patch\n*** Add File: ${outside}\n+out\n*** End Patch`);
		expect(read(outside)).toBe("out\n");
	});
});
