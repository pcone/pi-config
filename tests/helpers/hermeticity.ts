/**
 * The subagent-boundary hermeticity rows, parameterised by the suite that runs them: which
 * directories to scan, how many files each count row must find, which billed files must be
 * present, and the base for relative paths in messages. The rows and their reasons are in
 * the calling test file (tests/subagent-boundary-hermeticity.test.ts).
 */

import { it, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { INJECTED_ENV_VARS, childEnv, scrubSubagentEnv, setEnvForRow } from "./subagent-env.ts";

export interface HermeticityOptions {
	/** Directories walked for test files (rows 4, 5) and for spawn sites (row 5). */
	roots: string[];
	/** Relative paths in failure messages are relative to this. */
	base: string;
	/** The calling test file: row 4 does not scan it, and row 5's messages label it `<fixture>`. */
	self: string;
	/** Row 4: the number of billed-call files must reach this. */
	billedFloor: number;
	/** Row 4: files that must be among the billed-call files. */
	requiredBilled: string[];
	/** Row 5: the number of files with spawn sites must reach this. */
	spawnFloor: number;
}

/** Registers the six hermeticity rows. Call inside a `describe`. */
export function hermeticityRows(opts: HermeticityOptions): void {
	const { roots, self, billedFloor, requiredBilled, spawnFloor } = opts;
	const ctx = { base: opts.base, self };

	it("this run carries the injected gate env", () => {
		// The other rows read the env, so a run that lost the injection would pass by testing
		// nothing. `.env.test` supplies it; a real environment variable (a subagent's own run)
		// wins over the file, so the value is checked for presence, not for the file's shape —
		// except PI_IS_SUBAGENT, which the harness always sets to 1.
		for (const key of INJECTED_ENV_VARS) {
			expect({ key, set: process.env[key] !== undefined }).toEqual({ key, set: true });
		}
		expect(process.env.PI_IS_SUBAGENT).toBe("1");
	});

	it("childEnv drops NODE_ENV, so a scrubbed parent's bun child cannot re-read .env.test", () => {
		expect(process.env.NODE_ENV).toBe("test"); // bun test sets it, which is the hazard
		expect(childEnv().NODE_ENV).toBeUndefined();
		// An explicit override is a caller's choice, and one that is not NODE_ENV still lands.
		// The depth is carried through, not pinned to `.env.test`'s value: a depth-2 subagent run
		// inherits `"2"`, and a literal reds it on a correct tree (pi-config#45).
		expect(childEnv({ PI_IS_SUBAGENT: undefined })).toMatchObject({
			PI_SUBAGENT_DEPTH: process.env.PI_SUBAGENT_DEPTH ?? "1",
		});
		expect(childEnv({ PI_IS_SUBAGENT: undefined }).PI_IS_SUBAGENT).toBeUndefined();
	});

	it("a spawned child carries PI_PEER_NAME unless an override or a scrub removes it", () => {
		// The harness sets PI_PEER_NAME in every subagent process (docs/design/subagent-tools.md § The child), so a suite run
		// inside a named session leaks the name to every child a file that does not scrub it
		// spawns. Three spawns separate the paths: `childEnv({ PI_PEER_NAME: undefined })` deletes
		// the live value; a plain `childEnv()` still carries it, which pins the spread; and a
		// `scrubSubagentEnv()` before the plain call removes it, which pins the scrub set. The
		// override spawn catches a broken `undefined` deletion, the scrubbed spawn a scrub set that
		// no longer names PI_PEER_NAME.
		const peerNameSeenByChild = (env: NodeJS.ProcessEnv): string | undefined => {
			const run = spawnSync(process.execPath, ["-e", "process.stdout.write(process.env.PI_PEER_NAME ?? '<unset>')"], {
				encoding: "utf8",
				timeout: 30_000,
				env,
			});
			expect(run.error).toBeUndefined();
			expect(run.status).toBe(0);
			const name = run.stdout.trim();
			return name === "<unset>" ? undefined : name;
		};
		const restoreRow = setEnvForRow("PI_PEER_NAME", "inherited-seat");
		try {
			expect(peerNameSeenByChild(childEnv({ PI_PEER_NAME: undefined }))).toBeUndefined();
			expect(peerNameSeenByChild(childEnv())).toBe("inherited-seat");
			const restoreScrub = scrubSubagentEnv();
			try {
				expect(peerNameSeenByChild(childEnv())).toBeUndefined();
			} finally {
				restoreScrub();
			}
		} finally {
			restoreRow();
		}
	});

	it("every file that makes billed model calls scrubs the gate env", () => {
		// This file's own detector source names the markers, so it matches itself; it makes no
		// billed calls.
		const paths = roots.flatMap(walk).filter((path) => TEST_FILE.test(path) && path !== self);
		const billed = paths.filter((path) => BILLED_CALL.test(readFileSync(path, "utf8")));
		// Vacuity guard: the floor is the count when this row landed. The required files are named
		// because each is a file the createAgentSession-only detector missed or a real pi runs in.
		expect(billed.length).toBeGreaterThanOrEqual(billedFloor);
		for (const required of requiredBilled) expect(billed).toContain(required);
		const unscrubbed = billed.filter((path) => !SCRUBS_GATE_ENV.test(readFileSync(path, "utf8")));
		expect(unscrubbed.map((path) => relative(ctx.base, path))).toEqual([]);
	});

	it("every child spawn under tests/ passes an explicit env", () => {
		const paths = roots.flatMap(walk);
		const inventory = paths.filter((path) => callSites(readFileSync(path, "utf8")).length > 0);
		// Inventory floor: "nothing reported" also describes a scanner that sees
		// nothing. The floor is the count when this row landed.
		expect(inventory.length).toBeGreaterThanOrEqual(spawnFloor);
		expect(paths.flatMap((path) => detectorBlindSpots(ctx, path))).toEqual([]);
		expect(paths.flatMap((path) => spawnSiteProblems(ctx, path))).toEqual([]);
	});

	it("the spawn-env detector fires on a bare spawn, clears an explicit env, and reads a trailing comma as punctuation", () => {
		const bare = `import { spawnSync } from "node:child_process";\nspawnSync("bun", ["test"]);\n`;
		const bareArgs = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { cwd: repo });\n`;
		const commentOnly = `// spawnSync("bun", ["test"]) in a comment is not a call site\nconst x = 1;\n`;
		const explicit = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { cwd: repo, env: childEnv() });\n`;
		const bunSpawn = `Bun.spawn(["true"], { env: childEnv() });\n`;
		// A trailing comma is punctuation, not an argument (pi-config#44). The comment after the
		// comma is blanked as code, so it is not an argument either.
		const trailingComma = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { env: childEnv() },);\n`;
		const trailingCommaTwo = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { cwd: repo, env: childEnv() },);\n`;
		const trailingCommaComment = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { env: childEnv() }, // why the explicit env\n);\n`;
		// The rule is toothless-proof: dropping the trailing comma must not silence a real
		// missing `env`, so the two failures are checked by their messages.
		const bareTrailingComma = `import { spawnSync } from "node:child_process";\nspawnSync("bun", ["test"],);\n`;
		const optionsTrailingComma = `import { execFileSync } from "node:child_process";\nexecFileSync("git", ["init"], { cwd: repo },);\n`;
		// Only the final piece is dropped, so an elided first argument leaves the options object
		// in second place: `f(,b)` is not silently repaired (pi-config#44).
		const elisionReported = `import { spawnSync } from "node:child_process";\nspawnSync(, { cwd: repo });\n`;
		const elisionCleared = `import { spawnSync } from "node:child_process";\nspawnSync(, { env: childEnv() });\n`;

		expect(spawnSiteProblems(ctx, self, bare)).toEqual([expect.stringContaining("no options object")]);
		expect(spawnSiteProblems(ctx, self, bareArgs)).toEqual([expect.stringContaining("options omit `env`")]);
		expect(spawnSiteProblems(ctx, self, commentOnly)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, explicit)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, bunSpawn)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, trailingComma)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, trailingCommaTwo)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, trailingCommaComment)).toEqual([]);
		expect(spawnSiteProblems(ctx, self, bareTrailingComma)).toEqual([expect.stringContaining("no options object")]);
		expect(spawnSiteProblems(ctx, self, optionsTrailingComma)).toEqual([
			expect.stringContaining("options omit `env`"),
		]);
		expect(spawnSiteProblems(ctx, self, elisionReported)).toEqual([
			expect.stringContaining("options omit `env`"),
		]);
		expect(spawnSiteProblems(ctx, self, elisionCleared)).toEqual([]);
	});
}

/**
 * A file makes billed model calls if it starts an in-process SDK session, or if it runs a real
 * `pi` child. The pi shapes are the entry points the live rows use: `PI_BIN` (turn-cap's
 * stand-in execs it), the stand-in shims themselves, and the chat rows' `connectLive`. A LOWER BOUND, as row 4's detector is —
 * a new shape has to be added here when it appears.
 */
const BILLED_CALL = /\bcreateAgentSession\b|\bconnectLive\b|\bPI_BIN\b|real-pi\.mjs|stand-in-pi\.mjs/;

/** A file scrubs the gate env if it *calls* either helper — an import is not a scrub. */
const SCRUBS_GATE_ENV = /\b(?:scrubSubagentEnv|unsetSubagentEnv)\s*\(/;

const SOURCE_FILE = /\.(?:ts|mts|js|mjs)$/;
const TEST_FILE = /\.test\.(?:ts|mts|js|mjs)$/;

function walk(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...walk(path));
		else if (SOURCE_FILE.test(entry.name)) found.push(path);
	}
	return found;
}

/**
 * `source` with string, template, comment and regex bodies blanked to spaces,
 * so a call named in a comment or a string is not mistaken for code. Offsets
 * and newlines are preserved, so mask slices line up with the raw source.
 */
function codeOnly(source: string): string {
	// `split("")` (code units, not `[...source]`) so mask offsets == source
	// offsets even if a file holds a non-BMP character.
	const out = source.split("");
	const blank = (from: number, to: number) => {
		for (let k = from; k < to && k < out.length; k++) if (out[k] !== "\n") out[k] = " ";
	};
	let i = 0;
	while (i < source.length) {
		if (source[i] === "/" && source[i + 1] === "/") {
			const stop = source.indexOf("\n", i);
			const end = stop === -1 ? source.length : stop;
			blank(i, end);
			i = end;
		} else if (source[i] === "/" && source[i + 1] === "*") {
			const stop = source.indexOf("*/", i + 2);
			const end = stop === -1 ? source.length : stop + 2;
			blank(i, end);
			i = end;
		} else if (source[i] === '"' || source[i] === "'" || source[i] === "`") {
			const quote = source[i];
			let j = i + 1;
			while (j < source.length) {
				if (source[j] === "\\") j += 2;
				else if (source[j] === quote) break;
				else j++;
			}
			blank(i + 1, j);
			i = j + 1;
		} else if (source[i] === "/" && startsRegex(source, i)) {
			// A regex body may hold quotes or backticks; left unblanked it would
			// open a bogus string that blanked the rest of the file (it did:
			// e2e-checkpoint's /`([^`]+\.jsonl)`/ swallowed the spawnSync below).
			let j = i + 1;
			let inClass = false;
			while (j < source.length) {
				const ch = source[j];
				if (ch === "\\") {
					j += 2;
					continue;
				}
				if (ch === "\n") break;
				if (inClass) {
					if (ch === "]") inClass = false;
				} else if (ch === "[") inClass = true;
				else if (ch === "/") break;
				j++;
			}
			if (j >= source.length || source[j] !== "/") {
				// No terminator on this line: it was a division after all.
				i++;
				continue;
			}
			blank(i + 1, j);
			i = j + 1;
			while (i < source.length && /[a-z]/.test(source[i])) i++; // flags
		} else i++;
	}
	return out.join("");
}

/** `/` here opens a regex, not a division: after an operator or a keyword. */
function startsRegex(source: string, at: number): boolean {
	let k = at - 1;
	while (k >= 0 && /\s/.test(source[k])) k--;
	if (k < 0) return true;
	if ("([{:;,=!&|?+-*%^~<>".includes(source[k])) return true;
	return /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|case|do|else|yield|await)\s*$/.test(
		source.slice(0, k + 1),
	);
}

/** The child-spawn call names this source declares (aliases resolved). */
function spawnApiNames(source: string): string[] {
	const names = new Set<string>(["Bun.spawn", "Bun.spawnSync"]);
	const imports = /import\s*(?:type\s+)?\{([^}]*)\}\s*from\s*["'](?:node:)?child_process["']/g;
	for (const match of source.matchAll(imports)) {
		for (const part of match[1].split(",")) {
			const name = part.trim().split(/\s+as\s+/).pop()?.trim() ?? "";
			if (/^\w+$/.test(name)) names.add(name);
		}
	}
	return [...names];
}

/** Split `text` at its depth-0 commas, ignoring commas inside (), [] and {}. */
function splitTopLevel(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ")" || ch === "]" || ch === "}") depth--;
		else if (ch === "," && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

type CallSite = { index: number; args: string[] };

/** Every spawn call site in `source`, its arguments split at depth 0. */
function callSites(source: string): CallSite[] {
	const mask = codeOnly(source);
	const sites: CallSite[] = [];
	for (const name of spawnApiNames(source)) {
		const pattern = new RegExp(`(?<![\\w.$])${name.replace(/\./g, "\\.")}\\s*\\(`, "g");
		for (const match of mask.matchAll(pattern)) {
			const open = (match.index ?? 0) + match[0].length - 1;
			let depth = 0;
			let close = -1;
			for (let i = open; i < mask.length; i++) {
				const ch = mask[i];
				if (ch === "(") depth++;
				else if (ch === ")") {
					depth--;
					if (depth === 0) {
						close = i;
						break;
					}
				}
			}
			if (close === -1) continue;
			// Args are split on the raw source at the mask's comma offsets: the
			// mask preserves offsets, and a comma only counts at depth 0.
			const interior = mask.slice(open + 1, close);
			const args: string[] = [];
			let depth2 = 0;
			let start = 0;
			for (let i = 0; i < interior.length; i++) {
				const ch = interior[i];
				if (ch === "(" || ch === "[" || ch === "{") depth2++;
				else if (ch === ")" || ch === "]" || ch === "}") depth2--;
				else if (ch === "," && depth2 === 0) {
					args.push(source.slice(open + 1 + start, open + 1 + i));
					start = i + 1;
				}
			}
			// A final piece that holds no code is a trailing comma (`f(a,)`), or a comment after
			// one, not an argument: kept, it reads as an options object the call does not have.
			// Only the final piece — `f(,b)` keeps its empty first argument (pi-config#44).
			if (interior.slice(start).trim() !== "") args.push(source.slice(open + 1 + start, close));
			sites.push({ index: match.index ?? 0, args });
		}
	}
	return sites;
}

/** Whether a call's options argument is an object literal carrying an `env`. */
function hasExplicitEnv(options: string | undefined): boolean {
	const text = (options ?? "").trim();
	if (!text.startsWith("{") || !text.endsWith("}")) return false;
	const properties = splitTopLevel(codeOnly(text).slice(1, -1));
	return properties.some((property) => /^\s*env\s*(?::|,|$)/.test(property));
}

/** "file:line — why" for every spawn in `path` that does not pass an explicit env. */
function spawnSiteProblems(
	ctx: { base: string; self: string },
	path: string,
	source = readFileSync(path, "utf8"),
): string[] {
	const problems: string[] = [];
	for (const site of callSites(source)) {
		const options = site.args.length > 1 ? site.args[site.args.length - 1] : undefined;
		if (hasExplicitEnv(options)) continue;
		const line = source.slice(0, site.index).split("\n").length;
		const where = `${path === ctx.self ? "<fixture>" : relative(ctx.base, path)}:${line}`;
		problems.push(
			options === undefined || !options.trim().startsWith("{")
				? `${where} — no options object: pass \`env\` explicitly (\`env: childEnv()\`)`
				: `${where} — options omit \`env\`: a spawn without it gets bun's startup env snapshot`,
		);
	}
	return problems;
}

/**
 * "file — why" for a file whose raw source calls a spawn API that the mask no
 * longer shows. The scan asserts nothing when it sees nothing, so a mask that
 * swallows code (a regex literal holding a backtick once did, hiding
 * e2e-checkpoint's spawnSync) would turn this row silently green.
 */
function detectorBlindSpots(ctx: { base: string }, path: string): string[] {
	const source = readFileSync(path, "utf8");
	if (callSites(source).length > 0) return [];
	// Names come from the masked source: a `node:child_process` import inside a fixture string is
	// not this file's import, and a self-test that spells one must not flag itself. The call
	// itself is searched in the raw source, because the case this row exists for is a call the
	// mask swallowed — e2e-checkpoint's /`([^`]+.jsonl)`/ once blanked the spawnSync below it.
	for (const name of spawnApiNames(codeOnly(source))) {
		if (name.startsWith("Bun.")) continue;
		if (new RegExp(`(?<![\\w.$])${name}\\s*\\(`).test(source)) {
			return [`${relative(ctx.base, path)} — raw source calls ${name}() but the scanner found no site`];
		}
	}
	return [];
}
