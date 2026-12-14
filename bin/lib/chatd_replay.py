"""Record and replay chatd's `quote` answers, so a box without chatd can run tfd's chat-citation check.

tfd's `scripts/chat_quote.py` sends one JSON line per request on chatd's unix socket and reads one
line back (`{"id": 1, "verb": "quote", "room", "event_id", "text"}`). It has no bypass and a missing
chatd fails the check, so a burst box answers it from a snapshot taken on a box that has chatd.

    chatd_replay.py record TFD_CHECKOUT OUT_JSON   # on a box with chatd: proxy, run the validator
    chatd_replay.py serve SNAPSHOT_JSON SOCKET     # on the burst box: answer from the snapshot

Only `quote` is ever forwarded or answered. Any other verb gets an error reply, so a recording never
widens what a remote box can ask the live daemon.
"""
import json
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading

VERB = "quote"
MAX_LINE = 1 << 20


def upstream_path():
    """chatd's socket, resolved as tfd's chat_quote does: `$CHATD_SOCKET`, else the runtime dir's."""
    override = os.environ.get("CHATD_SOCKET")
    if override:
        return override
    runtime = os.environ.get("XDG_RUNTIME_DIR")
    if not runtime:
        raise OSError("$CHATD_SOCKET and $XDG_RUNTIME_DIR are both unset, so chatd's socket has no path")
    return os.path.join(runtime, "chatd.sock")


def key(request):
    """A request's identity: everything but its id, as canonical JSON."""
    return json.dumps({k: v for k, v in request.items() if k != "id"}, sort_keys=True)


def error(request_id, message, code="invalid"):
    return {"id": request_id, "ok": False, "error": message, "code": code}


def read_line(sock):
    raw = bytearray()
    while b"\n" not in raw:
        chunk = sock.recv(4096)
        if not chunk:
            break
        raw += chunk
        if len(raw) > MAX_LINE:
            raise ValueError(f"line longer than {MAX_LINE} bytes")
    return bytes(raw).split(b"\n", 1)[0]


def send(sock, reply):
    sock.sendall((json.dumps(reply) + "\n").encode())


def parse_request(line):
    """(request, None) for a JSON object, else (None, error reply)."""
    try:
        request = json.loads(line)
    except ValueError:
        request = None
    if not isinstance(request, dict):
        return None, error(None, "request is not a JSON object")
    return request, None


def listen(handler, path):
    """A unix-socket server on `path`, ready to accept when it returns.

    Bound at a temp name and renamed, so the path never exists before it listens."""
    tmp = f"{path}.{os.getpid()}.tmp"
    server = socketserver.ThreadingUnixStreamServer(tmp, handler)
    os.rename(tmp, path)
    return server


# ── record ──────────────────────────────────────────────────────────────────

def record(tfd_checkout, out_json):
    """Run tfd's validator against a proxy that forwards `quote` to the live chatd, and write the
    recorded request/reply pairs to `out_json`. Exit 0 and 1 are verdicts; any other status raises.

    Raises when the live chatd cannot be reached, answers outside the line protocol, or the
    validator reaches no verdict."""
    upstream = upstream_path()
    pairs = {}
    failures = []
    lock = threading.Lock()

    class Proxy(socketserver.StreamRequestHandler):
        def handle(self):
            try:
                request, bad = parse_request(read_line(self.request))
                if bad is None and request.get("verb") != VERB:
                    bad = error(request.get("id"), f"verb {request.get('verb')!r} is not forwarded")
                if bad is not None:
                    send(self.request, bad)
                    return
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as up:
                    up.settimeout(10)
                    up.connect(upstream)
                    send(up, request)
                    line = read_line(up)
                reply = json.loads(line)
                if not isinstance(reply, dict):
                    raise ValueError("chatd's answer is not a JSON object")
                with lock:
                    pairs[key(request)] = {"request": json.loads(key(request)),
                                           "reply": {k: v for k, v in reply.items() if k != "id"}}
                send(self.request, reply)
            except (OSError, ValueError) as err:
                with lock:
                    failures.append(f"{type(err).__name__}: {err}")
                send(self.request, error(None, "proxy failed", "homeserver"))

    with tempfile.TemporaryDirectory(prefix="chatd-record-") as tmp:
        path = os.path.join(tmp, "chatd.sock")
        server = listen(Proxy, path)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            result = subprocess.run([sys.executable, "-I", "scripts/docs_validate.py"], cwd=tfd_checkout,
                                    env={**os.environ, "CHATD_SOCKET": path}, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.DEVNULL)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
    if result.returncode not in (0, 1):
        raise RuntimeError(f"tfd's docs_validate reached no verdict (exit {result.returncode})")
    if failures:
        raise RuntimeError(f"recording failed: {failures[0]} ({len(failures)} failed requests)")
    with open(out_json, "w") as f:
        json.dump(sorted(pairs.values(), key=lambda p: key(p["request"])), f, indent=1)
        f.write("\n")
    return len(pairs)


def record_at(mirror, sha, scratch, agent_chat, out_json):
    """`record` for tfd at `sha`, checked out from the bare `mirror` into a temp dir under `scratch`.

    `origin/hamster` is the root commit, so tfd's `unchanged_upstream` skips no block and the validator
    asks chatd about every chat citation: a superset of what the box's own base ref leaves to ask. A
    worktree would not do, since tfd's scripts/agent_chat.py resolves a worktree's registry link from
    the main checkout, which for a bare mirror is the mirror's parent. The link is
    `node_modules/agent-chat` (tfd's scripts/setup.sh), which a fresh clone lacks, so it points at the
    sibling `agent_chat` checkout."""
    tree = tempfile.mkdtemp(prefix="tfd-", dir=scratch)
    try:
        subprocess.run(["git", "init", "-q", tree], check=True)
        subprocess.run(["git", "-C", tree, "fetch", "-q", "--no-tags", mirror, "+refs/heads/*:refs/remotes/origin/*"],
                       check=True)
        subprocess.run(["git", "-C", tree, "checkout", "-q", "--detach", sha], check=True)
        root = subprocess.run(["git", "-C", tree, "rev-list", "--max-parents=0", sha], check=True,
                              capture_output=True, text=True).stdout.split()[-1]
        subprocess.run(["git", "-C", tree, "update-ref", "refs/remotes/origin/hamster", root], check=True)
        os.makedirs(os.path.join(tree, "node_modules"))
        os.symlink(agent_chat, os.path.join(tree, "node_modules", "agent-chat"))
        return record(tree, out_json)
    finally:
        shutil.rmtree(tree, ignore_errors=True)


# ── serve ───────────────────────────────────────────────────────────────────

def serve(snapshot_json, socket_path):
    """Answer `quote` requests from the snapshot until killed. Prints `ready` once listening."""
    with open(snapshot_json) as f:
        replies = {key(p["request"]): p["reply"] for p in json.load(f)}

    class Replay(socketserver.StreamRequestHandler):
        def handle(self):
            request, bad = parse_request(read_line(self.request))
            if bad is None and request.get("verb") != VERB:
                bad = error(request.get("id"), f"verb {request.get('verb')!r} is not answered")
            if bad is None and key(request) not in replies:
                bad = error(request.get("id"), f"request missing from the snapshot: {key(request)}",
                            "not-found")
            send(self.request, bad if bad is not None else {**replies[key(request)], "id": request.get("id")})

    server = listen(Replay, socket_path)
    print("ready", flush=True)
    server.serve_forever()


def suite_command():
    """The box-side shell command: serve the snapshot, run ~/run-suite.sh with CHATD_SOCKET at it,
    stop the server, and exit with the suite's status.

    The stale suite.done goes first, so a replay that fails to start leaves no earlier run's verdict."""
    return (
        "rm -f ~/suite.done; sock=$HOME/chatd.sock; rm -f $sock; "
        "python3 -I ~/chatd_replay.py serve ~/chatd-snapshot.json $sock >~/chatd-replay.log 2>&1 & srv=$!; "
        "for i in $(seq 100); do [ -S $sock ] && break; sleep 0.1; done; "
        "[ -S $sock ] || { cat ~/chatd-replay.log >&2; kill $srv; exit 1; }; "
        "CHATD_SOCKET=$sock ~/run-suite.sh; rc=$?; kill $srv; exit $rc"
    )


def main(argv):
    if len(argv) == 4 and argv[1] == "record":
        print(f"recorded {record(argv[2], argv[3])} quote answers")
    elif len(argv) == 4 and argv[1] == "serve":
        serve(argv[2], argv[3])
    else:
        sys.exit("usage: chatd_replay.py record TFD_CHECKOUT OUT_JSON | serve SNAPSHOT_JSON SOCKET")


if __name__ == "__main__":
    main(sys.argv)
