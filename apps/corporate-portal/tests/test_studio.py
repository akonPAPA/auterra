from __future__ import annotations

import re

import httpx
from fastapi.testclient import TestClient

from auterra_portal.app import PortalConfig, create_portal
from auterra_portal.oidc import TokenSet
from auterra_portal.store import PortalStore
from auterra_portal.studio import StudioSessions, rebrand_html
from test_portal import Clock, FakeBrain, FakeOidc, login


N8N_INDEX = b"""<!DOCTYPE html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width,initial-scale=1.0" />
		<link rel="icon" href="/studio/favicon.ico" />
		<link rel="apple-touch-icon" href="/studio/static/n8n-logo.png" />
		<meta name="description" content="n8n is a workflow automation tool" />
		<meta property="og:title" content="n8n.io" />
		<meta name="n8n:config:rest-endpoint" content="cmVzdA==" />
		<script src="/studio/rest/config.js"></script>
		<title>n8n.io - Workflow Automation</title>
		<script type="module" crossorigin src="/studio/assets/index-abc.js"></script>
	</head>
	<body><noscript>We're sorry but the n8n Editor-UI doesn't work properly without JavaScript enabled.</noscript><div id="app"></div></body>
</html>"""


class SalesOidc(FakeOidc):
    def exchange_code(self, *, code, code_verifier, redirect_uri):
        return TokenSet(access_token="brain-access", principal={"id": "u9", "name": "Sales", "email": "s@example.test", "roles": ["SALES"]})

    def password_login(self, *, username, password):
        return TokenSet(access_token="brain-access", principal={"id": "u9", "name": "Sales", "email": "s@example.test", "roles": ["SALES"]})


class FakeLauncher:
    base_url = "http://n8n.internal:5678/studio"

    def __init__(self):
        self.logins = 0

    def login_cookies(self):
        self.logins += 1
        return {"n8n-auth": f"jwt-{self.logins}"}


class StreamingTransport(httpx.AsyncBaseTransport):
    """Unlike httpx.MockTransport, leaves the response stream unread, as a real socket would."""

    def __init__(self, handler):
        self.handler = handler

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        await request.aread()
        canned = await self.handler(request)
        return httpx.Response(canned.status_code, headers=canned.headers, stream=Chunks(canned.content))


class Chunks(httpx.AsyncByteStream):
    def __init__(self, body: bytes):
        self.body = body

    async def __aiter__(self):
        yield self.body


class Upstream:
    """In-process n8n stand-in: validates the server-held cookie and serves HTML, JSON and SSE."""

    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.valid = {"n8n-auth=jwt-1", "n8n-auth=jwt-2"}
        self.expire_first = False

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        cookie = request.headers.get("cookie", "")
        if self.expire_first and cookie == "n8n-auth=jwt-1":
            return httpx.Response(401, json={"code": 401, "message": "Unauthorized"})
        if cookie not in self.valid:
            return httpx.Response(401, json={"code": 401, "message": "Unauthorized"})
        path = request.url.path
        if path == "/":
            return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8", "set-cookie": "n8n-browser=1; Path=/"}, content=N8N_INDEX)
        if path == "/rest/push":
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=b"data: {\"type\":\"heartbeat\"}\n\n")
        if path == "/rest/workflows" and request.method == "POST":
            return httpx.Response(200, json={"data": {"id": "wf1"}}, headers={"set-cookie": "n8n-auth=jwt-2; Path=/; HttpOnly"})
        if path == "/redirect":
            return httpx.Response(302, headers={"location": "http://n8n.internal:5678/home/workflows"})
        return httpx.Response(200, json={"data": [], "path": path, "query": str(request.url.query, "ascii")})


def build(tmp_path, oidc=None, launcher=True):
    cfg = PortalConfig(issuer="https://idp.test/realms/x", client_id="c", client_secret="s", redirect_uri="http://127.0.0.1:3100/auth/callback",
                       cookie_secure=False, csrf_secret="test-csrf-secret", n8n_origin="http://n8n.internal:5678")
    upstream, fake_launcher = Upstream(), FakeLauncher()
    app = create_portal(cfg, oidc=oidc or FakeOidc(), brain=FakeBrain(), store=PortalStore(tmp_path / "portal.sqlite3", clock=Clock()),
                        n8n_launcher=fake_launcher if launcher else None, studio_transport=StreamingTransport(upstream))
    return TestClient(app, base_url="http://127.0.0.1:3100"), upstream, fake_launcher, cfg


def test_studio_requires_portal_session_and_studio_role(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    r = client.get("/studio/", headers={"accept": "text/html"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/login?next=/app/studio"
    assert client.get("/studio/rest/workflows").status_code == 401
    assert upstream.requests == [] and launcher.logins == 0

    sales, upstream2, launcher2, cfg2 = build(tmp_path / "s", oidc=SalesOidc())
    login(sales, cfg2)
    r = sales.get("/studio/rest/workflows")
    assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN"
    assert upstream2.requests == [] and launcher2.logins == 0


def test_studio_proxies_with_server_held_cookie_only(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    r = client.get("/studio/rest/workflows?filter=x&limit=10", headers={"Authorization": "Bearer forged", "X-Tenant-Id": "t2"})
    assert r.status_code == 200 and r.json()["query"] == "filter=x&limit=10"
    sent = upstream.requests[-1]
    # Upstream sees only the n8n cookie; the Portal session cookie and forged headers never leave the Portal.
    assert sent.headers["cookie"] == "n8n-auth=jwt-1"
    assert cfg.cookie_name not in sent.headers["cookie"] and "authorization" not in sent.headers and "x-tenant-id" not in sent.headers
    page = client.get("/studio/")
    assert page.status_code == 200 and "set-cookie" not in page.headers and "n8n-auth" not in client.cookies
    assert page.headers["x-frame-options"] == "SAMEORIGIN"
    assert launcher.logins == 1


def test_studio_mutations_are_same_origin_and_refresh_cookie(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    cross = client.post("/studio/rest/workflows", json={"name": "x"}, headers={"origin": "https://evil.test", "sec-fetch-site": "cross-site"})
    assert cross.status_code == 403 and cross.json()["error"]["code"] == "CSRF_REJECTED" and upstream.requests == []
    ok = client.post("/studio/rest/workflows", json={"name": "x"}, headers={"origin": "http://127.0.0.1:3100", "sec-fetch-site": "same-origin"})
    assert ok.status_code == 200
    assert upstream.requests[-1].headers["origin"] == "http://127.0.0.1:3100"
    assert upstream.requests[-1].headers["x-forwarded-host"] == "127.0.0.1:3100"
    client.get("/studio/rest/workflows")
    assert upstream.requests[-1].headers["cookie"] == "n8n-auth=jwt-2"


def test_studio_blocks_ingress_and_account_management(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    for method, path in [("POST", "/studio/webhook/abc"), ("GET", "/studio/webhook-test/abc"), ("GET", "/studio/form/x"), ("GET", "/studio/api/v1/workflows"),
                         ("POST", "/studio/rest/login"), ("POST", "/studio/rest/logout"), ("POST", "/studio/rest/owner/setup"),
                         ("POST", "/studio/rest/community-packages"), ("PATCH", "/studio/rest/me"), ("POST", "/studio/rest/users"), ("POST", "/studio/rest/api-keys")]:
        r = client.request(method, path, headers={"origin": "http://127.0.0.1:3100"})
        assert r.status_code == 403 and r.json()["error"]["code"] == "STUDIO_ROUTE_BLOCKED", (method, path)
    assert upstream.requests == []
    icon = client.get("/studio/favicon.ico")
    assert icon.status_code == 200 and icon.headers["content-type"].startswith("image/svg+xml") and icon.text.startswith("<svg")
    assert upstream.requests == []
    probe = client.get("/studio/rest/login")
    assert probe.status_code == 200 and probe.json()["path"] == "/rest/login"
    signin = client.get("/studio/signin")
    assert signin.status_code == 403 and "Вход в n8n отключён" in signin.text
    assert client.get("/studio/rest/users").status_code == 200


def test_studio_relogs_once_on_expired_n8n_session(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    upstream.expire_first = True
    r = client.get("/studio/rest/workflows")
    assert r.status_code == 200 and launcher.logins == 2
    assert [req.headers["cookie"] for req in upstream.requests] == ["n8n-auth=jwt-1", "n8n-auth=jwt-2"]
    upstream.valid = set()
    assert client.get("/studio/rest/workflows").status_code == 401
    assert launcher.logins == 3


def test_studio_streams_sse_and_rewrites_redirects(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    with client.stream("GET", "/studio/rest/push?pushRef=abc") as stream:
        assert stream.headers["content-type"].startswith("text/event-stream") and stream.headers["cache-control"] == "no-cache"
        assert b"heartbeat" in b"".join(stream.iter_raw())
    push_request = upstream.requests[-1]
    assert push_request.headers["origin"] == "http://127.0.0.1:3100"
    assert push_request.headers["x-forwarded-host"] == "127.0.0.1:3100"
    assert push_request.headers["x-forwarded-proto"] == "http"
    r = client.get("/studio/redirect", follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"] == "/studio/home/workflows"


def test_studio_html_is_rebranded_without_breaking_n8n_config(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path)
    login(client, cfg)
    html = client.get("/studio/").text
    head = html.split("</head>")[0]
    visible = re.sub(r'<meta name="n8n:config:[^>]*>|<script[^>]*src="[^"]*"[^>]*>', "", head)
    assert "<title>AUTERRA Studio</title>" in head and head.count("<title>") == 1
    assert "n8n" not in visible.lower(), visible
    assert 'href="/studio-brand/favicon.svg"' in head and 'href="/studio-brand/auterra.css?v=' in head and 'src="/studio-brand/brand.js?v=' in head
    # Functional upstream wiring is untouched.
    assert '<meta name="n8n:config:rest-endpoint" content="cmVzdA==" />' in head and "/studio/assets/index-abc.js" in head
    assert "AUTERRA Studio requires JavaScript" in html and "Editor-UI" not in html
    css = client.get("/studio-brand/auterra.css")
    js = client.get("/studio-brand/brand.js")
    icon = client.get("/studio-brand/favicon.svg")
    assert css.headers["content-type"].startswith("text/css") and "--color-primary-h:21" in css.text
    assert js.headers["content-type"].startswith("text/javascript") and "AUTERRA Studio" in js.text and "MutationObserver" in js.text
    assert icon.headers["content-type"].startswith("image/svg+xml")
    assert client.get("/studio-brand/../app.py").status_code == 404
    assert client.get("/studio-brand/secret.txt").status_code == 404


def test_rebrand_is_idempotent_and_tolerates_missing_head():
    once = rebrand_html(N8N_INDEX)
    assert rebrand_html(once) == once and once.count(b"<title>") == 1
    assert rebrand_html(b"<html><body>x</body></html>") == b"<html><body>x</body></html>"


def test_studio_unconfigured_and_upstream_down(tmp_path):
    client, upstream, launcher, cfg = build(tmp_path, launcher=False)
    login(client, cfg)
    assert client.get("/studio/rest/workflows").json()["error"]["code"] == "STUDIO_UNAVAILABLE"

    def boom():
        raise RuntimeError("n8n down: password=secret")
    sessions = StudioSessions(boom)
    try:
        sessions.get("sid")
    except RuntimeError:
        pass
    assert sessions._jar == {}
