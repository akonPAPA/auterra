"""Live smoke: corporate Keycloak realm -> Portal PKCE login -> Brain OIDC-authorized pages.

Prerequisites: local Keycloak (corporate realm imported), Brain and Corporate Portal
running locally. Creates a temporary CEO user via Admin API, completes the real
login form flow, checks key pages, then deletes the temporary user. Secrets and
tokens are never printed. Exit code 0 means the full live chain passed.
"""
from __future__ import annotations

import html
import json
import os
import re
import secrets
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx

ROOT = Path(__file__).resolve().parents[1]
cfg = json.loads((ROOT / "data/local-config.json").read_text(encoding="utf-8"))
BASE = "http://127.0.0.1:8080"
REALM = "auterra-corporate"
PORTAL = "http://127.0.0.1:3100"
EXPECT_INFERENCE = os.environ.get("AUTERRA_VERIFY_EXPECT_INFERENCE", "0") == "1"


def must(condition, message):
    if not condition:
        raise AssertionError(message)
    print("PASS:", message)


def main() -> int:
    admin = httpx.Client(timeout=20, follow_redirects=False)
    token_resp = admin.post(f"{BASE}/realms/master/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "admin-cli", "username": cfg["keycloakAdmin"], "password": cfg["keycloakAdminPassword"]})
    must(token_resp.status_code == 200, "master admin token obtained")
    token = token_resp.json()["access_token"]
    auth = {"Authorization": f"Bearer {token}"}
    existing_user = os.environ.get("AUTERRA_VERIFY_EXISTING_USER", "0") == "1"
    if existing_user:
        creds = json.loads((ROOT / "data/local-test-user.json").read_text(encoding="utf-8"))
        username, password = creds["username"], creds["password"]
    else:
        username = f"e2e.corporate.{int(time.time())}"
        password = secrets.token_urlsafe(24)
    user_id = None
    try:
        if existing_user:
            found = admin.get(f"{BASE}/admin/realms/{REALM}/users", headers=auth, params={"username": username, "exact": "true"})
            must(found.status_code == 200 and len(found.json()) == 1, "existing local test user found via admin API")
            user_id = found.json()[0]["id"]
            mapped_list = admin.get(f"{BASE}/admin/realms/{REALM}/users/{user_id}/role-mappings/realm", headers=auth)
            must(mapped_list.status_code == 200 and any(r.get("name") == "CEO" for r in mapped_list.json()), "existing local test user has CEO role")
        else:
            created = admin.post(f"{BASE}/admin/realms/{REALM}/users", headers=auth, json={"username": username, "email": f"{username}@auterra.invalid", "firstName": "E2E", "lastName": "Corporate", "enabled": True, "emailVerified": True})
            must(created.status_code in (201, 409), "temporary corporate user created (or exists)")
            found = admin.get(f"{BASE}/admin/realms/{REALM}/users", headers=auth, params={"username": username, "exact": "true"})
            must(found.status_code == 200 and len(found.json()) == 1, "temporary user found via admin API")
            user_id = found.json()[0]["id"]
            reset = admin.put(f"{BASE}/admin/realms/{REALM}/users/{user_id}/reset-password", headers=auth, json={"type": "password", "value": password, "temporary": False})
            must(reset.status_code == 204, "temporary password set (value not logged)")
            role = admin.get(f"{BASE}/admin/realms/{REALM}/roles/CEO", headers=auth)
            must(role.status_code == 200, "canonical CEO realm role exists")
            role_rep = role.json()
            mapped = admin.post(f"{BASE}/admin/realms/{REALM}/users/{user_id}/role-mappings/realm", headers=auth, json=[{"id": role_rep["id"], "name": role_rep["name"]}])
            must(mapped.status_code == 204, "CEO realm role assigned")

        portal = httpx.Client(timeout=180, follow_redirects=False)
        start = portal.get(f"{PORTAL}/login")
        must(start.status_code == 302 and start.headers["location"].startswith(f"{BASE}/realms/{REALM}/"), "portal /login redirects to corporate Keycloak realm")
        auth_url = start.headers["location"]
        must("code_challenge_method=S256" in auth_url and "auterra-corporate-portal" in auth_url, "authorization request uses PKCE S256 and corporate client")
        login_page = portal.get(auth_url)
        must(login_page.status_code == 200 and "kc-form-login" in login_page.text, "Keycloak corporate login page rendered")
        form_match = re.search(r'<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"', login_page.text)
        if not form_match:
            form_match = re.search(r'<form[^>]*action="([^"]+)"[^>]*id="kc-form-login"', login_page.text)
        must(form_match is not None, "login form action found")
        action = html.unescape(form_match.group(1))
        # Keycloak 26 marks its SSO cookies Secure even for loopback HTTP. A real
        # browser treats 127.0.0.1 as a secure context; httpx does not, so clear
        # only that transport flag for this local HTTP test (never in production).
        for cookie in portal.cookies.jar:
            if cookie.domain == "127.0.0.1":
                cookie.secure = False
        form_end = login_page.text.find("</form>", form_match.start())
        form_html = login_page.text[form_match.start(): form_end if form_end >= 0 else len(login_page.text)]
        form_data = {}
        for input_match in re.finditer(r"<input([^>]+)>", form_html):
            attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', input_match.group(1)))
            if attrs.get("type") == "hidden" and attrs.get("name"):
                form_data[attrs["name"]] = html.unescape(attrs.get("value", ""))
        form_data.update({"username": username, "password": password, "credentialId": ""})
        submitted = portal.post(action, data=form_data)
        if submitted.status_code not in (302, 303):
            safe_text = re.sub(r"<[^>]+>", " ", submitted.text)
            safe_text = re.sub(r"\s+", " ", html.unescape(safe_text))[:240]
            print("LOGIN_POST_SAFE_DIAGNOSTIC:", submitted.status_code, safe_text)
        must(submitted.status_code in (302, 303), f"Keycloak accepted real login form (status {submitted.status_code})")
        callback = submitted.headers.get("location", "")
        must(callback.startswith(f"{PORTAL}/auth/callback") and "code=" in callback and "state=" in callback, "authorization code returned to portal callback")
        completed = portal.get(callback)
        must(completed.status_code in (302, 303) and completed.headers.get("location") == "/", "portal exchanged code and established server-side session")
        must("auterra_portal_session" in portal.cookies, "opaque portal session cookie present")
        me = portal.get(f"{PORTAL}/api/me")
        must(me.status_code == 200 and me.json()["principal"]["id"] == user_id and "CEO" in me.json()["principal"]["roles"], "portal session principal is the Keycloak user with CEO role")
        home = portal.get(f"{PORTAL}/")
        must(home.status_code == 200 and "Обзор" in home.text and "Avery" not in home.text, "portal dashboard renders from Brain using user OIDC access token")
        roles = portal.get(f"{PORTAL}/roles")
        must(roles.status_code == 200 and "TRUSTED_ADMIN" in roles.text and "EMPLOYEE" in roles.text, "Brain /v1/roles accepted the Keycloak JWT and returned canonical roles")
        analytics = portal.get(f"{PORTAL}/analytics")
        must(analytics.status_code == 200 and "BI / KPI" in analytics.text and "NO_DATA" in analytics.text, "BI/KPI page loads via Brain and honestly shows NO_DATA")
        settings = portal.get(f"{PORTAL}/settings")
        must(settings.status_code == 200 and "AI Gateway" in settings.text and "ОТКЛЮЧЁН" in settings.text and "Mac Mini" in settings.text, "AI Gateway settings page clearly shows inference disabled and future Qwen4/Mac Mini contract")
        cameras = portal.get(f"{PORTAL}/cameras")
        must(cameras.status_code == 200 and "synthetic-live-1" in cameras.text and "UNAVAILABLE" in cameras.text and "no VLM calls" in cameras.text, "Vision Events UI shows stored camera event and honest AI UNAVAILABLE status")
        integrations = portal.get(f"{PORTAL}/integrations")
        must(integrations.status_code == 200 and "Интеграции" in integrations.text and "DISABLED" in integrations.text and "NOT_CONFIGURED" in integrations.text, "Integrations UI reports inference disabled and missing external adapters honestly")
        n8n = portal.get(f"{PORTAL}/n8n")
        must(n8n.status_code == 200 and "AUTERRA queue-worker probe" in n8n.text and "success" in n8n.text and "webhook" in n8n.text, "n8n monitor reads real queue-mode workflow and successful webhook executions read-only")
        must("Нативный n8n UI" in n8n.text and "<iframe" in n8n.text and "n8n-auth" in portal.cookies, "Portal embeds native n8n UI with server-side single-auth session handoff")
        native_api = portal.get("http://127.0.0.1:5678/rest/login")
        must(native_api.status_code == 200, "native n8n API accepts Portal-issued n8n-auth cookie without separate login")
        docs = portal.get(f"{PORTAL}/documents")
        must(docs.status_code == 200 and "Документы" in docs.text and "Загрузить документ" in docs.text and "Ошибка Brain" not in docs.text, "documents page loads via Brain with upload UI (no 403)")
        uploaded = portal.post(f"{PORTAL}/documents/upload", files={"file": ("live-e2e.txt", b"Live E2E invoice SKU-LIVE-777", "text/plain")}, data={"classification": "internal", "scope": "personal"})
        must(uploaded.status_code in (302, 303), "portal uploads a document via Brain with employee token")
        docs_after = portal.get(f"{PORTAL}/documents")
        must("live-e2e.txt" in docs_after.text and "Опубликовать" in docs_after.text, "uploaded document is extracted (READY) and listed as DRAFT")
        publish_match = re.search(r'action="/documents/([^"/]+)/publish"', docs_after.text)
        must(publish_match is not None, "publish action rendered for DRAFT document")
        published = portal.post(f"{PORTAL}/documents/{publish_match.group(1)}/publish")
        must(published.status_code in (302, 303), "portal publishes the document with employee token")
        searched = portal.get(f"{PORTAL}/documents?q=SKU-LIVE-777")
        must(searched.status_code == 200 and "live-e2e.txt" in searched.text and "SKU-LIVE-777" in searched.text, "document becomes searchable after publish")
        chat = portal.post(f"{PORTAL}/chats", data={"agent_id": "executive", "title": f"Live inference chat {username}"})
        must(chat.status_code in (302, 303) and chat.headers.get("location", "").startswith("/chats/"), "portal creates a conversation with executive agent")
        conversation_id = chat.headers["location"].rsplit("/", 1)[-1]
        sent_chat = portal.post(f"{PORTAL}/chats/{conversation_id}/messages", data={"content": "Please reply with one short sentence confirming that the local model is available."})
        chat_after = portal.get(f"{PORTAL}/chats/{conversation_id}")
        if EXPECT_INFERENCE:
            must(sent_chat.status_code in (302, 303) and "model_unavailable" not in sent_chat.headers.get("location", ""), "real local inference produced a successful assistant reply through Brain chat")
            must(chat_after.status_code == 200 and "AGENT" in chat_after.text and "USER" in chat_after.text, "durable conversation shows both user and assistant messages")
        else:
            must(sent_chat.status_code in (302, 303) and "model_unavailable" in sent_chat.headers.get("location", ""), "inference-disabled build returns controlled model_unavailable, no fabricated assistant reply")
            must(chat_after.status_code == 200 and "USER ·" in chat_after.text and "AGENT ·" not in chat_after.text and "Please reply" in chat_after.text, "durable conversation keeps the user message and has no AGENT message when inference is disabled")
        title = f"Live E2E task {username}"
        created_task = portal.post(f"{PORTAL}/tasks", data={"title": title, "description": "created through real OIDC session", "priority": "HIGH"})
        must(created_task.status_code in (302, 303), "portal creates a durable Brain task with user token")
        tasks = portal.get(f"{PORTAL}/tasks")
        must(tasks.status_code == 200 and title in tasks.text, "created task is listed (OIDC RBAC write/read worked)")
        logout = portal.get(f"{PORTAL}/logout")
        must(logout.status_code in (302, 303) and portal.get(f"{PORTAL}/api/me").status_code == 401, "logout revokes portal server-side session")
        print("LIVE_CORPORATE_E2E_OK user=", username)
        return 0
    finally:
        if user_id and not existing_user:
            try:
                admin.delete(f"{BASE}/admin/realms/{REALM}/users/{user_id}", headers=auth)
                print("cleanup: temporary Keycloak user deleted")
            except Exception:
                print("cleanup: could not delete temporary user", file=sys.stderr)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print("LIVE_CORPORATE_E2E_FAILED:", type(exc).__name__, str(exc)[:400], file=sys.stderr)
        raise SystemExit(1)
