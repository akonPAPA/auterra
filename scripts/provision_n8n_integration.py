#!/usr/bin/env python3
"""Provision n8n Public API key and shared Brain<->n8n automation secrets.

Idempotent: reuses a working key and existing HMAC/run-token values. Never prints secrets.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import sys

import httpx

SCOPES = ["workflow:read", "workflow:list", "workflow:activate", "workflow:deactivate", "workflow:execute", "execution:list", "execution:read"]


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1); values[k.strip()] = v.strip()
    return values


def write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write(text)


def key_works(client: httpx.Client, base: str, key: str) -> bool:
    try:
        r = client.get(base + "/api/v1/workflows", params={"limit": 1}, headers={"X-N8N-API-KEY": key, "Accept": "application/json"})
        return r.status_code == 200
    except Exception:
        return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:5678")
    parser.add_argument("--owner-file", default="data/n8n-owner.json")
    parser.add_argument("--key-file", default="data/n8n-api-key.json")
    parser.add_argument("--env-file", default="data/n8n-integration.env")
    parser.add_argument("--brain-facade-url", default="http://127.0.0.1:8090/v1/integrations/n8n/webhook")
    parser.add_argument("--tenant", default="default")
    parser.add_argument("--label", default="auterra-brain")
    args = parser.parse_args()
    base = args.base_url.rstrip("/")
    owner = json.loads(Path(args.owner_file).read_text(encoding="utf-8"))
    key_file = Path(args.key_file)
    with httpx.Client(timeout=20) as client:
        key = ""
        if key_file.is_file():
            try:
                key = json.loads(key_file.read_text(encoding="utf-8")).get("apiKey", "")
            except Exception:
                key = ""
        if not key or not key_works(client, base, key):
            login = client.post(base + "/rest/login", json={"emailOrLdapLoginId": owner["email"], "password": owner["password"]})
            if login.status_code != 200:
                raise RuntimeError(f"n8n owner login failed HTTP {login.status_code}")
            # n8n marks its session cookie Secure even when served over loopback HTTP;
            # send the cookie explicitly for this server-side provisioning call.
            cookie_header = "; ".join(f"{c.name}={c.value}" for c in login.cookies.jar)
            cookie_headers = {"Cookie": cookie_header}
            listing = client.get(base + "/rest/api-keys", headers=cookie_headers)
            items = listing.json().get("data", {}).get("items", []) if listing.status_code == 200 else []
            existing = next((item for item in items if item.get("label") == args.label), None)
            if existing:
                # n8n only returns rawApiKey on create/rotate; rotate the existing integration key.
                created = client.post(base + f"/rest/api-keys/{existing['id']}/rotate", headers=cookie_headers)
            else:
                created = client.post(base + "/rest/api-keys", json={"label": args.label, "scopes": SCOPES, "expiresAt": None}, headers=cookie_headers)
                if created.status_code not in (200, 201):
                    # Some n8n builds persist a key but return 500 while serializing the response.
                    listing = client.get(base + "/rest/api-keys", headers=cookie_headers)
                    items = listing.json().get("data", {}).get("items", []) if listing.status_code == 200 else []
                    existing = next((item for item in items if item.get("label") == args.label), None)
                    if existing:
                        created = client.post(base + f"/rest/api-keys/{existing['id']}/rotate", headers=cookie_headers)
            if created.status_code not in (200, 201):
                raise RuntimeError(f"n8n API key creation failed HTTP {created.status_code}")
            body = created.json(); body = body.get("data", body) if isinstance(body, dict) else {}
            key = body.get("rawApiKey") or body.get("apiKey") or ""
            if not key:
                raise RuntimeError("n8n API key response contained no raw key")
            write_private(key_file, json.dumps({"apiKey": key, "label": args.label, "scopes": SCOPES}, ensure_ascii=False, indent=2) + "\n")
        if not key_works(client, base, key):
            raise RuntimeError("generated n8n API key was rejected by /api/v1/workflows")
    env_path = Path(args.env_file)
    values = read_env(env_path)
    values["AUTERRA_N8N_URL"] = base
    values["AUTERRA_N8N_API_KEY"] = key
    values.setdefault("AUTERRA_N8N_WEBHOOK_SECRET", secrets.token_urlsafe(48))
    values.setdefault("AUTERRA_N8N_RUN_TOKEN", secrets.token_urlsafe(32))
    values.setdefault("AUTERRA_BRAIN_FACADE_URL", args.brain_facade_url)
    values.setdefault("AUTERRA_TENANT_ID", args.tenant)
    write_private(env_path, "\n".join(f"{k}={v}" for k, v in values.items()) + "\n")
    print("n8n integration provisioned: public API key works; HMAC/run-token secrets stored (not printed)")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print("N8N_PROVISION_FAILED:", type(exc).__name__, str(exc)[:300], file=sys.stderr)
        raise SystemExit(1)
