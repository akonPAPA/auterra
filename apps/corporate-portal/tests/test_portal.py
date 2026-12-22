from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
from fastapi.testclient import TestClient

from auterra_portal.app import PortalConfig, create_portal
from auterra_portal.brain import BrainClient
from auterra_portal.oidc import TokenSet, pkce_pair
from auterra_portal.store import PortalStore


class Clock:
    def __init__(self):
        self.now = datetime(2026, 12, 22, 11, 0, tzinfo=timezone.utc)

    def __call__(self):
        return self.now

    def advance(self, **kwargs):
        self.now += timedelta(**kwargs)


class FakeOidc:
    def authorization_url(self, *, state, nonce, code_challenge, redirect_uri):
        assert state and nonce and code_challenge and code_challenge != "plain"
        return f"https://idp.test/auth?state={state}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256&scope=openid%20profile%20email%20roles"

    def exchange_code(self, *, code, code_verifier, redirect_uri):
        if code != "good":
            raise ValueError("bad code")
        assert code_verifier and redirect_uri.endswith("/auth/callback")
        return TokenSet(access_token="brain-access", principal={"id": "u1", "name": "Avery CEO", "email": "avery@example.test", "roles": ["CEO"]})


class FakeBrain:
    def __init__(self):
        self.calls = []
        self.tasks = []
        self.conversations = []
        self.messages = {}
        self.mode = "REVIEW"
        self.mode_version = 0
        self.documents = [{"id": "doc_report", "filename": "report.txt", "mime": "text/plain", "status": "PUBLISHED", "classification": "internal", "extraction_status": "READY", "created_at": "2026-12-22T11:00:00Z", "snippet": "report body"}]

    def request(self, method, path, access_token=None, json=None):
        self.calls.append((method, path, access_token, json))
        if path == "/healthz":
            return 200, {"status": "ok"}
        if access_token != "brain-access":
            return 401, {"error": {"code": "UNAUTHENTICATED", "message": "bad token"}}
        if method == "GET" and path == "/v1/tasks": return 200, {"items": self.tasks}
        if method == "POST" and path == "/v1/tasks":
            task = {"id": f"task_{len(self.tasks)+1}", "title": json["title"], "status": "TODO", "priority": json["priority"], "version": 1}
            self.tasks.append(task); return 201, task
        if method == "GET" and path == "/v1/conversations": return 200, {"items": self.conversations}
        if method == "POST" and path == "/v1/conversations":
            conv = {"id": f"conv_{len(self.conversations)+1}", "title": json["title"], "agent_id": json["agent_id"], "state": "OPEN", "updated_at": "2026-12-22T11:00:00Z"}
            self.conversations.append(conv); self.messages[conv["id"]] = []; return 201, conv
        if path.startswith("/v1/conversations/") and path.endswith("/messages") and method == "GET":
            cid = path.split("/")[3]; return 200, {"items": self.messages.get(cid, [])}
        if path.startswith("/v1/conversations/") and path.endswith("/messages") and method == "POST":
            cid = path.split("/")[3]; msg = {"id": "m1", "sender_type": "USER", "sender_id": "u1", "content": json["content"], "citations": [], "created_at": "2026-12-22T11:00:00Z"}; self.messages[cid].append(msg)
            return 200, {"conversation_id": cid, "user_message": msg, "run": {"state": "FAILED", "error_code": "INFERENCE_UNAVAILABLE"}, "assistant_message": None}
        if method == "GET" and path == "/v1/agents": return 200, {"items": [{"id": "executive", "title": "Executive Advisor", "department": "management", "allowed_tools": ["memory.search"]}]}
        if method == "GET" and path == "/v1/roles": return 200, {"items": [{"id": "CEO", "title": "Chief executive", "description": "Executive"}]}
        if method == "GET" and path == "/v1/analytics/overview": return 200, {"operational": {"tasks_open": 2, "runs_failed": 1}, "business": {"revenue_by_currency_minor": {"status": "NO_DATA", "value": None, "definition": "verified sales"}, "net_by_currency_minor": {"status": "NO_DATA", "value": None, "definition": "revenue minus refunds"}}, "notice": "no business events"}
        if method == "GET" and path == "/v1/inference/status": return 200, {"enabled": False, "mode": "disabled", "capabilities": {"text": False, "vision": False, "embeddings": False}, "notice": "Inference is disabled (INFERENCE_ENABLED=false); manual mode only, no model calls are made"}
        if method == "GET" and path == "/v1/embeddings/status": return 200, {"enabled": False, "provider": "disabled", "dimensions": 0, "pgvector_available": False, "notice": "Embeddings inference and vector retrieval are disabled in this build"}
        if method == "GET" and path == "/v1/integrations/status": return 200, {"items": [{"id": "inference", "status": "DISABLED", "detail": "manual mode; no model calls"}, {"id": "telegram", "status": "NOT_CONFIGURED", "detail": "direct webhook adapter"}, {"id": "1c", "status": "NOT_CONFIGURED", "detail": "no authorized test OData endpoint; real calls not made"}], "vision_gateway": "separate_service_configured_by_portal_env"}
        if method == "GET" and path == "/v1/documents": return 200, {"items": self.documents}
        if method == "GET" and path.startswith("/v1/documents/search?q="):
            q = path.split("q=", 1)[1].lower()
            hits = [{"id": d["id"], "filename": d["filename"], "classification": d["classification"], "score": 1.0, "snippet": f"found {q} in report"} for d in self.documents if d["status"] == "PUBLISHED" and (q in d["filename"].lower() or q in d.get("snippet", "").lower())]
            return 200, {"items": hits}
        if method == "POST" and path == "/v1/documents":
            import base64
            raw = base64.b64decode(json["content_base64"])
            if json["filename"].endswith(".exe") or not raw:
                return 422, {"error": {"code": "VALIDATION_FAILED", "message": "unsupported file"}}
            doc = {"id": f"doc_{len(self.documents)+1}", "filename": json["filename"], "mime": json["mime"], "status": "DRAFT", "classification": json.get("classification", "internal"), "extraction_status": "PENDING", "created_at": "2026-12-22T11:05:00Z", "snippet": raw.decode("utf-8", errors="replace")}
            self.documents.append(doc); return 201, doc
        if method == "PUT" and path.startswith("/v1/documents/") and path.endswith("/content"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3])
            doc["filename"] = json["filename"]; doc["mime"] = json["mime"]; doc["current_version"] = doc.get("current_version", 1) + 1; doc["status"] = "DRAFT"; doc["extraction_status"] = "PENDING"
            return 200, doc
        if method == "POST" and path.startswith("/v1/documents/") and path.endswith("/extract"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3]); doc["extraction_status"] = "READY"; return 200, doc
        if method == "POST" and path.startswith("/v1/documents/") and path.endswith("/publish"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3]); doc["status"] = "PUBLISHED"; return 200, doc
        if method == "POST" and path.startswith("/v1/documents/") and path.endswith("/review"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3]); doc["status"] = "DRAFT" if json["approve"] else "REJECTED"; return 200, doc
        if method == "POST" and path.startswith("/v1/documents/") and path.endswith("/retire"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3]); doc["status"] = "RETIRED"; return 200, doc
        if method == "GET" and path.startswith("/v1/documents/") and path.endswith("/versions"):
            doc = next(d for d in self.documents if d["id"] == path.split("/")[3])
            v = doc.get("current_version", 1)
            return 200, {"items": [{"version": v, "mime": doc["mime"], "size_bytes": 12, "content_hash": "a" * 64, "created_at": "2026-12-22T11:00:00Z"}]}
        if method == "GET" and path == "/v1/automation/settings/default": return 200, {"mode": self.mode, "version": self.mode_version}
        if method == "GET" and path == "/v1/automation/modes": return 200, {"items": [{"id": "REVIEW", "title": "Human review", "consequences": ["No autonomous A2/A3"]}, {"id": "AI_REVIEW", "title": "AI review", "consequences": ["AI may approve routine"]}]}
        if method == "POST" and path == "/v1/automation/settings/default":
            if json.get("target") == "AI_REVIEW" and not json.get("acknowledgements"):
                return 422, {"error": {"code": "VALIDATION_FAILED", "message": "Mode requires explicit acknowledgement", "details": {"missing_warning_ids": ["AI_REVIEW_AUTONOMY"]}}}
            self.mode = json["target"]; self.mode_version += 1; return 200, {"mode": self.mode, "version": self.mode_version}
        if method == "GET" and path == "/v1/runs": return 200, {"items": []}
        return 404, {"error": {"code": "NOT_FOUND", "message": "not found"}}

    def request_bytes(self, method, path, access_token=None):
        if method == "GET" and path.startswith("/v1/documents/") and "/versions/" in path and path.endswith("/content"):
            version = path.split("/versions/")[1].split("/")[0]
            return 200, {"content-type": "text/plain; charset=utf-8"}, f"version {version} content".encode()
        return 404, {}, b""


def build(tmp_path, vision=None, n8n_monitor=None, n8n_launcher=None):
    clock = Clock()
    cfg = PortalConfig(issuer="https://idp.test/realms/auterra-corporate", client_id="auterra-corporate-portal", client_secret="test-only", redirect_uri="http://127.0.0.1:3100/auth/callback", cookie_secure=False)
    store = PortalStore(tmp_path / "portal.sqlite3", clock=clock)
    brain = FakeBrain()
    app = create_portal(cfg, oidc=FakeOidc(), brain=brain, store=store, vision=vision, n8n_monitor=n8n_monitor, n8n_launcher=n8n_launcher)
    return TestClient(app), brain, store, clock, cfg


def login(client, cfg):
    r = client.get("/login", follow_redirects=False)
    assert r.status_code == 302
    location = r.headers["location"]
    query = parse_qs(urlparse(location).query)
    assert query["code_challenge_method"] == ["S256"] and query["scope"] == ["openid profile email roles"]
    state = query["state"][0]
    r2 = client.get(f"/auth/callback?code=good&state={state}", follow_redirects=False)
    assert r2.status_code == 303 and r2.headers["location"] == "/"
    assert cfg.cookie_name in client.cookies
    return query


def test_login_pkce_session_and_logout(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    assert client.get("/", follow_redirects=False).status_code == 303
    assert client.get("/api/me").status_code == 401
    query = login(client, cfg)
    # PKCE challenge must be S256 of verifier stored for that state.
    assert len(query["code_challenge"][0]) > 30
    me = client.get("/api/me")
    assert me.status_code == 200 and me.json()["principal"]["id"] == "u1"
    # Dashboard calls Brain with the user's access token, never a service token.
    home = client.get("/")
    assert home.status_code == 200 and "Avery CEO" in home.text and "Brain отвечает" in home.text
    assert home.headers["x-content-type-options"] == "nosniff"
    assert home.headers["x-frame-options"] == "DENY"
    assert "script-src 'none'" in home.headers["content-security-policy"] and "frame-ancestors 'none'" in home.headers["content-security-policy"]
    assert home.headers["cache-control"] == "no-store" and home.headers["referrer-policy"] == "no-referrer"
    assert any(call[2] == "brain-access" for call in brain.calls)
    out = client.get("/logout", follow_redirects=False)
    assert out.status_code == 303 and out.headers["location"] == "/login"
    assert client.get("/api/me").status_code == 401


def test_bad_or_expired_login_callback(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    r = client.get("/login", follow_redirects=False)
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    assert client.get(f"/auth/callback?code=bad&state={state}").status_code == 401
    # State is single-use even after failure.
    assert client.get(f"/auth/callback?code=good&state={state}").status_code == 400
    r = client.get("/login", follow_redirects=False)
    state2 = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    clock.advance(seconds=601)
    assert client.get(f"/auth/callback?code=good&state={state2}").status_code == 400


def test_portal_tasks_chats_roles_and_automation_ui(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    assert "Executive Advisor" in client.get("/agents").text
    assert "Chief executive" in client.get("/roles").text
    bi = client.get("/analytics")
    assert bi.status_code == 200 and "BI / KPI" in bi.text and "NO_DATA" in bi.text and "tasks_open" in bi.text
    docs = client.get("/documents")
    assert docs.status_code == 200 and "report.txt" in docs.text and "PUBLISHED" in docs.text
    settings = client.get("/settings")
    assert settings.status_code == 200 and "AI Gateway" in settings.text and "ОТКЛЮЧЁН" in settings.text and "Mac Mini" in settings.text and "Embeddings / pgvector" in settings.text and "pgvector available: False" in settings.text
    integrations = client.get("/integrations")
    assert integrations.status_code == 200 and "Интеграции" in integrations.text and "DISABLED" in integrations.text and "NOT_CONFIGURED" in integrations.text and "1c" in integrations.text
    created = client.post("/tasks", data={"title": "Review KPI", "priority": "HIGH", "description": "board"}, follow_redirects=False)
    assert created.status_code == 303 and created.headers["location"] == "/tasks"
    tasks = client.get("/tasks")
    assert "Review KPI" in tasks.text and "HIGH" in tasks.text
    chat = client.post("/chats", data={"agent_id": "executive", "title": "Board chat"}, follow_redirects=False)
    assert chat.status_code == 303 and chat.headers["location"] == "/chats/conv_1"
    detail = client.get("/chats/conv_1")
    assert detail.status_code == 200 and "Сообщений пока нет" in detail.text
    sent = client.post("/chats/conv_1/messages", data={"content": "Status?"}, follow_redirects=False)
    assert sent.status_code == 303 and "notice=model_unavailable" in sent.headers["location"]
    assert client.get("/chats/conv_1").text.count("Status?") >= 1  # durable user message rendered
    auto = client.get("/automation")
    assert "REVIEW" in auto.text and "AI_REVIEW_AUTONOMY" in auto.text
    rejected = client.post("/automation", data={"target": "AI_REVIEW", "expected_version": "0", "reason": "pilot"})
    assert rejected.status_code == 422 and "missing_warning_ids" in rejected.text
    accepted = client.post("/automation", data={"target": "AI_REVIEW", "expected_version": "0", "reason": "pilot", "ack": ["AI_REVIEW_AUTONOMY"]}, follow_redirects=False)
    assert accepted.status_code == 303 and accepted.headers["location"] == "/automation"
    assert brain.mode == "AI_REVIEW"


def test_xss_escaping_and_unauthorized_brain_redirect(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    client.post("/tasks", data={"title": "<script>alert(1)</script>", "priority": "LOW", "description": ""})
    html = client.get("/tasks").text
    assert "<script>alert(1)</script>" not in html and "&lt;script&gt;alert(1)&lt;/script&gt;" in html
    # Revoke server-side session: API 401 -> portal redirects to login (no stale auth).
    raw = client.cookies.get(cfg.cookie_name)
    store.delete_session(raw)
    r = client.get("/", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/login"


def test_portal_document_upload_extract_publish_search_review_and_retire(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    assert "report.txt" in client.get("/documents").text
    upload = client.post("/documents/upload", files={"file": ("invoice.txt", b"Invoice SKU-55 total 100", "text/plain")}, data={"classification": "internal", "scope": "personal"}, follow_redirects=False)
    assert upload.status_code == 303 and upload.headers["location"] == "/documents"
    doc = next(d for d in brain.documents if d["filename"] == "invoice.txt")
    assert doc["status"] == "DRAFT" and doc["extraction_status"] == "READY"
    page = client.get("/documents")
    assert "invoice.txt" in page.text and "Опубликовать" in page.text
    published = client.post(f"/documents/{doc['id']}/publish", follow_redirects=False)
    assert published.status_code == 303 and doc["status"] == "PUBLISHED"
    search = client.get("/documents?q=SKU-55")
    assert search.status_code == 200 and "invoice.txt" in search.text and "found sku-55" in search.text
    retired = client.post(f"/documents/{doc['id']}/retire", follow_redirects=False)
    assert retired.status_code == 303 and doc["status"] == "RETIRED"
    brain.documents.append({"id": "doc_q", "filename": "scan.txt", "mime": "text/plain", "status": "QUARANTINED", "classification": "internal", "extraction_status": "READY", "created_at": "2026-12-22T11:06:00Z"})
    assert "Принять" in client.get("/documents").text
    reviewed = client.post("/documents/doc_q/review", data={"decision": "approve", "reason": "verified"}, follow_redirects=False)
    assert reviewed.status_code == 303 and brain.documents[-1]["status"] == "DRAFT"
    bad = client.post("/documents/upload", files={"file": ("bad.exe", b"MZ", "application/octet-stream")}, data={"classification": "internal", "scope": "personal"})
    assert bad.status_code == 422 and "VALIDATION_FAILED" in bad.text


def test_portal_cameras_page_blocked_and_with_vision_events(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    blocked = client.get("/cameras")
    assert blocked.status_code == 200 and "Vision Gateway не настроен" in blocked.text and "AI" in blocked.text
    client2, brain2, store2, clock2, cfg2 = build(tmp_path / "withvision", vision=type("FakeVision", (), {"list_events": lambda self: (200, {"items": [{"event_id": "evt-live-1", "camera": "gate", "zone": "dock", "label": "truck", "status": "RECORDED", "started_at": "2026-12-22T10:00:00Z", "ai_analysis": {"status": "UNAVAILABLE", "reason": "AI inference disabled (no VLM calls in this build)"}}]})})())
    login(client2, cfg2)
    page = client2.get("/cameras")
    assert page.status_code == 200 and "evt-live-1" in page.text and "gate" in page.text and "UNAVAILABLE" in page.text and "no VLM calls" in page.text


def test_portal_document_new_version_upload_ui(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    page = client.get("/documents")
    assert "Новая версия" in page.text
    r = client.post("/documents/doc_report/new-version", files={"file": ("report-v2.txt", b"version two body", "text/plain")}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/documents"
    doc = next(d for d in brain.documents if d["id"] == "doc_report")
    assert doc["filename"] == "report-v2.txt" and doc["current_version"] == 2 and doc["status"] == "DRAFT" and doc["extraction_status"] == "READY"
    versions = client.get("/documents/doc_report/versions")
    assert versions.status_code == 200 and "Версии документа" in versions.text and "Скачать" in versions.text
    blob = client.get("/documents/doc_report/versions/2/content")
    assert blob.status_code == 200 and blob.content == b"version 2 content" and blob.headers["x-autera-document-version"] == "2"


def test_portal_n8n_monitor_blocked_and_read_only_snapshot(tmp_path):
    client, brain, store, clock, cfg = build(tmp_path)
    login(client, cfg)
    blocked = client.get("/n8n")
    assert blocked.status_code == 200 and "n8n monitor не настроен" in blocked.text
    monitor = type("FakeMonitor", (), {"snapshot": lambda self, limit=25: {"executions": [{"id": 3, "status": "success", "mode": "webhook", "workflow_id": "wf1", "started_at": "2026-12-22T12:40:00Z", "stopped_at": "2026-12-22T12:40:01Z"}], "workflows": [{"id": "wf1", "name": "queue probe", "active": True}]}})()
    client2, brain2, store2, clock2, cfg2 = build(tmp_path / "n8n", n8n_monitor=monitor)
    login(client2, cfg2)
    page = client2.get("/n8n")
    assert page.status_code == 200 and "queue probe" in page.text and "success" in page.text and "webhook" in page.text and "active" in page.text


def test_portal_n8n_native_ui_launcher_sets_single_auth_cookie(tmp_path):
    launcher = type("FakeLauncher", (), {"base_url": "http://127.0.0.1:5678", "login_cookies": lambda self: {"n8n-auth": "signed-n8n-cookie"}})()
    client, brain, store, clock, cfg = build(tmp_path, n8n_launcher=launcher)
    login(client, cfg)
    page = client.get("/n8n")
    assert page.status_code == 200
    assert "Нативный n8n UI" in page.text and "<iframe" in page.text and "http://127.0.0.1:5678/" in page.text
    assert client.cookies.get("n8n-auth") == "signed-n8n-cookie"
    launch = client.get("/n8n/launch", follow_redirects=False)
    assert launch.status_code == 303 and launch.headers["location"] == "http://127.0.0.1:5678/"
    assert client.cookies.get("n8n-auth") == "signed-n8n-cookie"


def test_pkce_pair_and_brain_client_transport():
    v1, c1 = pkce_pair(); v2, c2 = pkce_pair()
    assert v1 != v2 and len(v1) >= 43 and c1 == base64.urlsafe_b64encode(hashlib.sha256(v1.encode()).digest()).rstrip(b"=").decode()
    seen = {}
    def handler(request):
        seen["auth"] = request.headers.get("authorization"); seen["url"] = str(request.url)
        return httpx.Response(200, json={"ok": True})
    bc = BrainClient("http://brain.test", transport=httpx.MockTransport(handler))
    status, data = bc.request("GET", "/v1/tasks", "tok-1")
    assert status == 200 and data == {"ok": True} and seen["auth"] == "Bearer tok-1" and seen["url"] == "http://brain.test/v1/tasks"
    bc.close()
