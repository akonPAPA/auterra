"""Same-origin reverse proxy for the internal automation studio (n8n, upstream package intact).

The browser never receives an n8n credential: the n8n session cookie is minted server-side per Portal
session and attached only to upstream requests. Webhook ingress and n8n account management are not
reachable through the Portal.
"""
from __future__ import annotations

import hashlib
import logging
from pathlib import Path
import re
import threading
import time
from collections.abc import Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response, StreamingResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

log = logging.getLogger("auterra.portal.studio")

STUDIO_PATH = "/studio"
STUDIO_ROLES = frozenset({"TRUSTED_ADMIN", "CEO", "AI_OPERATOR"})
MAX_BODY_BYTES = 16 * 1024 * 1024
_FORWARD_HEADERS = ("accept", "accept-language", "content-type", "x-requested-with", "push-ref", "last-event-id", "cache-control",
                    "origin", "referer", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest")
_DROP_RESPONSE_HEADERS = {"set-cookie", "content-length", "transfer-encoding", "connection", "keep-alive", "x-frame-options", "strict-transport-security"}
_DENY_ANY = re.compile(r"^(webhook|webhook-test|webhook-waiting|form|form-test|form-waiting|mcp|mcp-test|api/v\d+|rest/(logout|owner|invitations|ldap|sso|saml|oidc|community-packages|api-keys|mfa|forgot-password|change-password|resolve-password-token|license))(/|$)")
# GET /rest/login is n8n's "current user" session probe used by the editor. It must pass so the
# server-held n8n cookie is recognized; only password login (POST /rest/login) is blocked.
_DENY_MUTATION = re.compile(r"^rest/(login|users|me|role|project-roles|settings|variables)(/|$)")


BRAND_NAME = "AUTERRA Studio"
_BRAND_FAVICON = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0f172a"/><path d="M9 23 16 8l7 15h-3.6L16 15.4 12.6 23z" fill="#ea580c"/></svg>"""
# Full portal-side theme assets. n8n upstream assets/package remain untouched.
_THEME_DIR = Path(__file__).resolve().with_name("studio_theme")
_BRAND_CSS = (_THEME_DIR / "auterra.css").read_text(encoding="utf-8")
_BRAND_JS = (_THEME_DIR / "brand.js").read_text(encoding="utf-8")
_BRAND_VER = hashlib.sha256((_BRAND_CSS + _BRAND_JS).encode("utf-8")).hexdigest()[:12]
BRAND_ASSETS = {"auterra.css": (_BRAND_CSS, "text/css"), "brand.js": (_BRAND_JS, "text/javascript"), "favicon.svg": (_BRAND_FAVICON, "image/svg+xml")}
_HEAD_STRIP = re.compile(rb"""<link[^>]+rel=["'](?:shortcut icon|icon|apple-touch-icon|mask-icon|manifest)["'][^>]*>|<meta[^>]+(?:name|property)=["'](?:description|application-name|apple-mobile-web-app-title|og:[^"']*|twitter:[^"']*)["'][^>]*>""", re.I)
_BRAND_HEAD = (f'<title>{BRAND_NAME}</title><meta name="application-name" content="{BRAND_NAME}"><meta name="description" content="AUTERRA Studio — automation workspace"><meta name="theme-color" content="#0f172a"><link rel="icon" href="/studio-brand/favicon.svg" type="image/svg+xml">'
               f'<link rel="stylesheet" href="/studio-brand/auterra.css?v={_BRAND_VER}"><script src="/studio-brand/brand.js?v={_BRAND_VER}" defer></script></head>').encode()


def rebrand_html(body: bytes) -> bytes:
    """Proxy-level rebrand only (Freeze §23: upstream intact); functional n8n:config meta tags are kept."""
    if b"/studio-brand/auterra.css" in body:
        return body
    body = re.sub(rb"<title>.*?</title>", b"", body, count=1, flags=re.I | re.S)
    body = _HEAD_STRIP.sub(b"", body)
    body = re.sub(rb"(<noscript>).*?(</noscript>)", (rb"\1" + BRAND_NAME.encode() + rb" requires JavaScript.\2"), body, flags=re.I | re.S)
    return re.sub(rb"</head>", _BRAND_HEAD, body, count=1, flags=re.I)


class StudioSessions:
    """Server-held n8n cookies keyed by a hash of the Portal session id."""

    def __init__(self, login: Callable[[], dict[str, str]], ttl_seconds: int = 1800, clock: Callable[[], float] = time.monotonic):
        self.login, self.ttl, self.clock = login, ttl_seconds, clock
        self._jar: dict[str, tuple[float, dict[str, str]]] = {}
        self._lock = threading.Lock()

    @staticmethod
    def key(raw_sid: str) -> str:
        return hashlib.sha256(raw_sid.encode()).hexdigest()

    def get(self, raw_sid: str) -> dict[str, str]:
        key, now = self.key(raw_sid), self.clock()
        with self._lock:
            self._jar = {k: v for k, v in self._jar.items() if v[0] > now}
            if key in self._jar:
                return dict(self._jar[key][1])
        cookies = self.login()
        with self._lock:
            self._jar[key] = (now + self.ttl, dict(cookies))
        return dict(cookies)

    def update(self, raw_sid: str, cookies: dict[str, str]) -> None:
        key = self.key(raw_sid)
        with self._lock:
            if key in self._jar and cookies:
                expires, jar = self._jar[key]
                self._jar[key] = (expires, {**jar, **cookies})

    def drop(self, raw_sid: str) -> None:
        with self._lock:
            self._jar.pop(self.key(raw_sid), None)


def _same_origin(request: Request) -> bool:
    site = request.headers.get("sec-fetch-site")
    if site not in (None, "same-origin", "none"):
        return False
    origin = request.headers.get("origin")
    return origin is None or origin.rstrip("/") == str(request.base_url).rstrip("/")


def register_studio(app: FastAPI, *, cookie_name: str, store, sessions: StudioSessions | None, upstream: str,
                    rewrite_html: Callable[[bytes], bytes] = rebrand_html, transport: httpx.AsyncBaseTransport | None = None) -> None:
    upstream = upstream.rstrip("/")
    client = httpx.AsyncClient(transport=transport, follow_redirects=False)

    def error(status: int, code: str, message: str) -> JSONResponse:
        return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)

    @app.get("/studio-brand/{name}")
    def studio_brand(name: str) -> Response:
        if name not in BRAND_ASSETS:
            return error(404, "NOT_FOUND", "Unknown brand asset")
        text, media_type = BRAND_ASSETS[name]
        return Response(text, media_type=media_type, headers={"Cache-Control": "public, max-age=3600"})

    @app.get(STUDIO_PATH)
    def studio_root() -> RedirectResponse:
        return RedirectResponse(STUDIO_PATH + "/", status_code=307)

    @app.api_route(STUDIO_PATH + "/{rel:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"])
    async def studio_proxy(rel: str, request: Request) -> Response:
        raw_sid = request.cookies.get(cookie_name)
        session = store.get_session(raw_sid)
        if not session:
            if request.method == "GET" and "text/html" in request.headers.get("accept", ""):
                return RedirectResponse("/login?next=/app/studio", status_code=303)
            return error(401, "UNAUTHENTICATED", "Portal session required")
        principal = session["principal"]
        if not STUDIO_ROLES.intersection(principal.get("roles") or []):
            return error(403, "FORBIDDEN", "Automation studio is restricted to CEO/AI_OPERATOR/TRUSTED_ADMIN")
        mutation = request.method not in ("GET", "HEAD")
        if _DENY_ANY.match(rel) or (mutation and _DENY_MUTATION.match(rel)):
            return error(403, "STUDIO_ROUTE_BLOCKED", "This studio route is not available through AUTERRA")
        if mutation and not _same_origin(request):
            return error(403, "CSRF_REJECTED", "Cross-site studio request rejected")
        if sessions is None:
            return error(503, "STUDIO_UNAVAILABLE", "Automation studio is not configured")
        # n8n's own sign-in/account pages are never part of the AUTERRA product: the only
        # identity entry point is Corporate Portal (Keycloak). Keep direct navigation to
        # those UI routes closed; GET /rest/login above is only the session probe.
        if request.method in ("GET", "HEAD") and rel.strip("/").split("/")[0] in {"signin", "signup", "forgot-password", "setup", "signout"}:
            return Response(
                "<!doctype html><html lang='ru'><head><meta charset='utf-8'><title>AUTERRA Studio</title></head>"
                "<body style='font:15px system-ui;background:#111827;color:#e5e7eb;padding:40px'>"
                "<h1>Вход в n8n отключён</h1><p>Единый вход — только через Corporate Portal и Keycloak.</p>"
                "<p><a style='color:#fb923c' href='/app/studio'>Открыть AUTERRA Studio через Portal</a></p></body></html>",
                status_code=403, media_type="text/html",
            )
        if request.method in ("GET", "HEAD") and rel.strip("/") in {"favicon.ico", "favicon.svg"}:
            return Response(_BRAND_FAVICON, media_type="image/svg+xml")
        body = await request.body()
        if len(body) > MAX_BODY_BYTES:
            return error(413, "PAYLOAD_TOO_LARGE", "Studio request body is too large")

        headers = {h: request.headers[h] for h in _FORWARD_HEADERS if h in request.headers}
        headers["accept-encoding"] = "identity"
        # n8n's SSE push endpoint validates Origin against the host it believes the browser
        # used. Keep the real Portal origin and tell n8n the external host/proto through the
        # standard forwarding headers. Rewriting Origin to the internal upstream made every
        # /rest/push request fail with 500 "Invalid origin" and broke live canvas updates.
        client_host = request.headers.get("host") or request.url.netloc
        headers["origin"] = request.headers.get("origin") or f"{request.url.scheme}://{client_host}"
        headers["x-forwarded-host"] = client_host
        headers["x-forwarded-proto"] = request.url.scheme
        streaming = rel.startswith("rest/push")
        timeout = httpx.Timeout(10.0, read=None) if streaming else httpx.Timeout(60.0, connect=5.0)
        # n8n serves its API/static assets at the origin root, while N8N_PATH=/studio/
        # only makes the browser-facing editor URLs live under /studio/. Strip the
        # public prefix when forwarding so the Portal can host the editor same-origin.
        url = f"{upstream}/{rel}"

        async def send(retry: bool) -> httpx.Response | None:
            try:
                cookies = await run_in_threadpool(sessions.get, raw_sid)
            except Exception:
                return None
            cookie_header = "; ".join(f"{k}={v}" for k, v in cookies.items())
            req = client.build_request(request.method, url, params=request.url.query or None, headers={**headers, "cookie": cookie_header}, content=body or None, timeout=timeout)
            try:
                resp = await client.send(req, stream=True)
            except httpx.HTTPError:
                return None
            if resp.status_code == 401 and retry:
                await resp.aclose()
                sessions.drop(raw_sid)
                return await send(False)
            return resp

        resp = await send(True)
        if resp is None:
            return error(503, "STUDIO_UNAVAILABLE", "Automation studio is unavailable")
        sessions.update(raw_sid, {c.name: c.value for c in resp.cookies.jar})
        if mutation:
            log.info("studio mutation actor=%s method=%s path=%s status=%s", principal.get("id"), request.method, rel.split("?")[0][:200], resp.status_code)
        out_headers = {k: v for k, v in resp.headers.items() if k.lower() not in _DROP_RESPONSE_HEADERS}
        location = out_headers.get("location")
        if location and location.startswith(upstream):
            suffix = location[len(upstream):] or "/"
            if not suffix.startswith(STUDIO_PATH):
                suffix = STUDIO_PATH + (suffix if suffix.startswith("/") else "/" + suffix)
            out_headers["location"] = suffix
        if resp.headers.get("content-type", "").startswith("text/html"):
            content = rewrite_html(await resp.aread())
            await resp.aclose()
            out_headers.pop("content-encoding", None)
            return Response(content, status_code=resp.status_code, headers=out_headers)
        if streaming:
            out_headers["x-accel-buffering"] = "no"
            out_headers["cache-control"] = "no-cache"
        return StreamingResponse(resp.aiter_raw(), status_code=resp.status_code, headers=out_headers, background=BackgroundTask(resp.aclose))

    app.router.on_shutdown.append(client.aclose)
