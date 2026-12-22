"""Create local n8n owner credentials for Portal single-auth launch; never prints secrets."""
from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

import httpx
import psycopg

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:5678"
OUT = ROOT / "data/n8n-owner.json"
EMAIL = "automation@auterra.local"


def login(client: httpx.Client, email: str, password: str):
    return client.post(f"{BASE}/rest/login", json={"emailOrLdapLoginId": email, "password": password})


def main() -> int:
    creds = None
    if OUT.exists():
        creds = json.loads(OUT.read_text(encoding="utf-8"))
    client = httpx.Client(timeout=20)
    settings = client.get(f"{BASE}/rest/settings").json().get("data", {})
    setup_needed = settings.get("userManagement", {}).get("showSetupOnFirstLoad", True)
    if creds:
        r = login(client, creds["email"], creds["password"])
        if r.status_code == 200:
            print("n8n local owner already configured; login verified")
            return 0
    if not setup_needed:
        # Existing local lab owner (may be a user's email): do not delete users/workflows;
        # reset only the password hash in this disposable queue-mode DB to a generated local secret
        # so Portal can perform single-auth launch. Never print the secret.
        cfg = json.loads((ROOT / "data/local-config.json").read_text(encoding="utf-8"))
        with psycopg.connect(host="127.0.0.1", port=55432, user="auterra", password=cfg["password"], dbname="auterra_n8n_queue_test") as conn:
            row = conn.execute('SELECT "email" FROM "user" WHERE "roleSlug" = %s LIMIT 1', ("global:owner",)).fetchone()
            if not row:
                raise RuntimeError("n8n owner user not found")
            owner_email = row[0]
            password = secrets.token_urlsafe(24)
            env = dict(os.environ); env["N8N_NEW_PASSWORD"] = password
            hashed = subprocess.run(["node.exe", "-e", "const b=require('bcryptjs');process.stdout.write(b.hashSync(process.env.N8N_NEW_PASSWORD,10))"], cwd=str(ROOT / ".work/n8n-native"), env=env, capture_output=True, text=True, timeout=30)
            if hashed.returncode != 0 or not hashed.stdout.startswith("$2"):
                raise RuntimeError("could not hash local n8n password")
            conn.execute('UPDATE "user" SET "password" = %s WHERE "email" = %s', (hashed.stdout.strip(), owner_email))
            conn.commit()
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(json.dumps({"email": owner_email, "password": password, "note": "local n8n owner password reset for Portal single-auth launch in disposable queue-mode DB; gitignored"}, ensure_ascii=False, indent=2), encoding="utf-8")
        verify = login(client, owner_email, password)
        if verify.status_code != 200:
            raise RuntimeError(f"n8n owner password reset login verification failed (HTTP {verify.status_code})")
        print("n8n existing local lab owner password reset for Portal single-auth; credentials stored in data/n8n-owner.json (not printed)")
        return 0
    password = secrets.token_urlsafe(24)
    r = client.post(f"{BASE}/rest/owner/setup", json={"email": EMAIL, "firstName": "AUTERRA", "lastName": "Automation", "password": password})
    if r.status_code not in (200, 201):
        raise RuntimeError(f"n8n owner setup failed (HTTP {r.status_code})")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"email": EMAIL, "password": password, "note": "local n8n owner used only by Portal single-auth launch; gitignored"}, ensure_ascii=False, indent=2), encoding="utf-8")
    verify = login(client, EMAIL, password)
    if verify.status_code != 200:
        raise RuntimeError(f"n8n owner login verification failed (HTTP {verify.status_code})")
    print(f"n8n local owner configured and login verified; credentials in data/n8n-owner.json (not printed)")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print("N8N_OWNER_SETUP_FAILED:", type(exc).__name__, str(exc)[:300], file=sys.stderr)
        raise SystemExit(1)
