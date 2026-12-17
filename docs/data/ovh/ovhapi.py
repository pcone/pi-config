# Signed OVH API client. Reads ~/.ovh.conf in-process; never prints credentials.
# CLI: python3 -I ovhapi.py METHOD PATH [JSON-BODY]  -> prints the JSON response (no secrets are returned by the paths we use,
# except user creation / s3Credentials, which callers must not run through this CLI).
import configparser, hashlib, json, os, sys, urllib.error, urllib.request

PROJECT = os.environ.get("OVH_PROJECT") or sys.exit("set OVH_PROJECT to the OVH cloud project id")
_c = configparser.ConfigParser()
_c.read(os.path.expanduser("~/.ovh.conf"))
_ep = _c["default"]["endpoint"]
_s = _c[_ep]
BASE = {"ovh-eu": "https://eu.api.ovh.com/1.0", "ovh-ca": "https://ca.api.ovh.com/1.0"}[_ep]


def call(method, path, body=None):
    data = "" if body is None else json.dumps(body)
    url = BASE + path
    ts = urllib.request.urlopen(BASE + "/auth/time").read().decode().strip()
    sig = "$1$" + hashlib.sha1("+".join([_s["application_secret"], _s["consumer_key"], method, url, data, ts]).encode()).hexdigest()
    req = urllib.request.Request(url, data=data.encode() or None, method=method, headers={
        "X-Ovh-Application": _s["application_key"], "X-Ovh-Consumer": _s["consumer_key"],
        "X-Ovh-Timestamp": ts, "X-Ovh-Signature": sig, "Content-Type": "application/json"})
    try:
        return json.loads(urllib.request.urlopen(req).read() or b"null")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path}: HTTP {e.code} {json.loads(e.read() or b'{}').get('message', '')}") from None


if __name__ == "__main__":
    m, p = sys.argv[1], sys.argv[2]
    print(json.dumps(call(m, p, json.loads(sys.argv[3]) if len(sys.argv) > 3 else None)))
