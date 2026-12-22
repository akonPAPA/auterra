"""Create/reset a local-only CEO test user in the corporate Keycloak realm.

Credentials are stored only in git-ignored data/local-test-user.json; never print
the password. Local dev/preflight only, never for production.
"""
from __future__ import annotations

import json
from pathlib import Path
import secrets
import sys

import httpx

ROOT = Path(__file__).resolve().parents[1]
cfg = json.loads((ROOT / "data/local-config.json").read_text(encoding="utf-8"))
BASE = "http://127.0.0.1:8080"
REALM = "auterra-corporate"
USERNAME = "qa.ceo"


def main() -> int:
    admin = httpx.Client(timeout=20)
    token_resp = admin.post(f"{BASE}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli", "username": cfg["keycloakAdmin"], "password": cfg["keycloakAdminPassword"]})
    token_resp.raise_for_status()
    auth = {"Authorization": f"Bearer {token_resp.json()['access_token']}"}
    password = secrets.token_urlsafe(24)
    found = admin.get(f"{BASE}/admin/realms/{REALM}/users", headers=auth, params={"username": USERNAME, "exact": "true"})
    found.raise_for_status()
    users = found.json()
    if users:
        user_id = users[0]["id"]
        upd = admin.put(f"{BASE}/admin/realms/{REALM}/users/{user_id}", headers=auth, json={"enabled": True, "emailVerified": True, "requiredActions": []})
        if upd.status_code >= 400:
            raise RuntimeError(f"user update failed ({upd.status_code})")
    else:
        created = admin.post(f"{BASE}/admin/realms/{REALM}/users", headers=auth, json={"username": USERNAME, "email": "qa.ceo@auterra.invalid", "firstName": "QA", "lastName": "Local CEO", "enabled": True, "emailVerified": True})
        if created.status_code not in (201, 409):
            raise RuntimeError(f"user create failed ({created.status_code})")
        users = admin.get(f"{BASE}/admin/realms/{REALM}/users", headers=auth, params={"username": USERNAME, "exact": "true"}).json()
        user_id = users[0]["id"]
    reset = admin.put(f"{BASE}/admin/realms/{REALM}/users/{user_id}/reset-password", headers=auth, json={"type": "password", "value": password, "temporary": False})
    if reset.status_code >= 400:
        raise RuntimeError(f"password reset failed ({reset.status_code})")
    role = admin.get(f"{BASE}/admin/realms/{REALM}/roles/CEO", headers=auth)
    role.raise_for_status()
    rep = role.json()
    mapped = admin.post(f"{BASE}/admin/realms/{REALM}/users/{user_id}/role-mappings/realm", headers=auth, json=[{"id": rep["id"], "name": rep["name"]}])
    if mapped.status_code >= 400:
        raise RuntimeError(f"role mapping failed ({mapped.status_code})")
    out = ROOT / "data/local-test-user.json"
    out.write_text(json.dumps({"username": USERNAME, "password": password, "realm": REALM, "role": "CEO", "note": "local preflight only; gitignored; rotate/delete before sharing"}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"local test user ready: username={USERNAME}, role=CEO, credentials file={out.relative_to(ROOT)} (password not printed)")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print("LOCAL_TEST_USER_FAILED:", type(exc).__name__, str(exc)[:300], file=sys.stderr)
        raise SystemExit(1)
