# One burst run: boot the tfd-burst image in SYD1, bring tfd/agent-chat/pi-config to the wanted
# commits, run the suite, fetch the log, delete. Usage: python3 -I burst-run.py <tfd-sha> [flavor] [image]
# The instance is deleted in `finally`, whatever happens. The steps live in burst_lib.py.
import os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import burst_lib as L

BY = os.environ.get("BURST_BY") or sys.exit("set BURST_BY=<your session name>: usage.jsonl records who ran each box")
SHA = sys.argv[1]
FLAVOR = sys.argv[2] if len(sys.argv) > 2 else "c3-64-flex"
IMAGE = sys.argv[3] if len(sys.argv) > 3 else L.IMAGE
OUT = os.path.join(L.BURST, f"run-{SHA[:9]}-{FLAVOR}-{time.strftime('%H%M%S')}")
os.makedirs(OUT, exist_ok=True)
log = L.logger(OUT)
marks = {"start": time.time()}
iid = None
try:
    bs = L.ship_bundles(OUT, SHA)
    iid = L.create_box(f"burst-tfd-{SHA[:9]}-{FLAVOR}", FLAVOR, IMAGE)
    L.usage("up", by=BY, name=f"burst-tfd-{SHA[:9]}-{FLAVOR}", flavor=FLAVOR, image=IMAGE, id=iid)
    log(f"created {iid} {FLAVOR} from {IMAGE}")
    ip = L.wait_active(iid)
    marks["active"] = time.time()
    L.wait_ssh(ip)
    marks["ssh"] = time.time()
    L.ship(ip, bs)
    marks["shipped"] = time.time()
    log(f"active +{marks['active']-marks['start']:.0f}s, ssh +{marks['ssh']-marks['active']:.0f}s, "
        f"shipped +{marks['shipped']-marks['ssh']:.0f}s; running suite")
    rc, summary = L.run_suite(ip, OUT)
    marks["done"] = time.time()
    log(f"suite +{marks['done']-marks['shipped']:.0f}s: {summary}")
finally:
    if iid:
        L.delete_box(iid)
        L.usage("down", by=BY, id=iid)
        log(f"deleted {iid}; billed ~{time.time()-marks.get('active', time.time()):.0f}s from ACTIVE, "
            f"wall {time.time()-marks['start']:.0f}s")
