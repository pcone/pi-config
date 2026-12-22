"""Machine-wide heavy-job core tokens (decisions/external-tools/010-heavy-job-slots.md, work-orders/WO-heavy-sharing.md).

slot() holds core tokens, exclusive flock() locks on `core-<i>.lock` files, for its with-block.
bin/setup creates those files (create_core_tokens); a take never creates one.
A job starts with its fair share of the HEAVY_CORES tokens, and widen()/narrow() move that share.
Each job also holds `jobs/job-<pid>.lock` for its life, which is what counts the running jobs.
The kernel drops a lock when its holder dies, so no lock goes stale.
The slice step (slice_argv, enter_slice) runs a command in heavy.slice with
TMPDIR on disk (README.md § heavy.slice).
Stdlib only; imported by bin/heavy, bin/scratch-sweep and the tfd test harness.
"""
import contextlib
import fcntl
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import threading
import time

ENV_HELD = "HEAVY_SLOT_HELD"
ENV_CORES = "HEAVY_CORES"
ENV_CORES_HELD = "HEAVY_CORES_HELD"
JOB_THREAD_ENVS = ("CARGO_BUILD_JOBS", "RUST_TEST_THREADS")
POLL_SECONDS = 0.5
SAMPLE_SECONDS = 1.0
CMD_WIDTH = 60
SLICE = "heavy.slice"
CGROUP_FILE = "/proc/self/cgroup"
NO_SYSTEMD_RUN = "heavy: systemd-run not found; refusing to run outside heavy.slice"
NO_SLICE_UNIT = (
    f"heavy: {SLICE} is not loaded, so a job would run without its caps; install the unit (README § heavy.slice) and run bin/setup"
)
NO_SYSTEMCTL = "heavy: systemctl not found; cannot check that heavy.slice is loaded"
NO_REPO = "(no repo)"


def _slot_dir():
    return os.path.join(os.path.expanduser("~"), ".cache", "heavy-slots")


def _core_count():
    # Owner ruling 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`): unset is an error, not one core.
    raw = os.environ.get(ENV_CORES)
    if raw is None:
        sys.exit(f"heavy: {ENV_CORES} is unset; set it to the number of cores jobs may share, a positive integer")
    try:
        n = int(raw)
    except ValueError:
        n = 0
    if n < 1:
        sys.exit(f"heavy: {ENV_CORES} must be a positive integer, got {raw!r}")
    return n


def _core_path(i):
    return os.path.join(_slot_dir(), f"core-{i}.lock")


def _open_token(i):
    """The fd of core token i's file, for a take to lock. The one place a token file is opened.

    Owner ruling 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #65): a missing file is an error,
    never created here: a take that recreated it would give a second job the same index on a new inode.
    """
    path = _core_path(i)
    try:
        return os.open(path, os.O_RDWR)
    except FileNotFoundError:
        sys.exit(f"heavy: core token file {path} is missing; run bin/setup, which creates the files for {ENV_CORES}={_core_count()}")


def create_core_tokens():
    """Create the token file of each HEAVY_CORES index that lacks one; bin/setup calls this."""
    os.makedirs(_slot_dir(), exist_ok=True)
    for i in range(_core_count()):
        os.close(os.open(_core_path(i), os.O_RDWR | os.O_CREAT, 0o644))


def _jobs_dir():
    return os.path.join(_slot_dir(), "jobs")


def _job_path(pid):
    return os.path.join(_jobs_dir(), f"job-{pid}.lock")


def _tmp_job_path(pid):
    return os.path.join(_jobs_dir(), f".tmp-job-{pid}.lock")


def _pid_dead(pid):
    """True when no process with `pid` exists (ESRCH). PermissionError means it is alive under another uid."""
    try:
        os.kill(pid, 0)
        return False
    except ProcessLookupError:
        return True
    except PermissionError:
        return False


def _waiters_dir():
    return os.path.join(_slot_dir(), "waiters")


def _waiter_path(pid):
    return os.path.join(_waiters_dir(), f"wait-{pid}.lock")


def _waiter_order_path():
    return os.path.join(_slot_dir(), "waiter-order.lock")


@contextlib.contextmanager
def _waiter_order_lock():
    """Serialize waiter registration against widen()/start-share token takes.

    Gives any waiter that has completed registration strict priority over running jobs
    attempting to widen or take extra start tokens. Unlocks explicitly before closing so
    a child forked during the critical section cannot keep the lock held after exit.
    """
    os.makedirs(_slot_dir(), exist_ok=True)
    fd = os.open(_waiter_order_path(), os.O_RDWR | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


LEGACY_USAGE = "usage.jsonl"
RETIRING_PREFIX = "usage.jsonl.retiring-"


def _usage_path():
    """The month file a usage line goes to now, usage-YYYY-MM.jsonl in UTC.

    A closed month is never written again, so the backup can prune it. The pre-monthly
    usage.jsonl is folded into the month of its last line on first use. A writer that still
    has usage.jsonl open across the rename can lose its line: the window is microseconds.
    """
    slot = _slot_dir()
    if os.path.lexists(os.path.join(slot, LEGACY_USAGE)) or _retiring_names(slot):
        with _usage_lock(slot):
            _retire_legacy_usage(slot)
    return os.path.join(slot, f"usage-{time.strftime('%Y-%m', time.gmtime())}.jsonl")


def _retiring_names(slot):
    return sorted(n for n in os.listdir(slot) if n.startswith(RETIRING_PREFIX))


@contextlib.contextmanager
def _usage_lock(slot):
    fd = os.open(os.path.join(slot, "usage.lock"), os.O_RDWR | os.O_CREAT, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _retire_legacy_usage(slot):
    # Under the usage lock. A retiring file a crashed retire left is older than usage.jsonl, so it goes first.
    for name in _retiring_names(slot):
        path = os.path.join(slot, name)
        _fold_usage(slot, path, _last_line_month(path))
    legacy = os.path.join(slot, LEGACY_USAGE)
    if os.path.lexists(legacy):
        month = _last_line_month(legacy)
        retiring = os.path.join(slot, f"{RETIRING_PREFIX}{os.getpid()}")
        os.rename(legacy, retiring)  # writers that start now create a fresh usage.jsonl
        _fold_usage(slot, retiring, month)


def _fold_usage(slot, path, month):
    """Append the retired log's lines the month file lacks, fsync, then unlink the retired file.

    A line the month file already holds, byte for byte, is not appended again: a crash after an
    earlier fsync leaves the retired file beside the lines it already wrote. A month file that ends
    mid-line (a crash mid-write) gets a newline first, so the next line stays whole.
    """
    with open(path, "rb") as f:
        data = f.read()
    target = os.path.join(slot, f"usage-{month}.jsonl")
    held, torn = _month_lines(target)
    fresh = [line for line in data.split(b"\n") if line.strip() and line not in held]
    out = (b"\n" if torn and fresh else b"") + b"".join(line + b"\n" for line in fresh)
    fd = os.open(target, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        view = memoryview(out)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    finally:
        os.close(fd)
    os.unlink(path)


def _month_lines(path):
    """The lines a month file holds, and whether it ends mid-line. A missing file holds none."""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except FileNotFoundError:
        return set(), False
    return set(data.split(b"\n")), bool(data) and not data.endswith(b"\n")


def _last_line_month(path):
    """The UTC YYYY-MM of a retired log's last line's start. A log with no line takes the current month."""
    with open(path, "rb") as f:
        lines = [line for line in f if line.strip()]
    if not lines:
        return time.strftime("%Y-%m", time.gmtime())
    try:
        return time.strftime("%Y-%m", time.gmtime(json.loads(lines[-1])["start"]))
    except (ValueError, KeyError, TypeError, OverflowError, OSError) as e:
        raise OSError(f"cannot fold {path}: its last line has no start time: {e}") from None


def _append_usage(line):
    # No except: an unlogged run must fail, not pass silently.
    usage = os.open(_usage_path(), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        os.write(usage, (json.dumps(line) + "\n").encode())
    finally:
        os.close(usage)


class UsageLogError(RuntimeError):
    """A job's usage line could not be written, and the job's own status did not already say otherwise."""


def _log_usage(usage, exc):
    """Append a job's usage line. On failure, print the error, and raise UsageLogError unless the body already failed.

    Owner ruling 2026-12-15 (Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`): a non-zero status, or a
    body exception, is the status the caller sees; a write error only replaces an ok one.
    """
    try:
        _append_usage(usage)
    except OSError as err:
        print(f"heavy: usage log not written: {err}", file=sys.stderr, flush=True)
        if exc is None or _outcome(exc) == "ok":
            raise UsageLogError(str(err)) from err


CGROUP_ROOT = "/sys/fs/cgroup"


def _job_cgroup(read=None):
    """This job's cgroup directory: the heavy.slice scope it runs in, or None where there is no cgroup file.

    The scope holds the job's every descendant, reaped or not (WO-heavy-usage-log § The job's cgroup).
    """
    text = (read or read_cgroup)()
    if text is None:
        return None
    if not in_slice(text):
        raise RuntimeError(f"heavy: a slot holder must run in {SLICE}; this process's cgroup is {text.strip()!r}")
    for line in text.splitlines():
        if line.startswith("0::"):
            return CGROUP_ROOT + line[3:]
    raise RuntimeError(f"heavy: no cgroup v2 entry in {text.strip()!r}")


def _cpu(cgroup):
    """User and system CPU seconds the cgroup has used, or (None, None) with no cgroup."""
    if cgroup is None:
        return None, None
    with open(os.path.join(cgroup, "cpu.stat")) as f:
        stat = dict(line.split() for line in f)
    return int(stat["user_usec"]) / 1e6, int(stat["system_usec"]) / 1e6


def _mem_peak(cgroup):
    if cgroup is None:
        return None
    with open(os.path.join(cgroup, "memory.peak")) as f:
        return int(f.read())


def _anon(cgroup):
    """The cgroup's process memory, `anon` in memory.stat: page cache is not counted."""
    path = os.path.join(cgroup, "memory.stat")
    with open(path) as f:
        for line in f:
            key, value = line.split()
            if key == "anon":
                return int(value)
    raise RuntimeError(f"heavy: no anon line in {path}")


class _AnonSampler(threading.Thread):
    """Keeps the largest `anon` the cgroup shows, read once at start and then every SAMPLE_SECONDS."""

    def __init__(self, cgroup):
        super().__init__(daemon=True)
        self.cgroup = cgroup
        self.peak = _anon(cgroup)  # raises here, naming the path, before the job starts
        self.error = None
        self.stopped = threading.Event()

    def run(self):
        try:
            while not self.stopped.wait(SAMPLE_SECONDS):
                self.peak = max(self.peak, _anon(self.cgroup))
        except BaseException as err:  # re-raised by finish() in the job's thread
            self.error = err

    def finish(self):
        self.stopped.set()
        self.join()
        if self.error is not None:
            raise self.error
        return self.peak


# --- job kind (WO-heavy-sharing § Mechanism 5) ---------------------------------------------

INTERPRETER = re.compile(r"python[0-9.]*|node")
# Programs whose first non-flag argument is a subcommand that names the work, with the arguments that count.
SUBCOMMANDS = {
    "cargo": lambda arg: True,
    "bun": lambda arg: arg in {"test", "run", "build", "install", "x"},
}
ENV_VALUE_FLAGS = {"-u", "--unset", "-C", "--chdir"}


def _git_common_dir(cwd):
    """The repo's common git directory, read from the files git keeps; None outside a repo.

    Read without running git: the slot path spawns no process (tfd tests/test_heavy_slot_harness.py).
    """
    d = os.path.abspath(cwd)
    while True:
        dotgit = os.path.join(d, ".git")
        if os.path.isdir(dotgit):
            return dotgit
        if os.path.isfile(dotgit):
            with open(dotgit) as f:
                line = f.readline().strip()
            if not line.startswith("gitdir: "):
                raise RuntimeError(f"heavy: {dotgit} is not a gitdir file: {line!r}")
            gitdir = os.path.normpath(os.path.join(d, line[len("gitdir: "):]))
            commondir = os.path.join(gitdir, "commondir")
            if not os.path.exists(commondir):
                return gitdir
            with open(commondir) as f:
                return os.path.normpath(os.path.join(gitdir, f.read().strip()))
        parent = os.path.dirname(d)
        if parent == d:
            return None
        d = parent


def _origin_url(common):
    """`remote.origin.url` from the repo's config file, or None."""
    section = None
    try:
        with open(os.path.join(common, "config")) as f:
            lines = f.readlines()
    except FileNotFoundError:
        return None
    for raw in lines:
        line = raw.strip()
        if line.startswith("["):
            section = line
        elif section == '[remote "origin"]' and re.match(r"url\s*=", line):
            return line.split("=", 1)[1].strip()
    return None


def _repo_name(cwd):
    """The repo's name from its origin URL, shared by every worktree; NO_REPO outside a git repo."""
    common = _git_common_dir(cwd)
    if common is None:
        return NO_REPO
    url = _origin_url(common)
    if url:
        name = re.split(r"[/:]", url.rstrip("/"))[-1]
    else:  # no origin: the main checkout's directory, which every worktree shares
        name = os.path.basename(os.path.dirname(common) if os.path.basename(common) == ".git" else common)
    return name.removesuffix(".git")


def _program_kind(argv):
    args = list(argv)
    if not args:
        raise ValueError("heavy: job_kind of an empty command")
    if os.path.basename(args[0]) == "env":
        i = 1
        while i < len(args) and (args[i].startswith("-") or "=" in args[i]):
            i += 2 if args[i] in ENV_VALUE_FLAGS else 1
        args = args[i:] or ["env"]
    program = os.path.basename(args[0])
    rest = args[1:]
    if INTERPRETER.fullmatch(program):
        for j, arg in enumerate(rest):
            if arg == "-c":
                return f"{program} -c"
            if arg == "-m" and j + 1 < len(rest):
                return rest[j + 1]
            if not arg.startswith("-"):
                return os.path.basename(arg)
        return program
    rule = SUBCOMMANDS.get(program)
    if rule:
        sub = next((a for a in rest if not a.startswith(("-", "+"))), None)
        if sub is not None and rule(sub):
            return f"{program} {sub}"
    return program


def job_kind(argv, cwd):
    """The job's kind: its repo, its program and the program's subcommand, e.g. `tfd: cargo clippy`.

    Paths, test names and flags are dropped, so the same work in two worktrees of one repo is one kind.
    The log and the memory gate both name a job by this function (WO-heavy-sharing § Mechanism 5).
    """
    return f"{_repo_name(cwd)}: {_program_kind(argv)}"


# --- running jobs and their dead holders (WO-heavy-sharing § Mechanism 2, 7) ----------------


def _probe_lock(path):
    """Inspect a holder lock file: `("dead", fd)` when unlocked and still at path, `("held", None)` when locked, or `("gone", None)` when absent."""
    while True:
        try:
            fd = os.open(path, os.O_RDWR)
        except FileNotFoundError:
            return "gone", None
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            return "held", None
        if _is_path(fd, path):
            return "dead", fd
        os.close(fd)


def _is_path(fd, path):
    """True when path still names the file fd holds: a prober unlinks a dead job's file under its lock."""
    try:
        return os.stat(path).st_ino == os.fstat(fd).st_ino
    except FileNotFoundError:
        return False


_RECORD_FIELDS = ("entered", "start", "cwd", "command", "kind", "cgroup")  # what _reap and _holder_line read


def _bad_record(path, problem):
    raise RuntimeError(f"heavy: job record {path} {problem}. Remove the file to let admissions continue.")


def _read_info(path):
    """The job's info dict, or None while a live holder's record is empty.

    `_register()` stages and populates records before publishing, so new writers never expose an
    empty `job-<pid>.lock`; the empty-live-record `None` return stays explicitly for rollout
    compatibility while older writers drain (removal condition & carrier: `WO-heavy-sharing.md`
    § Mechanism 2 / Stage 4, after pi-config #97 lands and pre-#96 processes exit).

    Owner ruling 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`): a record that
    does not parse or lacks a field fails hard, naming the file. A dead holder's empty record does too (_live_jobs).
    """
    with open(path) as f:
        text = f.read()
    if text == "":
        return None
    try:
        info = json.loads(text)
    except ValueError as err:
        _bad_record(path, f"does not parse as JSON ({err})")
    if not isinstance(info, dict):
        _bad_record(path, "is not a JSON object")
    for field in _RECORD_FIELDS:
        if field not in info:
            _bad_record(path, f"has no '{field}' field")
    return info


def _reap(pid, info, own, live_scopes):
    """Kill what a dead job left in its scope, and log one `reaped` line naming the killed pids.

    The scope is left alone when it is this process's own or a live job's: a live holder
    shares it (WO-heavy-sharing § Prohibitions).
    """
    scope = info["cgroup"]
    if scope is None or scope == own or scope in live_scopes:
        return
    try:
        with open(os.path.join(scope, "cgroup.procs")) as f:
            pids = [int(p) for p in f.read().split()]
    except FileNotFoundError:  # systemd removed the empty scope
        return
    if not pids:
        return
    peak = _mem_peak(scope)  # read before the kill: the scope's counters go with it
    with open(os.path.join(scope, "cgroup.kill"), "w") as f:
        f.write("1")
    _append_usage({
        "start": info["entered"],
        "waited_s": info["start"] - info["entered"],
        "pid": pid,
        "cwd": info["cwd"],
        "command": info["command"],
        "kind": info["kind"],
        "scope": scope,
        "mem_peak_bytes": peak,
        "anon_peak_bytes": None,  # the sampler died with the job's wrapper
        "killed_pids": pids,
        "outcome": "reaped",
    })


def _live_jobs(own):
    """The running jobs' info (each with its `pid`), after removing dead jobs' files and reaping their scopes."""
    live, dead = [], []
    for name in sorted(os.listdir(_jobs_dir())):
        tmp_match = re.fullmatch(r"\.tmp-job-(\d+)\.lock", name)
        if tmp_match is not None:
            tmp_pid = int(tmp_match[1])
            # Reclaim a killed writer's staging file only when its PID is dead (ESRCH) and its lock is free,
            # so a live writer between open and flock is never touched.
            if _pid_dead(tmp_pid):
                tmp_path = os.path.join(_jobs_dir(), name)
                tmp_state, tmp_fd = _probe_lock(tmp_path)
                if tmp_state == "dead":
                    try:
                        if _pid_dead(tmp_pid):
                            os.unlink(tmp_path)
                    finally:
                        os.close(tmp_fd)
            continue
        match = re.fullmatch(r"job-(\d+)\.lock", name)
        if match is None:
            continue
        path = os.path.join(_jobs_dir(), name)
        state, fd = _probe_lock(path)
        if state == "dead":
            dead.append((int(match[1]), path, fd))
            continue
        if state == "gone":
            continue
        try:
            info = _read_info(path)
        except FileNotFoundError:  # it ended between the probe and the read
            continue
        live.append({**(info or {}), "pid": int(match[1])})
    live_scopes = {j["cgroup"] for j in live if j.get("cgroup")}
    for pid, path, fd in dead:
        try:
            info = _read_info(path)
            if info is None:
                _bad_record(path, "is empty: its job died before it wrote the record")
            _reap(pid, info, own, live_scopes)
            os.unlink(path)
        finally:
            os.close(fd)
    return live


def _register(info):
    """Take this job's lock and write its info; returns the fd. The lock lives as long as the job.

    Stages the locked, populated record in `.tmp-job-<pid>.lock` before publishing it at
    `job-<pid>.lock` via `os.replace`, so `_live_jobs()` never sees an unlocked or empty job
    record (#96). If a leftover `job-<pid>.lock` exists, waits out any prober holding it before
    replacing it (#67).
    """
    pid = info["pid"]
    path = _job_path(pid)
    tmp = _tmp_job_path(pid)
    data = json.dumps(info).encode()
    try:
        os.unlink(tmp)  # reclaim any leftover from a killed earlier process of this same PID before O_EXCL
    except FileNotFoundError:
        pass
    fd = os.open(tmp, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if os.write(fd, data) != len(data):
            raise RuntimeError(f"heavy: job record {path} was not written whole")
        try:
            old = os.open(path, os.O_RDWR)
        except FileNotFoundError:
            old = None
        try:
            if old is not None:
                fcntl.flock(old, fcntl.LOCK_EX)  # waits out a prober holding a dead job's file of the same pid
            os.replace(tmp, path)
        finally:
            if old is not None:
                os.close(old)
        return fd
    except BaseException:
        try:
            os.unlink(path if _is_path(fd, path) else tmp)
        finally:
            os.close(fd)
        raise


def _holder_line(cores, now, own, waited):
    """One wait line: the longest-running job, or a fallback when none has written its info; the waiter's seconds waited.

    Owner ruling 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`, #75): every line carries the waiter's elapsed seconds.
    """
    holders = [j for j in _live_jobs(own) if "start" in j]
    if not holders:
        return f"heavy: waiting for a core out of {cores}, holders unknown, waited {waited}s"
    info = min(holders, key=lambda j: j["start"])
    cmd = shlex.join(info["command"])
    if len(cmd) > CMD_WIDTH:
        cmd = cmd[: CMD_WIDTH - 1] + "…"
    elapsed = int(now - info["start"])
    cwd = info["cwd"].replace(os.path.expanduser("~"), "~", 1)
    return (
        f"heavy: waiting for a core out of {cores}, longest holder pid {info['pid']} "
        f"({cmd}, {elapsed // 60}m{elapsed % 60:02d}s, {cwd}), waited {waited}s"
    )


# --- core tokens (WO-heavy-sharing § Mechanism 1, 3, 4) -------------------------------------


def _take_token(cores):
    """(index, fd) of a free core token, or None when all are held."""
    for i in range(cores):
        fd = _open_token(i)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            continue
        return i, fd
    return None


def _register_waiter(pid):
    """Hold an exclusive flock on `waiters/wait-<pid>.lock` while waiting for admission.

    The kernel releases the lock when the waiter dies, so dead waiter files are reaped by `_live_waiters()`.
    """
    os.makedirs(_waiters_dir(), exist_ok=True)
    path = _waiter_path(pid)
    while True:
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        fcntl.flock(fd, fcntl.LOCK_EX)
        if _is_path(fd, path):
            return fd
        os.close(fd)


def _unregister_waiter(pid, fd):
    try:
        os.unlink(_waiter_path(pid))
    finally:
        os.close(fd)


def _live_waiters():
    """Count jobs currently waiting in `_acquire()`, removing dead waiter files."""
    wdir = _waiters_dir()
    count = 0
    for name in sorted(os.listdir(wdir)):
        if re.fullmatch(r"wait-(\d+)\.lock", name) is None:
            continue
        path = os.path.join(wdir, name)
        state, fd = _probe_lock(path)
        if state == "dead":
            try:
                os.unlink(path)
            finally:
                os.close(fd)
            continue
        if state == "held":
            count += 1
    return count


def _acquire(cores, own, report_every):
    """The first token, waiting and reporting until one is free.

    The first wait line prints at the first refusal (owner ruling 2026-12-15, #75), then one every report_every seconds.
    While waiting, holds a lock under `waiters/` so running jobs can cooperatively yield down to fair share.
    """
    _live_jobs(own)  # reaps what dead jobs left before this one waits on their cores
    token = _take_token(cores)
    if token is not None:
        return token
    pid = os.getpid()
    with _waiter_order_lock():
        waiter_fd = _register_waiter(pid)
    try:
        waited_from = time.time()
        last_report = None
        while True:
            token = _take_token(cores)
            if token is not None:
                return token
            now = time.time()
            if last_report is None or now - last_report >= report_every:
                print(_holder_line(cores, now, own, int(now - waited_from)), file=sys.stderr, flush=True)
                last_report = now
            time.sleep(POLL_SECONDS)
    finally:
        _unregister_waiter(pid, waiter_fd)


def _share(cores, running):
    return max(1, cores // running)


def _fair_target(cores, running, waiters):
    """Target token count per running job for cooperative sharing.

    With waiters present, uses floor(cores / demanding) so a waiter is never starved even
    when cores % demanding != 0 (e.g. 4 jobs x 2 cores + 1 waiter on 8 cores). With no
    waiters, uses ceil(cores / running) so uneven divides (e.g. 3 jobs on 8 cores -> 3/3/2)
    converge within +/-1 without leaving cores idle or oscillating.
    """
    demanding = max(1, running + waiters)
    if waiters > 0:
        return max(1, cores // demanding)
    return max(1, (cores + demanding - 1) // demanding)


class _Job:
    """The tokens one slot() holds, which widen() and narrow() move."""

    def __init__(self, cores, own):
        self.cores = cores
        self.own = own
        self.tokens = []
        self.lock_fd = None  # the job record's lock, set once slot() registers it
        self.cores_max = 0
        self.lock = threading.Lock()

    def add(self, token):
        self.tokens.append(token)
        self.cores_max = max(self.cores_max, len(self.tokens))

    def release_all(self):
        for _, fd in self.tokens:
            os.close(fd)
        self.tokens = []


_JOB = None


def _drop_job_fds_in_child():
    # A flock lives while any copy of its open file stays open, so a forked child that keeps
    # the job's fds would keep the tokens locked after the job ends.
    job = _JOB
    if job is None:
        return
    for _, fd in job.tokens:
        os.close(fd)
    job.tokens = []
    if job.lock_fd is not None:
        os.close(job.lock_fd)
        job.lock_fd = None


os.register_at_fork(after_in_child=_drop_job_fds_in_child)


def check_held():
    """Refuse a HEAVY_SLOT_HELD value that names no core token of this box; bin/cargo calls it too.

    Owner ruling 2026-12-15 (Matrix `$9SXQonppBWsy7rq3d6muF5L4nAQKx3I-JZSnqF1VWok`): presence still
    marks a nested call, and a value that is not a token index below the core count is an error.
    """
    cores = _core_count()
    raw = os.environ[ENV_HELD]
    if re.fullmatch(r"[0-9]+", raw) is None or int(raw) >= cores:
        sys.exit(f"heavy: {ENV_HELD} must be a token index below {ENV_CORES}={cores}, got {raw!r}")


def _current_job(what):
    if _JOB is None:
        raise RuntimeError(f"heavy: {what}() needs a slot() held by this process")
    return _JOB


def _share_env(job):
    """The share a child spawned now inherits: the tokens the job holds now.

    Owner ruling 2026-12-15 (Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`): widen() and
    narrow() move the share that children see.
    """
    count = str(len(job.tokens))
    return {ENV_CORES_HELD: count, **{name: count for name in JOB_THREAD_ENVS}}


def widen():
    """Take one more free core token when the job holds fewer than its share; whether it did.

    Checks `_live_waiters()` and acquires a token under `_waiter_order_lock()`, giving registered
    waiters strict priority over widening.
    """
    job = _current_job("widen")
    with job.lock:
        running = max(1, len(_live_jobs(job.own)))
        share = _fair_target(job.cores, running, 0)
        if len(job.tokens) >= share:
            return False
        with _waiter_order_lock():
            if _live_waiters() > 0:
                return False
            token = _take_token(job.cores)
            if token is None:
                return False
        job.add(token)
        os.environ.update(_share_env(job))
        return True


def yield_one():
    """Cooperatively return one core token when this job holds more than its fair share; whether it did.

    Never releases the job's last core token. Updates child concurrency env vars when a token is returned.
    """
    job = _current_job("yield_one")
    with job.lock:
        if len(job.tokens) < 2:
            return False
        running = max(1, len(_live_jobs(job.own)))
        waiters = _live_waiters()
        target = _fair_target(job.cores, running, waiters)
        if len(job.tokens) <= target:
            return False
        _, fd = job.tokens.pop()
        os.close(fd)
        os.environ.update(_share_env(job))
        return True


def narrow():
    """Return one core token. The job keeps the token it was admitted with."""
    job = _current_job("narrow")
    with job.lock:
        if len(job.tokens) < 2:
            raise RuntimeError("heavy: narrow() would release the job's last core token")
        _, fd = job.tokens.pop()
        os.close(fd)
        os.environ.update(_share_env(job))


def _set_env(updates):
    """Set environ entries; returns the previous values for _restore_env."""
    previous = {k: os.environ.get(k) for k in updates}
    os.environ.update(updates)
    return previous


def _restore_env(previous):
    for key, value in previous.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value


def _outcome(exc):
    if exc is None:
        return "ok"
    if isinstance(exc, SystemExit):
        code = exc.code
        if code is None or code == 0:
            return "ok"
        return f"exit {code}" if isinstance(code, int) else "exit 1"
    return "raised"


@contextlib.contextmanager
def slot(command, *, report_every=60):
    """Hold a heavy job's core tokens for the with-block; yields the index of the first.

    `command` is the argv list recorded in the job's info file. When
    HEAVY_SLOT_HELD is already set, the caller holds a slot: yield None and
    take none, and a value that names no token raises SystemExit. Child processes
    started inside the block inherit HEAVY_SLOT_HELD, HEAVY_CORES_HELD,
    CARGO_BUILD_JOBS and RUST_TEST_THREADS, the last three set to the tokens held
    now, which widen() and narrow() keep current. On exit a holder appends one usage
    line; a nested call writes none.
    """
    global _JOB
    if ENV_HELD in os.environ:
        check_held()
        yield None
        return
    start = time.time()
    os.makedirs(_jobs_dir(), exist_ok=True)
    os.makedirs(_waiters_dir(), exist_ok=True)
    cores = _core_count()
    cgroup = _job_cgroup()  # refuses before waiting
    cwd = os.getcwd()
    pid = os.getpid()
    kind = job_kind(command, cwd)
    first = _acquire(cores, cgroup, report_every)
    job = _Job(cores, cgroup)
    job.add(first)
    acquired = time.time()
    load1 = os.getloadavg()[0]
    job_lock = None
    sampler = None
    previous_env = {}
    exc = None
    try:
        job_lock = _register({"pid": pid, "kind": kind, "command": list(command), "cwd": cwd, "entered": start, "start": acquired, "cgroup": cgroup})
        job.lock_fd = job_lock
        running = len(_live_jobs(cgroup))  # counts this job: its lock is held
        for _ in range(_share(cores, running) - 1):
            with _waiter_order_lock():
                if _live_waiters() > 0:
                    token = None
                else:
                    token = _take_token(cores)
            if token is None:
                break
            job.add(token)
        cores_start = len(job.tokens)
        user0, sys0 = _cpu(cgroup)
        if cgroup is not None:
            sampler = _AnonSampler(cgroup)
            sampler.start()
        previous_env = _set_env({ENV_HELD: str(first[0]), **_share_env(job)})
        _JOB = job
        try:
            yield first[0]
        except BaseException as err:
            exc = err
            raise
        finally:
            _JOB = None
            _restore_env(previous_env)
            previous_env = {}
            anon_peak = None if sampler is None else sampler.finish()
            user1, sys1 = _cpu(cgroup)
            usage = {
                "start": start,
                "waited_s": acquired - start,
                "held_s": time.time() - acquired,
                "user_s": None if cgroup is None else user1 - user0,
                "sys_s": None if cgroup is None else sys1 - sys0,
                "mem_peak_bytes": _mem_peak(cgroup),
                "anon_peak_bytes": anon_peak,
                "load1": load1,
                "pid": pid,
                "cwd": cwd,
                "command": list(command),
                "kind": kind,
                "cores_start": cores_start,
                "cores_max": job.cores_max,
                "jobs_at_start": running,
                "outcome": _outcome(exc),
            }
            if os.getpid() == pid:  # one line per job: a forked child's exit writes none
                _log_usage(usage, exc)
    finally:
        # A forked child runs this too. The record, lock and tokens are the parent's, so the
        # child leaves them alone and the parent's own exit releases them.
        if os.getpid() == pid:
            _restore_env(previous_env)
            if sampler is not None:
                sampler.stopped.set()
            try:
                if job_lock is not None:
                    os.unlink(_job_path(pid))
            finally:
                # Release even when the unlink fails: a token left open stays locked for the process.
                if job_lock is not None:
                    os.close(job_lock)
                job.release_all()


def scratch_path():
    """The heavy scratch dir, the one default: $HEAVY_SCRATCH, else ~/Developer/scratch/tmp. Not created."""
    return os.environ.get("HEAVY_SCRATCH") or os.path.join(os.path.expanduser("~"), "Developer", "scratch", "tmp")


def scratch_dir():
    path = scratch_path()
    os.makedirs(path, exist_ok=True)
    return path


def read_cgroup(path=CGROUP_FILE):
    """The text of this process's cgroup file, or None where there is none (macOS)."""
    try:
        with open(path) as f:
            return f.read()
    except FileNotFoundError:
        return None


def in_slice(cgroup_text):
    """True when a cgroup path in the text is heavy.slice or a unit below it."""
    for line in cgroup_text.splitlines():
        parts = line.split(":", 2)  # hierarchy-id:controllers:path
        if len(parts) != 3:
            continue
        path = parts[2]
        if path.endswith("/heavy.slice") or "/heavy.slice/" in path:
            return True
    return False


def slice_unit_loaded():
    """True when systemd has heavy.slice loaded.

    Owner ruling 2026-12-15 (Matrix `$sfhKTBV6Avr_7Amz0iNRBXnUrE-xLRoreIK0lfl0E7o`, #78): refuse when it is not loaded.
    With no unit file, systemd-run --slice=<name> creates an uncapped slice (MemoryMax=infinity; checked on heavytest.slice).
    """
    try:
        out = subprocess.run(["systemctl", "--user", "show", SLICE, "-p", "LoadState", "--value"], capture_output=True, text=True)
    except FileNotFoundError:
        raise RuntimeError(NO_SYSTEMCTL)
    if out.returncode != 0:
        raise RuntimeError(f"heavy: systemctl --user show {SLICE} failed: {out.stderr.strip()}")
    return out.stdout.strip() == "loaded"


def slice_argv(cmd, read=read_cgroup, which=shutil.which):
    """The argv that runs cmd in heavy.slice.

    cmd itself when it is already in the slice or there is no cgroup file. Raises
    RuntimeError(NO_SYSTEMD_RUN) when it must be wrapped and systemd-run is not on PATH,
    and RuntimeError(NO_SLICE_UNIT) when heavy.slice is not loaded.
    """
    cgroup = read()
    if cgroup is None or in_slice(cgroup):
        return list(cmd)
    if which("systemd-run") is None:
        raise RuntimeError(NO_SYSTEMD_RUN)
    if not slice_unit_loaded():
        raise RuntimeError(NO_SLICE_UNIT)
    # A named unit: systemd names an unnamed scope after the pid, so a process that is already a
    # scope's main pid (bin/heavy re-execing itself) would collide with its own scope.
    unit = f"heavy-{os.getpid()}-{secrets.token_hex(4)}"
    return ["systemd-run", "--user", "--scope", "--quiet", f"--unit={unit}", f"--slice={SLICE}", "--", *cmd]


def enter_slice(argv, read=read_cgroup, which=shutil.which):
    """Replace this process with argv running in heavy.slice, TMPDIR on disk.

    Returns, changing nothing, where there is no cgroup file. Returns after
    setting TMPDIR when argv already runs in the slice. Raises RuntimeError as slice_argv does.
    """
    if read() is None:
        return
    wrapped = slice_argv(argv, read, which)
    os.environ["TMPDIR"] = scratch_dir()
    if wrapped != list(argv):
        os.execvp(wrapped[0], wrapped)
