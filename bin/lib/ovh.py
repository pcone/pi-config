# Signed OVH API client. Reads ~/.ovh.conf on the first call; never prints credentials.
# OVH_API_BASE overrides the endpoint (a test points it at a local stub).
# CLI: python3 -I ovh.py METHOD PATH [JSON-BODY]  -> prints the JSON response (the paths we use return no secrets).
import configparser, hashlib, json, os, sys, urllib.error, urllib.request

PROJECT = "84e97b111cc248c4976ff86d0fb9aab9"
_settings = None


def _load():
    global _settings
    if _settings is None:
        c = configparser.ConfigParser()
        c.read(os.path.expanduser("~/.ovh.conf"))
        ep = c["default"]["endpoint"]
        base = os.environ.get("OVH_API_BASE") or {"ovh-eu": "https://eu.api.ovh.com/1.0", "ovh-ca": "https://ca.api.ovh.com/1.0"}[ep]
        _settings = (base, c[ep])
    return _settings


def call(method, path, body=None):
    base, s = _load()
    data = "" if body is None else json.dumps(body)
    url = base + path
    ts = urllib.request.urlopen(base + "/auth/time").read().decode().strip()
    sig = "$1$" + hashlib.sha1("+".join([s["application_secret"], s["consumer_key"], method, url, data, ts]).encode()).hexdigest()
    req = urllib.request.Request(url, data=data.encode() or None, method=method, headers={
        "X-Ovh-Application": s["application_key"], "X-Ovh-Consumer": s["consumer_key"],
        "X-Ovh-Timestamp": ts, "X-Ovh-Signature": sig, "Content-Type": "application/json"})
    try:
        return json.loads(urllib.request.urlopen(req).read() or b"null")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path}: HTTP {e.code} {json.loads(e.read() or b'{}').get('message', '')}") from None


if __name__ == "__main__":
    m, p = sys.argv[1], sys.argv[2]
    print(json.dumps(call(m, p, json.loads(sys.argv[3]) if len(sys.argv) > 3 else None)))
