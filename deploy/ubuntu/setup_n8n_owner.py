#!/usr/bin/env python3
"""Configure n8n lab owner for Portal single-auth launch (no secrets printed)."""
import json, os, pwd, sys, time, urllib.request, urllib.error
from pathlib import Path

BASE = "http://127.0.0.1:5678"
APP_ENV = Path("/etc/auterra/app.env")
OUT = Path("/etc/auterra/n8n-owner.json")
EMAIL = "automation@auterra.local"


def env_values():
    data = {}
    for line in APP_ENV.read_text(encoding="utf-8").splitlines():
        if "=" in line:
            k, v = line.split("=", 1); data[k] = v
    return data


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json", "Accept": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else None), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, None, dict(e.headers)


def main():
    cfg = env_values(); password = cfg["N8N_OWNER_PASSWORD"]
    # wait for REST
    for _ in range(90):
        try:
            st, data, _ = call("GET", "/rest/settings")
            if st == 200 and data: break
        except Exception: pass
        time.sleep(2)
    else:
        raise RuntimeError("n8n REST settings unavailable")
    settings = data.get("data", {})
    setup_needed = settings.get("userManagement", {}).get("showSetupOnFirstLoad", True)
    if setup_needed:
        st, _, _ = call("POST", "/rest/owner/setup", {"email": EMAIL, "firstName": "AUTERRA", "lastName": "Automation", "password": password})
        if st not in (200, 201): raise RuntimeError(f"n8n owner setup failed HTTP {st}")
    st, login_data, _ = call("POST", "/rest/login", {"emailOrLdapLoginId": EMAIL, "password": password})
    if st != 200: raise RuntimeError(f"n8n owner login failed HTTP {st}; existing owner password differs?")
    OUT.write_text(json.dumps({"email": EMAIL, "password": password, "note": "local n8n owner for Portal single-auth; gitignored"}, ensure_ascii=False, indent=2), encoding="utf-8")
    os.chmod(OUT, 0o600)
    try:
        acct = pwd.getpwnam("auterra"); os.chown(OUT, acct.pw_uid, acct.pw_gid)
    except Exception: pass
    print("n8n owner configured; login verified; credentials stored /etc/auterra/n8n-owner.json (not printed)")
    return 0


if __name__ == "__main__":
    try: raise SystemExit(main())
    except Exception as exc:
        print("N8N_OWNER_SETUP_FAILED:", type(exc).__name__, str(exc)[:300], file=sys.stderr); raise SystemExit(1)
