# Steps shared by burst-run.py (one shot) and burst-job.py (queue): create a box from the
# tfd-burst image, ship tfd and the sibling repos as git bundles, run the suite, fetch its log,
# delete the box. Each step exists once, here.
import datetime, json, os, re, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
# The pi-config main checkout can sit on another session's branch; wt/pi-config-mainref tracks origin/main.
sys.path.insert(0, os.path.join(HERE, "..", "..", "bin", "lib"))
import chatd_replay
from ovhapi import call, PROJECT as P

REGION = "SYD1"
IMAGE = "tfd-burst-20261214"

DEV = os.path.expanduser("~/Developer")
BURST = os.environ.get("BURST_DIR") or sys.exit("set BURST_DIR to the scratch directory for the tfd.git mirror and run outputs")
USAGE = os.path.join(HERE, "usage.jsonl")
SSH = ["-i", os.path.expanduser("~/.ssh/ovh_burst"), "-o", "StrictHostKeyChecking=accept-new",
       "-o", "UserKnownHostsFile=" + os.path.join(HERE, "known_hosts"), "-o", "ConnectTimeout=10",
       "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]


def logger(outdir):
    """Print a timestamped line and append it to outdir/burst.log."""
    def log(msg):
        line = f"{time.strftime('%H:%M:%S')} {msg}"
        print(line, flush=True)
        with open(os.path.join(outdir, "burst.log"), "a") as f:
            f.write(line + "\n")
    return log


def usage(event, **fields):
    """Append one up/down event to usage.jsonl; burst-spend.py attributes cost by its id."""
    fields["at"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    with open(USAGE, "a") as f:
        f.write(json.dumps({"event": event, **fields}) + "\n")


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()


def ssh(ip, cmd, check=True):
    return subprocess.run(["ssh", *SSH, f"debian@{ip}", cmd], check=check, capture_output=True, text=True)


def ship_bundles(outdir, sha):
    """{repo: (bundle path, sha)}: tfd at sha from the mirror, the sibling repos at this box's HEADs."""
    tfd = os.path.join(BURST, "tfd.git")
    git("-C", tfd, "fetch", "-q", "origin")
    out = {}
    for repo, gitdir, rev in (("tfd", tfd, sha),
                              ("agent-chat", os.path.join(DEV, "agent-chat"), "HEAD"),
                              ("pi-config", os.path.join(DEV, "pi-config"), "HEAD")):
        bundle_sha = git("-C", gitdir, "rev-parse", rev)
        path = os.path.join(outdir, f"{repo}.bundle")
        ref = f"refs/burst/{repo}"
        git("-C", gitdir, "update-ref", ref, bundle_sha)
        try:
            git("-C", gitdir, "bundle", "create", "-q", path, ref)
        finally:
            git("-C", gitdir, "update-ref", "-d", ref)
        out[repo] = (path, bundle_sha)
    return out


def instances():
    return call("GET", f"/cloud/project/{P}/instance")


def burst_boxes_up():
    """Every burst-* box except the hourly run's burst-tfd-*: the ad-hoc boxes, one at a time."""
    return [x for x in instances() if x["name"].startswith("burst-") and not x["name"].startswith("burst-tfd-")]


def create_box(name, flavor, image=IMAGE):
    """POST the instance and return its id. The caller deletes it, also when wait_active raises."""
    fl = [f for f in call("GET", f"/cloud/project/{P}/flavor?region={REGION}") if f["name"] == flavor][0]
    img = [s for s in call("GET", f"/cloud/project/{P}/snapshot?region={REGION}") if s["name"] == image][0]
    kid = [k for k in call("GET", f"/cloud/project/{P}/sshkey")
           if k["name"] == "tfd-box-burst" and REGION in (k.get("regions") or [])][0]["id"]
    return call("POST", f"/cloud/project/{P}/instance", {
        "name": name, "flavorId": fl["id"], "imageId": img["id"],
        "region": REGION, "sshKeyId": kid, "monthlyBilling": False})["id"]


def wait_active(iid):
    """Block until the box is ACTIVE; return its public IPv4."""
    while (inst := call("GET", f"/cloud/project/{P}/instance/{iid}"))["status"] != "ACTIVE":
        if inst["status"] == "ERROR":
            raise RuntimeError(f"{iid} went to ERROR")
        time.sleep(5)
    return [a["ip"] for a in inst["ipAddresses"] if a["version"] == 4 and a["type"] == "public"][0]


def wait_ssh(ip):
    for _ in range(60):
        if ssh(ip, "true", check=False).returncode == 0:
            return
        time.sleep(5)
    raise RuntimeError("ssh never came up")


def ship(ip, bs):
    """Copy the bundles, run-suite.sh and the chatd snapshot to the box, then bring each repo to its bundle's sha."""
    with tempfile.TemporaryDirectory(prefix="chatd-snapshot-") as tmp:
        snapshot = os.path.join(tmp, "chatd-snapshot.json")
        chatd_replay.record_at(os.path.join(BURST, "tfd.git"), bs["tfd"][1], BURST,
                               os.path.join(DEV, "agent-chat"), snapshot)
        subprocess.run(["scp", "-q", *SSH, *[p for p, _ in bs.values()], os.path.join(HERE, "run-suite.sh"),
                        chatd_replay.__file__, snapshot, f"debian@{ip}:"], check=True)
    for path, _ in bs.values():  # local copies of the repos; the box has them now
        os.remove(path)
    # checkout -f: a reused queue box still holds the last job's tree.
    ssh(ip, " && ".join(f"git -C ~/Developer/{r} fetch -q ~/{r}.bundle refs/burst/{r} && "
                        f"git -C ~/Developer/{r} checkout -q -f {sha}" for r, (_, sha) in bs.items()))
    # The ratchet gates measure a landing against merge-base(HEAD, origin/hamster). The box's
    # origin/hamster is the image's, so point it at this sha's merge base with the mirror's hamster,
    # which the bundle holds (an ancestor of the shipped sha).
    base = git("-C", os.path.join(BURST, "tfd.git"), "merge-base", bs["tfd"][1], "refs/heads/hamster")
    ssh(ip, f"git -C ~/Developer/tfd update-ref refs/remotes/origin/hamster {base}")


def run_suite(ip, outdir):
    """Run the suite on the box, fetch suite.log into outdir. Return (rc or None, summary line)."""
    ssh(ip, chatd_replay.suite_command(), check=False)
    done = ssh(ip, "cat ~/suite.done; grep -E '^  folded:' ~/suite.log | tail -1", check=False).stdout
    subprocess.run(["scp", "-q", *SSH, f"debian@{ip}:suite.log", os.path.join(outdir, "suite.log")], check=False)
    m = re.match(r"rc=(\d+)", done)
    return (int(m.group(1)) if m else None), " | ".join(done.split("\n")).strip(" |")


def delete_box(iid):
    call("DELETE", f"/cloud/project/{P}/instance/{iid}")
