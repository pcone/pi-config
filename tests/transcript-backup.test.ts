/**
 * bin/transcript-backup: the storage cap, the backup into a local restic repo, the SigV4
 * signer, and the missing-file errors. Design and cap: README.md § Transcript backup.
 * No row reaches S3: the cap's lister is a stub, and every repo is a local temp dir.
 */

import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { childEnv } from "./helpers/subagent-env.ts";

const BIN = join(import.meta.dir, "..", "bin", "transcript-backup");
const roots: string[] = [];

afterAll(async () => {
	for (const root of roots) await rm(root, { recursive: true, force: true });
});

/**
 * Runs the entry with the lister and alert stubbed. `mode` picks the stubbed total; argv[4] is
 * the run's `now` in epoch seconds. With argv[5..7] (`file`, `mtime`, `when`), the entry rewrites
 * `file` to other bytes and sets its mtime: `when` "after-backup" edits once the snapshot is taken,
 * "after-walk" edits between prune's first stat of the file and its re-stat.
 */
const RUNNER = `
import datetime, importlib.machinery, importlib.util, os, sys
path, mode, alert_file, now = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
loader = importlib.machinery.SourceFileLoader("transcript_backup", path)
spec = importlib.util.spec_from_file_location("transcript_backup", path, loader=loader)
tb = importlib.util.module_from_spec(spec)
loader.exec_module(tb)
def total():
    if mode == "fail":
        raise tb.BackupError("stub lister: the listing failed")
    if mode == "crash":
        raise RuntimeError("stub lister: a bug")
    return {"under": 1, "cap": tb.CAP_BYTES}[mode]
def alert(text):
    with open(alert_file, "a") as f:
        f.write(text + "\\n")
if len(sys.argv) > 5:
    edited, edited_mtime, when = sys.argv[5], int(sys.argv[6]), sys.argv[7]
    def edit():
        with open(edited, "w") as f:
            f.write('{"turn":9,"edited":true}\\n')
        os.utime(edited, (edited_mtime, edited_mtime))
    if when == "after-backup":
        real_backup = tb.backup
        def backup_then_edit(*args):
            result = real_backup(*args)
            edit()
            return result
        tb.backup = backup_then_edit
    else:
        real_lstat = tb._lstat_or_none
        edits = []
        def lstat_then_edit(p):
            st = real_lstat(p)
            if p == edited and not edits:
                edits.append(1)
                edit()
            return st
        tb._lstat_or_none = lstat_then_edit
sys.exit(tb.main(total_bytes=total, alert=alert, now=datetime.datetime.fromtimestamp(now, datetime.timezone.utc)))
`;

/** Runs the signer on the SigV4 get-vanilla inputs and prints its Authorization value. */
const SIGNER = `
import importlib.machinery, importlib.util, sys
path = sys.argv[1]
loader = importlib.machinery.SourceFileLoader("transcript_backup", path)
spec = importlib.util.spec_from_file_location("transcript_backup", path, loader=loader)
tb = importlib.util.module_from_spec(spec)
loader.exec_module(tb)
print(tb.sign_v4("GET", "/", {}, {"host": "example.amazonaws.com", "x-amz-date": "20150830T123600Z"},
    tb.EMPTY_SHA256, "AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    "us-east-1", "service", "20150830T123600Z"))
`;

/** The AWS SigV4 test suite's get-vanilla case (aws4_testsuite/get-vanilla/get-vanilla.authz). */
const GET_VANILLA_AUTHZ =
	"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31";

interface Fixture {
	env: Record<string, string>;
	repo: string;
	alertFile: string;
	envFile: string;
	root: string;
}

/** A temp HOME with transcript dirs, a local restic repo, and an S3 env file pointing at it. */
function fixture(): Fixture {
	const root = mkdtempSync(join(tmpdir(), "transcript-backup-"));
	roots.push(root);
	const home = join(root, "home");
	mkdirSync(join(home, ".claude", "projects", "p"), { recursive: true });
	writeFileSync(join(home, ".claude", "projects", "p", "s.jsonl"), '{"turn":1}\n');
	mkdirSync(join(home, ".pi", "agent", "sessions"), { recursive: true });
	writeFileSync(join(home, ".pi", "agent", "sessions", "s.jsonl"), '{"turn":2}\n');

	const repo = join(root, "repo");
	const password = join(root, "password");
	writeFileSync(password, "test-password\n");
	const envFile = join(root, "ovh-s3.env");
	writeFileSync(
		envFile,
		`# test fixture\nAWS_ACCESS_KEY_ID=test-key\nAWS_SECRET_ACCESS_KEY=test-secret\nAWS_DEFAULT_REGION=sgp\nRESTIC_REPOSITORY=${repo}\n`,
	);
	const env = {
		PATH: [join(homedir(), "bin"), process.env.PATH ?? "/usr/bin:/bin"].join(":"),
		HOME: home,
		XDG_CACHE_HOME: join(root, "cache"),
		TRANSCRIPT_BACKUP_ENV: envFile,
		RESTIC_PASSWORD_FILE: password,
		CHATD_SOCKET: "/nonexistent/x.sock",
	};
	const init = spawnSync("restic", ["init", "-r", repo, "--password-file", password], { env, encoding: "utf8" });
	if (init.status !== 0) throw new Error(`restic init failed: ${init.stderr}`);
	return { env, repo, alertFile: join(root, "alerts.txt"), envFile, root };
}

const DAY = 86_400;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Sets `path`'s mtime to `days` before `now`, in epoch seconds. */
function ageFile(path: string, now: number, days: number): void {
	utimesSync(path, now - days * DAY, now - days * DAY);
}

function run(fx: Fixture, mode: "under" | "cap" | "fail" | "crash", extra: string[] = [], now = nowSeconds()) {
	return spawnSync("python3", ["-I", "-c", RUNNER, BIN, mode, fx.alertFile, String(now), ...extra], {
		env: fx.env,
		encoding: "utf8",
	});
}

/** The snapshot count in the fixture's repo. */
function snapshots(fx: Fixture): number {
	const out = spawnSync("restic", ["snapshots", "-r", fx.repo, "--password-file", fx.env.RESTIC_PASSWORD_FILE, "--json"], {
		env: fx.env,
		encoding: "utf8",
	});
	if (out.status !== 0) throw new Error(`restic snapshots failed: ${out.stderr}`);
	return (JSON.parse(out.stdout || "null") ?? []).length;
}

describe("transcript-backup", () => {
	it("a file restic cannot read is named, and the snapshot of the rest still counts as a run", () => {
		const fx = fixture();
		const locked = join(fx.env.HOME!, ".claude", "projects", "p", "locked.jsonl");
		writeFileSync(locked, '{"turn":4}\n');
		chmodSync(locked, 0o000);
		try {
			const r = run(fx, "under");
			expect(r.status).toBe(0);
			expect(r.stderr).toContain(`snapshot saved without 1 unreadable file(s): ${locked}`);
			expect(snapshots(fx)).toBe(1);
		} finally {
			chmodSync(locked, 0o600);
		}
	}, 60_000);

	it("keeps every snapshot, so a transcript the box has deleted stays restorable", () => {
		const fx = fixture();
		const brief = join(fx.env.HOME!, ".claude", "projects", "p", "brief.jsonl");
		expect(run(fx, "under").status).toBe(0);
		writeFileSync(brief, '{"turn":3}\n');
		expect(run(fx, "under").status).toBe(0);
		rmSync(brief);
		expect(run(fx, "under").status).toBe(0);
		// Only the middle snapshot holds brief.jsonl: a keep-daily policy keeps the oldest and newest of a day and prunes it.
		const list = spawnSync("restic", ["snapshots", "-r", fx.repo, "--password-file", fx.env.RESTIC_PASSWORD_FILE!, "--json"], { env: fx.env, encoding: "utf8" });
		const ids = (JSON.parse(list.stdout) as { id: string; time: string }[]).sort((x, y) => x.time.localeCompare(y.time)).map((x) => x.id);
		expect(ids).toHaveLength(3);
		const middle = spawnSync("restic", ["ls", "-r", fx.repo, "--password-file", fx.env.RESTIC_PASSWORD_FILE!, ids[1]], { env: fx.env, encoding: "utf8" });
		expect(middle.stdout).toContain("brief.jsonl");
	}, 120_000);

	it("under the cap, backs up into the local repo and makes a snapshot", () => {
		const fx = fixture();
		const r = run(fx, "under");
		expect(r.stderr).toBe("");
		expect(r.status).toBe(0);
		expect(r.stdout).toMatch(/transcript-backup: transcripts: added \d+ bytes; /);
			expect(r.stdout).toMatch(/transcript-backup: repo total \d+ bytes/);
		expect(snapshots(fx)).toBe(1);
		expect(existsSync(fx.alertFile)).toBe(false);
	}, 60_000);

	it("at the cap, makes no snapshot, alerts the owner, and exits non-zero", () => {
		const fx = fixture();
		const r = run(fx, "cap");
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("transcript-backup: refused: the S3 buckets hold");
		expect(snapshots(fx)).toBe(0);
		expect(readFileSync(fx.alertFile, "utf8")).toContain("at or over the 1200000000000 byte cap; nothing was uploaded");
	}, 60_000);

	// Owner 2026-12-15: "failures should dm me too".
	it("a listing failure exits non-zero with no snapshot, and DMs the owner", () => {
		const fx = fixture();
		const r = run(fx, "fail");
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("stub lister: the listing failed");
		expect(snapshots(fx)).toBe(0);
		expect(readFileSync(fx.alertFile, "utf8")).toBe("transcript backup failed: stub lister: the listing failed\n");
	}, 60_000);

	it("a crash DMs the owner and keeps its traceback", () => {
		const fx = fixture();
		const r = run(fx, "crash");
		expect(r.status).not.toBe(0);
		expect(r.stderr).toContain("Traceback");
		expect(readFileSync(fx.alertFile, "utf8")).toBe("transcript backup failed: RuntimeError: stub lister: a bug\n");
	}, 60_000);

	it("a restic failure DMs the owner", () => {
		const fx = fixture();
		writeFileSync(fx.env.RESTIC_PASSWORD_FILE!, "the wrong password\n");
		const r = run(fx, "under");
		expect(r.status).not.toBe(0);
		expect(readFileSync(fx.alertFile, "utf8")).toContain("transcript backup failed: restic backup exited");
	}, 60_000);

	it("the SigV4 signer matches the get-vanilla test vector", () => {
		const r = spawnSync("python3", ["-I", "-c", SIGNER, BIN], { env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }, encoding: "utf8" });
		expect(r.status).toBe(0);
		expect(r.stdout.trim()).toBe(GET_VANILLA_AUTHZ);
	});

	it("a missing S3 env file errors and names it", () => {
		const fx = fixture();
		const missing = join(fx.root, "absent.env");
		const r = spawnSync("python3", ["-I", BIN], { env: { ...fx.env, TRANSCRIPT_BACKUP_ENV: missing }, encoding: "utf8" });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`no S3 env file at ${missing}`);
		expect(snapshots(fx)).toBe(0);
	}, 60_000);

	it("a missing restic password file errors and names it", () => {
		const fx = fixture();
		const missing = join(fx.root, "absent-password");
		const r = spawnSync("python3", ["-I", BIN], { env: { ...fx.env, RESTIC_PASSWORD_FILE: missing }, encoding: "utf8" });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`no restic password file at ${missing}`);
	}, 60_000);

	// The prune deletes a local file only when it is 28 days untouched and the snapshot holds it unchanged.
	const OLD_BODY = '{"turn":5}\n';
	// Real layouts: a Claude transcript is <project>/<session uuid>.jsonl; a pi session is <dir>/<file>.jsonl.
	const IDS: Record<string, string> = { old: "1", edited: "2", locked: "3", racing: "4" };
	let current: Fixture;
	const session = (name: string) => join(current.env.HOME!, ".claude", "projects", "p", `0e5f0c1a-0000-4000-8000-00000000000${IDS[name]}.jsonl`);
	const piDir = (fx: Fixture) => {
		const dir = join(fx.env.HOME!, ".pi", "agent", "sessions", "--home-agent--");
		mkdirSync(dir, { recursive: true });
		return dir;
	};

	it("prune: deletes a 28-day-old file the snapshot holds unchanged, and keeps a fresh one", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const old = session("old");
		const fresh = join(fx.env.HOME!, ".claude", "projects", "p", "s.jsonl");
		writeFileSync(old, OLD_BODY);
		ageFile(old, now, 40);
		const r = run(fx, "under", [], now);
		expect(r.status).toBe(0);
		expect(existsSync(old)).toBe(false);
		expect(existsSync(fresh)).toBe(true);
		expect(r.stdout).toContain(
			`pruned 1 files (${Buffer.byteLength(OLD_BODY)} bytes) untouched 28+ days, kept 0 not matching the snapshot`,
		);
	}, 60_000);

	it("prune: keeps an old file edited after the snapshot, with its old mtime", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const edited = session("edited");
		writeFileSync(edited, OLD_BODY);
		ageFile(edited, now, 40);
		const r = run(fx, "under", [edited, String(now - 40 * DAY), "after-backup"], now);
		expect(r.status).toBe(0);
		expect(readFileSync(edited, "utf8")).toBe('{"turn":9,"edited":true}\n');
		expect(r.stdout).toContain("pruned 0 files (0 bytes) untouched 28+ days, kept 1 not matching the snapshot");
	}, 60_000);

	it("prune: keeps an old file restic could not read", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const locked = session("locked");
		writeFileSync(locked, OLD_BODY);
		chmodSync(locked, 0o000);
		ageFile(locked, now, 40);
		try {
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			expect(r.stderr).toContain(`snapshot saved without 1 unreadable file(s): ${locked}`);
			expect(existsSync(locked)).toBe(true);
			expect(r.stdout).toContain("kept 1 not matching the snapshot");
		} finally {
			chmodSync(locked, 0o600);
		}
	}, 60_000);

	it("prune: deletes old files under both sources", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const claude = session("old");
		const pi = join(piDir(fx), "old.jsonl");
		for (const file of [claude, pi]) {
			writeFileSync(file, OLD_BODY);
			ageFile(file, now, 40);
		}
		const r = run(fx, "under", [], now);
		expect(r.status).toBe(0);
		expect(existsSync(claude)).toBe(false);
		expect(existsSync(pi)).toBe(false);
		expect(r.stdout).toContain(
			`pruned 2 files (${2 * Buffer.byteLength(OLD_BODY)} bytes) untouched 28+ days, kept 0 not matching the snapshot`,
		);
	}, 60_000);

	it("prune: deletes only session files; a project's memory and other files stay however old", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const project = join(fx.env.HOME!, ".claude", "projects", "p");
		const sub = join(project, "0e5f0c1a-0000-4000-8000-000000000005", "subagents", "agent-a.jsonl");
		const memory = join(project, "memory", "feedback.md");
		const stray = join(project, "notes.jsonl");
		const piStray = join(fx.env.HOME!, ".pi", "agent", "sessions", "top.jsonl");
		for (const file of [sub, memory, stray, piStray]) {
			mkdirSync(join(file, ".."), { recursive: true });
			writeFileSync(file, OLD_BODY);
			ageFile(file, now, 40);
		}
		const r = run(fx, "under", [], now);
		expect(r.status).toBe(0);
		expect(existsSync(sub)).toBe(false);
		expect(existsSync(memory)).toBe(true);
		expect(existsSync(stray)).toBe(true);
		expect(existsSync(piStray)).toBe(true);
		expect(r.stdout).toContain(`pruned 1 files (${Buffer.byteLength(OLD_BODY)} bytes)`);
	}, 60_000);

	it("prune: keeps an old file that changes between its stat and the unlink", () => {
		const fx = (current = fixture());
		const now = nowSeconds();
		const racing = session("racing");
		writeFileSync(racing, OLD_BODY);
		ageFile(racing, now, 40);
		const r = run(fx, "under", [racing, String(now - 40 * DAY), "after-walk"], now);
		expect(r.status).toBe(0);
		expect(readFileSync(racing, "utf8")).toBe('{"turn":9,"edited":true}\n');
		expect(r.stdout).toContain("pruned 0 files (0 bytes) untouched 28+ days, kept 1 not matching the snapshot");
	}, 60_000);

	// Owner ruling 2026-12-15 (#77): the heavy usage log is a second dataset in the same repo, under its own tag.
	describe("heavy usage log", () => {
		const heavyDir = (fx: Fixture) => join(fx.env.HOME!, ".cache", "heavy-slots");
		const monthName = (now: number) => `usage-${new Date(now * 1000).toISOString().slice(0, 7)}.jsonl`;
		const LOG_BODY = '{"start":1,"outcome":"ok"}\n';
		/** A file in the heavy dir, its mtime `days` before `now`. */
		function heavyFile(fx: Fixture, rel: string, now: number, days: number, body = LOG_BODY): string {
			const path = join(heavyDir(fx), rel);
			mkdirSync(join(path, ".."), { recursive: true });
			writeFileSync(path, body);
			ageFile(path, now, days);
			return path;
		}
		/** The newest snapshot under `tag`, as restic lists it, or undefined. */
		function latest(fx: Fixture, tag: string): { id: string } | undefined {
			const out = spawnSync("restic", ["snapshots", "-r", fx.repo, "--password-file", fx.env.RESTIC_PASSWORD_FILE!, "--tag", tag, "--json"], {
				env: fx.env,
				encoding: "utf8",
			});
			if (out.status !== 0) throw new Error(`restic snapshots failed: ${out.stderr}`);
			const list = JSON.parse(out.stdout || "null") ?? [];
			return list.at(-1);
		}
		/** The paths of the file nodes in a snapshot. */
		function filesIn(fx: Fixture, id: string): string[] {
			const out = spawnSync("restic", ["ls", "-r", fx.repo, "--password-file", fx.env.RESTIC_PASSWORD_FILE!, "--json", id], { env: fx.env, encoding: "utf8" });
			if (out.status !== 0) throw new Error(`restic ls failed: ${out.stderr}`);
			return out.stdout
				.split("\n")
				.filter(Boolean)
				.map((l) => JSON.parse(l))
				.filter((n) => n.struct_type === "node" && n.type === "file")
				.map((n) => n.path as string);
		}

		it("is backed up under its own tag, with only its usage files, and the transcripts snapshot is unchanged", () => {
			const fx = fixture();
			const now = nowSeconds();
			const old = heavyFile(fx, "usage-2001-01.jsonl", now, 10);
			const month = heavyFile(fx, monthName(now), now, 1);
			const lock = heavyFile(fx, "core-0.lock", now, 1, "");
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			expect(r.stdout).toContain("transcript-backup: heavy-usage: added");
			const heavy = latest(fx, "heavy-usage");
			expect(heavy).toBeDefined();
			expect(filesIn(fx, heavy!.id).sort()).toEqual([old, month].sort());
			expect(filesIn(fx, latest(fx, "transcripts")!.id).some((p) => p.startsWith(heavyDir(fx)))).toBe(false);
			expect(existsSync(lock)).toBe(true);
		}, 60_000);

		it("a month file older than 90 days and held unchanged is pruned", () => {
			const fx = fixture();
			const now = nowSeconds();
			const old = heavyFile(fx, "usage-2001-01.jsonl", now, 100);
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			expect(existsSync(old)).toBe(false);
			expect(r.stdout).toContain("transcript-backup: heavy-usage: added");
			expect(r.stdout).toContain(`pruned 1 files (${Buffer.byteLength(LOG_BODY)} bytes) untouched 90+ days`);
		}, 60_000);

		it("a month file 89 days old stays", () => {
			const fx = fixture();
			const now = nowSeconds();
			const young = heavyFile(fx, "usage-2001-01.jsonl", now, 89);
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			expect(existsSync(young)).toBe(true);
			expect(r.stdout).toContain("pruned 0 files (0 bytes) untouched 90+ days, kept 0 not matching the snapshot");
		}, 60_000);

		it("the current month file is never pruned, whatever its mtime", () => {
			const fx = fixture();
			const now = nowSeconds();
			const current = heavyFile(fx, monthName(now), now, 200);
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			expect(existsSync(current)).toBe(true);
		}, 60_000);

		it("a lock file is never pruned or backed up", () => {
			const fx = fixture();
			const now = nowSeconds();
			heavyFile(fx, "usage-2001-01.jsonl", now, 1);
			const locks = [heavyFile(fx, "core-0.lock", now, 200, ""), heavyFile(fx, "usage.lock", now, 200, ""), heavyFile(fx, "jobs/job-1.lock", now, 200, "")];
			const r = run(fx, "under", [], now);
			expect(r.status).toBe(0);
			for (const lock of locks) expect(existsSync(lock)).toBe(true);
			const paths = filesIn(fx, latest(fx, "heavy-usage")!.id);
			for (const lock of locks) expect(paths).not.toContain(lock);
		}, 60_000);

		it("with no usage file, nothing is backed up under its tag", () => {
			const fx = fixture();
			const r = run(fx, "under");
			expect(r.status).toBe(0);
			expect(r.stdout).toContain("transcript-backup: heavy-usage: no files to back up; nothing saved");
			expect(latest(fx, "heavy-usage")).toBeUndefined();
		}, 60_000);
	});
});

it("the cap alert goes through bin/lib/chat-alert.ts to chatd's alert verb, with no recipient", async () => {
	const dir = mkdtempSync(join(tmpdir(), "backup-alert-"));
	roots.push(dir);
	const socket = join(dir, "chatd.sock");
	const seen: Record<string, unknown>[] = [];
	const server = createServer((conn) => {
		conn.on("data", (chunk) => {
			const req = JSON.parse(chunk.toString().trim());
			seen.push(req);
			conn.write(`${JSON.stringify({ id: req.id, ok: true, result: {} })}\n`);
		});
	});
	await new Promise<void>((r) => server.listen(socket, r));
	try {
		const call = `
import importlib.machinery, importlib.util, os, sys
loader = importlib.machinery.SourceFileLoader("transcript_backup", sys.argv[1])
spec = importlib.util.spec_from_file_location("transcript_backup", sys.argv[1], loader=loader)
tb = importlib.util.module_from_spec(spec)
loader.exec_module(tb)
tb.chatd_alert("over the cap", dict(os.environ))
`;
		const run = Bun.spawn(["python3", "-I", "-c", call, BIN], { env: { ...childEnv(), CHATD_SOCKET: socket }, stderr: "pipe" });
		expect(await run.exited).toBe(0);
		expect(seen).toEqual([{ id: 1, verb: "alert", text: "over the cap" }]);
	} finally {
		server.close();
	}
});
