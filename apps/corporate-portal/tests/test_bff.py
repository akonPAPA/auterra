from __future__ import annotations

from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

from auterra_portal.app import PortalConfig, create_portal, safe_next
from auterra_portal.bff import route_allowed
from auterra_portal.store import PortalStore
from test_portal import Clock, FakeBrain, FakeOidc, login


class QueryBrain(FakeBrain):
    def __init__(self):
        super().__init__()
        self.raw_paths = []

    def request(self, method, path, access_token=None, json=None):
        self.raw_paths.append(path)
        return super().request(method, path.split("?")[0], access_token, json)


def build_spa(tmp_path, dist=True):
    web = tmp_path / "dist"
    if dist:
        (web / "assets").mkdir(parents=True)
        (web / "index.html").write_text("<!doctype html><div id=root></div>", encoding="utf-8")
        (web / "assets" / "app-abc.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("top secret", encoding="utf-8")
    cfg = PortalConfig(issuer="https://idp.test/realms/x", client_id="c", client_secret="s", redirect_uri="http://127.0.0.1:3100/auth/callback",
                       cookie_secure=False, csrf_secret="test-csrf-secret", web_dist=str(web))
    brain = QueryBrain()
    app = create_portal(cfg, oidc=FakeOidc(), brain=brain, store=PortalStore(tmp_path / "portal.sqlite3", clock=Clock()))
    return TestClient(app), brain, cfg


def test_session_and_proxy_resolve_authority_server_side(tmp_path):
    client, brain, cfg = build_spa(tmp_path)
    assert client.get("/api/session").status_code == 401
    assert client.get("/api/v1/tasks").status_code == 401
    login(client, cfg)
    session = client.get("/api/session").json()
    assert session["principal"]["id"] == "u1" and "access_token" not in str(session) and len(session["csrf_token"]) == 64
    r = client.get("/api/v1/tasks?limit=5&status=TODO", headers={"X-Tenant-Id": "t2", "Authorization": "Bearer forged"})
    assert r.status_code == 200
    method, _, token, body = brain.calls[-1]
    path = brain.raw_paths[-1]
    # Query is forwarded, but tenant/identity come only from the session token.
    assert (method, token) == ("GET", "brain-access") and path.startswith("/v1/tasks?") and "limit=5" in path and "status=TODO" in path


def test_mutations_require_session_bound_csrf_and_same_origin(tmp_path):
    client, brain, cfg = build_spa(tmp_path)
    login(client, cfg)
    token = client.get("/api/session").json()["csrf_token"]
    before = len(brain.tasks)
    assert client.post("/api/v1/tasks", json={"title": "x", "priority": "LOW"}).status_code == 403
    assert client.post("/api/v1/tasks", json={"title": "x", "priority": "LOW"}, headers={"X-CSRF-Token": "0" * 64}).status_code == 403
    cross = client.post("/api/v1/tasks", json={"title": "x", "priority": "LOW"}, headers={"X-CSRF-Token": token, "Sec-Fetch-Site": "cross-site"})
    assert cross.status_code == 403 and len(brain.tasks) == before
    ok = client.post("/api/v1/tasks", json={"title": "Plan Q1", "priority": "HIGH"}, headers={"X-CSRF-Token": token, "Sec-Fetch-Site": "same-origin"})
    assert ok.status_code == 201 and brain.tasks[-1]["title"] == "Plan Q1"
    assert client.post("/api/v1/tasks", content=b"[1,2]", headers={"X-CSRF-Token": token, "Content-Type": "application/json"}).status_code == 422
    # A second session gets a different token; tokens are not transferable.
    other, _, cfg2 = build_spa(tmp_path / "b")
    login(other, cfg2)
    assert other.get("/api/session").json()["csrf_token"] != token


def test_allowlist_blocks_service_routes_without_calling_brain(tmp_path):
    client, brain, cfg = build_spa(tmp_path)
    login(client, cfg)
    token = client.get("/api/session").json()["csrf_token"]
    calls = len(brain.calls)
    assert client.post("/api/v1/integrations/n8n/webhook", json={}, headers={"X-CSRF-Token": token}).status_code == 404
    assert client.post("/api/v1/integrations/telegram/webhook", json={}, headers={"X-CSRF-Token": token}).status_code == 404
    assert client.get("/api/v1/../healthz").status_code in (404, 401)
    assert len(brain.calls) == calls
    assert route_allowed("GET", "tasks/task_1/events") and not route_allowed("DELETE", "tasks") and not route_allowed("GET", "tasks/a/b/c")
    assert route_allowed("GET", "memory/people") and route_allowed("GET", "memory/people/u-1")
    assert route_allowed("POST", "memory/people/u-1") and not route_allowed("GET", "memory/people/a/b")


def test_spa_shell_assets_csp_and_login_next(tmp_path):
    client, brain, cfg = build_spa(tmp_path)
    r = client.get("/app/tasks", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/login?next=%2Fapp%2Ftasks"
    redirect = client.get("/login?next=/app/tasks", follow_redirects=False)
    assert redirect.status_code == 200 and 'action="/login"' in redirect.text
    cb = client.post("/login", data={"username": "qa.ceo", "password": "secret", "next": "/app/tasks"}, follow_redirects=False)
    assert cb.headers["location"] == "/app/tasks"
    page = client.get("/app/tasks")
    assert page.status_code == 200 and "id=root" in page.text
    csp = page.headers["content-security-policy"]
    assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp and page.headers["x-frame-options"] == "DENY"
    asset = client.get("/app/assets/app-abc.js")
    assert asset.status_code == 200 and "immutable" in asset.headers["cache-control"]
    assert client.get("/app/assets/missing.js").status_code == 404
    assert "top secret" not in client.get("/app/..%2Fsecret.txt").text
    assert client.get("/", follow_redirects=False).headers["location"] == "/app/"
    assert "script-src 'none'" in client.get("/documents").headers["content-security-policy"]
    assert safe_next("//evil.example") == "/" and safe_next("https://evil.example") == "/" and safe_next("/app/x") == "/app/x"


def test_spa_not_built_returns_explicit_503(tmp_path):
    client, brain, cfg = build_spa(tmp_path, dist=False)
    login(client, cfg)
    r = client.get("/app/")
    assert r.status_code == 503 and "npm run build" in r.text
