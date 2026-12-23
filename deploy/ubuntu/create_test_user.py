#!/usr/bin/env python3
"""Create/reset local QA CEO user in Keycloak realm; never prints password."""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE = "http://127.0.0.1:8080"
REALM = "auterra-corporate"
USERNAME = "qa.ceo"
APP_ENV = Path("/etc/auterra/app.env")
OUT = Path("/etc/auterra/local-test-user.json")


def values():
    data = {}
    for line in APP_ENV.read_text(encoding="utf-8").splitlines():
        if "=" in line:
            k, v = line.split("=", 1); data[k] = v
    return data


def req(method, path, token=None, body=None, form=False):
    headers = {"Accept": "application/json"}
    data = None
    if token: headers["Authorization"] = "Bearer " + token
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode(); headers["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode(); headers["Content-Type"] = "application/json"
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            raw = response.read()
            return response.status, dict(response.headers), (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try: payload = json.loads(raw) if raw else None
        except Exception: payload = raw[:200].decode(errors="replace")
        return exc.code, dict(exc.headers), payload


def main():
    cfg = values()
    admin, admin_password, password = cfg["KEYCLOAK_ADMIN"], cfg["KEYCLOAK_ADMIN_PASSWORD"], cfg["QA_CEO_PASSWORD"]
    status, _, token_data = req("POST", "/realms/master/protocol/openid-connect/token", body={"client_id": "admin-cli", "username": admin, "password": admin_password, "grant_type": "password"}, form=True)
    if status != 200 or not token_data or "access_token" not in token_data:
        raise RuntimeError(f"Keycloak admin token failed HTTP {status}")
    token = token_data["access_token"]
    prefix = f"/admin/realms/{REALM}"
    status, headers, users = req("GET", f"{prefix}/users?username={USERNAME}&exact=true", token)
    if status != 200:
        raise RuntimeError(f"Keycloak users lookup failed HTTP {status}")
    if users:
        user_id = users[0]["id"]
        status, _, _ = req("PUT", f"{prefix}/users/{user_id}", token, {"enabled": True, "emailVerified": True, "firstName": "QA", "lastName": "CEO"})
        if status not in (200, 204): raise RuntimeError(f"Keycloak user update failed HTTP {status}")
    else:
        status, headers, _ = req("POST", f"{prefix}/users", token, {"username": USERNAME, "enabled": True, "email": "qa.ceo@auterra.local", "emailVerified": True, "firstName": "QA", "lastName": "CEO"})
        if status not in (200, 201, 204): raise RuntimeError(f"Keycloak user create failed HTTP {status}")
        location = headers.get("Location") or headers.get("location")
        if not location: raise RuntimeError("Keycloak user create returned no Location")
        user_id = location.rstrip("/").split("/")[-1]
    status, _, _ = req("PUT", f"{prefix}/users/{user_id}/reset-password", token, {"type": "password", "value": password, "temporary": False})
    if status not in (200, 204): raise RuntimeError(f"Keycloak password reset failed HTTP {status}")
    status, _, role = req("GET", f"{prefix}/roles/CEO", token)
    if status != 200 or not role: raise RuntimeError("Keycloak CEO realm role missing")
    status, _, _ = req("POST", f"{prefix}/users/{user_id}/role-mappings/realm", token, [{"id": role["id"], "name": "CEO"}])
    if status not in (200, 204): raise RuntimeError(f"Keycloak role assignment failed HTTP {status}")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"username": USERNAME, "password": password, "realm": REALM, "role": "CEO", "note": "local preflight only; gitignored"}, ensure_ascii=False, indent=2), encoding="utf-8")
    os.chmod(OUT, 0o600)
    print("QA CEO user ensured; credentials stored in /etc/auterra/local-test-user.json (not printed)")
    return 0


if __name__ == "__main__":
    try: raise SystemExit(main())
    except Exception as exc:
        print("CREATE_TEST_USER_FAILED:", type(exc).__name__, str(exc)[:300], file=sys.stderr); raise SystemExit(1)
