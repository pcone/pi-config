"""Machine-wide heavy-job slots (decisions/external-tools/010-heavy-job-slots.md).

slot() holds one of HEAVY_SLOTS exclusive flock() locks for its with-block.
The kernel drops a lock when its holder dies, so no lock goes stale.
The slice step (slice_argv, enter_slice) runs a command in heavy.slice with
TMPDIR on disk (README.md § heavy.slice).
Stdlib only; imported by bin/heavy, bin/scratch-sweep and the tfd test harness.
"""
import contextlib
import fcntl
import json
import os
import secrets
import shlex
import shutil
import sys
import time

ENV_HELD = "HEAVY_SLOT_HELD"
POLL_SECONDS = 0.5
CMD_WIDTH = 60
SLICE = "heavy.slice"
CGROUP_FILE = "/proc/self/cgroup"
NO_SYSTEMD_RUN = "heavy: systemd-run not found; refusing to run outside heavy.slice"


def _slot_dir():
    return os.path.join(os.path.expanduser("~"), ".cache", "heavy-slots")


def _slot_count():
    raw = os.environ.get("HEAVY_SLOTS", "1")
    try:
        n = int(raw)
    except ValueError:
        n = 0
    if n < 1:
        sys.exit(f"heavy: HEAVY_SLOTS must be a positive integer, got {raw!r}")
    return n


def _holder_line(slots, now):
    """One line naming the longest-running holder, or a fallback when none has an info file."""
    holders = []
    for i in range(slots):
        try:
            with open(_info_path(i)) as f:
                info = json.load(f)
        except (OSError, ValueError):
            continue
        holders.append((info["start"], i, info))
    if not holders:
        return f"heavy: waiting for a slot out of {slots}, holders unknown"
    _, i, info = min(holders)
    cmd = shlex.join(info["command"])
    if len(cmd) > CMD_WIDTH:
        cmd = cmd[: CMD_WIDTH - 1] + "…"
    elapsed = int(now - info["start"])
    cwd = info["cwd"].replace(os.path.expanduser("~"), "~", 1)
    return (
        f"heavy: waiting for slot {i}, held by pid {info['pid']} "
        f"({cmd}, {elapsed // 60}m{elapsed % 60:02d}s, {cwd})"
    )


def _lock_path(i):
    return os.path.join(_slot_dir(), f"slot-{i}.lock")


def _info_path(i):
    return os.path.join(_slot_dir(), f"slot-{i}.info")


def _usage_path():
    return os.path.join(_slot_dir(), "usage.jsonl")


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


def _acquire(slots, command, report_every):
    """Return (index, lock fd) for the first free slot, waiting and reporting until one is free."""
    last_report = None
    while True:
        for i in range(slots):
            fd = os.open(_lock_path(i), os.O_RDWR | os.O_CREAT, 0o644)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                os.close(fd)
                continue
            return i, fd
        now = time.time()
        if last_report is None or now - last_report >= report_every:
            print(_holder_line(slots, now), file=sys.stderr, flush=True)
            last_report = now
        time.sleep(POLL_SECONDS)


@contextlib.contextmanager
def slot(command, *, report_every=60):
    """Hold a heavy-job slot for the with-block; yields its index.

    `command` is the argv list recorded in the holder's info file. When
    HEAVY_SLOT_HELD is already set, the caller holds a slot: yield None and
    take none. Child processes started inside the block inherit HEAVY_SLOT_HELD.
    On exit a slot holder appends one usage line; a nested call writes none.
    """
    if ENV_HELD in os.environ:
        yield None
        return
    start = time.time()
    os.makedirs(_slot_dir(), exist_ok=True)
    slots = _slot_count()
    cgroup = _job_cgroup()  # refuses before waiting
    i, fd = _acquire(slots, command, report_every)
    acquired = time.time()
    load1 = os.getloadavg()[0]
    user0, sys0 = _cpu(cgroup)
    pid = os.getpid()
    cwd = os.getcwd()
    info = _info_path(i)
    outcome = "raised"
    try:
        with open(info, "w") as f:
            json.dump({"pid": pid, "command": list(command), "start": acquired, "cwd": cwd}, f)
        os.environ[ENV_HELD] = str(i)
        try:
            yield i
            outcome = "ok"
        finally:
            del os.environ[ENV_HELD]
            os.unlink(info)
            user1, sys1 = _cpu(cgroup)
            line = {
                "start": start,
                "waited_s": acquired - start,
                "held_s": time.time() - acquired,
                "user_s": None if cgroup is None else user1 - user0,
                "sys_s": None if cgroup is None else sys1 - sys0,
                "mem_peak_bytes": _mem_peak(cgroup),
                "slots": slots,
                "slot": i,
                "load1": load1,
                "pid": pid,
                "cwd": cwd,
                "command": list(command),
                "outcome": outcome,
            }
            # No except: an unlogged run must fail, not pass silently.
            usage = os.open(_usage_path(), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
            try:
                os.write(usage, (json.dumps(line) + "\n").encode())
            finally:
                os.close(usage)
    finally:
        os.close(fd)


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


def slice_argv(cmd, read=read_cgroup, which=shutil.which):
    """The argv that runs cmd in heavy.slice.

    cmd itself when it is already in the slice or there is no cgroup file. Raises
    RuntimeError(NO_SYSTEMD_RUN) when it must be wrapped and systemd-run is not on PATH.
    """
    cgroup = read()
    if cgroup is None or in_slice(cgroup):
        return list(cmd)
    if which("systemd-run") is None:
        raise RuntimeError(NO_SYSTEMD_RUN)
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
    os.environ["TMPDIR"] = scratch_dir()
    wrapped = slice_argv(argv, read, which)
    if wrapped != list(argv):
        os.execvp(wrapped[0], wrapped)
