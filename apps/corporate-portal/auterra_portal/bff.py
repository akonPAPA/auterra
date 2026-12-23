"""Same-origin JSON BFF for the corporate SPA.

The browser holds only the HttpOnly portal session cookie. Tenant, actor and the
Keycloak access token are resolved from the server-side session; the SPA may
only reach an explicit allowlist of Brain routes, and every mutation must carry
a session-bound CSRF token.
"""
from __future__ import annotations

import hashlib
import hmac
import json
from pathlib import Path
import re
from urllib.parse import urlencode

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response

MAX_JSON_BODY = 2 * 1024 * 1024
_ID = r"[A-Za-z0-9_.:-]{1,128}"
_PERSON_ID = r"[A-Za-z0-9_.:@-]{1,128}"

# (method, path regex relative to /v1). Service-only webhooks are deliberately absent.
ALLOWED_ROUTES: tuple[tuple[str, str], ...] = (
    ("GET", r"agents"), ("GET", r"agents/roster"), ("GET", r"roles"), ("GET", r"roles/matrix"),
    ("GET", r"roles/assignments"), ("POST", r"roles/assignments"), ("POST", r"roles/assignments/revoke"),
    ("GET", r"roles/requests"), ("POST", rf"roles/requests/{_ID}/(approve|reject)"),
    ("GET", r"automation/modes"), ("GET", rf"automation/settings/{_ID}"), ("POST", rf"automation/settings/{_ID}"),
    ("GET", rf"automation/settings/{_ID}/events"),
    ("GET", r"automation/workflows"), ("GET", rf"automation/workflows/{_ID}"), ("POST", rf"automation/workflows/{_ID}/(activate|deactivate|run|register)"), ("POST", r"automation/reconcile"),
    ("GET", r"automation/executions"), ("GET", r"automation/health"), ("GET", r"automation/bindings"), ("POST", r"automation/bindings"),
    ("POST", r"automation/templates/sync"),
    ("GET", rf"studio/workflows/{_ID}/snapshots"), ("POST", rf"studio/workflows/{_ID}/snapshots"),
    ("GET", rf"studio/workflows/{_ID}/snapshots/{_ID}"), ("POST", rf"studio/workflows/{_ID}/snapshots/{_ID}/label"),
    ("GET", rf"studio/workflows/{_ID}/diff"),
    ("GET", rf"studio/workflows/{_ID}/reviews"), ("POST", rf"studio/workflows/{_ID}/reviews"),
    ("POST", rf"studio/workflows/{_ID}/reviews/{_ID}/decide"), ("POST", rf"studio/workflows/{_ID}/restore"),
    ("GET", r"studio/variables"), ("POST", r"studio/variables"),
    ("GET", rf"studio/variables/{_ID}"), ("DELETE", rf"studio/variables/{_ID}"),
    ("POST", rf"studio/variables/{_ID}/resolve"),
    ("GET", r"runs"), ("GET", rf"runs/{_ID}"), ("POST", r"runs"), ("POST", rf"runs/{_ID}/(cancel|start|execute)"),
    ("GET", rf"approvals/{_ID}"), ("POST", rf"approvals/{_ID}/decide"), ("GET", r"approvals"),
    ("GET", r"conversations"), ("POST", r"conversations"), ("GET", rf"conversations/{_ID}"),
    ("GET", rf"conversations/{_ID}/messages"), ("POST", rf"conversations/{_ID}/messages"),
    ("POST", rf"conversations/{_ID}/(archive|pause|resume|read)"),
    ("GET", r"tasks"), ("POST", r"tasks"), ("GET", r"tasks/summary"), ("GET", rf"tasks/{_ID}"), ("GET", rf"tasks/{_ID}/events"),
    ("POST", rf"tasks/{_ID}/(status|assign)"),
    ("GET", r"crm/leads"), ("POST", r"crm/leads"), ("GET", rf"crm/leads/{_ID}"),
    ("POST", rf"crm/leads/{_ID}/(status|convert)"),
    ("GET", r"crm/clients"), ("POST", r"crm/clients"), ("POST", rf"crm/clients/{_ID}/status"),
    ("GET", r"crm/deals"), ("POST", r"crm/deals"), ("POST", rf"crm/deals/{_ID}/stage"),
    ("GET", r"documents"), ("GET", r"documents/search"), ("GET", rf"documents/{_ID}"), ("GET", rf"documents/{_ID}/versions"),
    ("POST", rf"documents/{_ID}/(extract|publish|retire|review)"),
    ("GET", r"memory/people"), ("GET", rf"memory/people/{_PERSON_ID}"), ("POST", rf"memory/people/{_PERSON_ID}"),
    ("GET", r"analytics/overview"), ("GET", r"audit/events"),
    ("GET", r"inference/status"), ("GET", r"embeddings/status"),
    ("GET", r"integrations/status"), ("GET", r"integrations"), ("GET", rf"integrations/{_ID}"), ("POST", rf"integrations/{_ID}/(check|enable|disable|config|commands)"),
    ("GET", r"dashboards/widgets"), ("GET", r"dashboards/me"), ("POST", r"dashboards/me"), ("POST", r"dashboards/me/reset"),
    ("GET", r"dashboards/templates"), ("POST", rf"dashboards/templates/{_ID}"), ("GET", rf"dashboards/widgets/{_ID}/data"),
    ("GET", r"kpi/definitions"), ("GET", r"kpi/values"), ("POST", rf"kpi/targets/{_ID}"),
    ("GET", r"preferences/me"), ("POST", r"preferences/me"), ("GET", r"settings/tenant"), ("POST", r"settings/tenant"),
)
_COMPILED = tuple((m, re.compile(rf"^{p}$")) for m, p in ALLOWED_ROUTES)


def route_allowed(method: str, path: str) -> bool:
    return any(m == method and rx.match(path) for m, rx in _COMPILED)


def csrf_token(secret: str, raw_sid: str) -> str:
    return hmac.new(secret.encode(), b"csrf|" + raw_sid.encode(), hashlib.sha256).hexdigest()


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "details": {}}}, status_code=status)


def register_bff(app: FastAPI, *, cookie_name: str, csrf_secret: str, store, brain, web_dist: Path | None) -> None:
    def session_of(request: Request) -> tuple[dict | None, str | None]:
        raw = request.cookies.get(cookie_name)
        return store.get_session(raw), raw

    @app.get("/api/session")
    def api_session(request: Request) -> JSONResponse:
        s, raw = session_of(request)
        if not s:
            return _error(401, "UNAUTHENTICATED", "Login required")
        p = s["principal"]
        return JSONResponse({"principal": {"id": p.get("id"), "name": p.get("name"), "email": p.get("email"), "roles": p.get("roles") or []},
                             "csrf_token": csrf_token(csrf_secret, raw), "expires_at": s["expires_at"]})

    @app.api_route("/api/v1/{path:path}", methods=["GET", "POST"])
    async def api_proxy(path: str, request: Request) -> Response:
        s, raw = session_of(request)
        if not s:
            return _error(401, "UNAUTHENTICATED", "Login required")
        method = request.method
        if not route_allowed(method, path):
            return _error(404, "NOT_FOUND", "Route is not exposed to the portal")
        body = None
        if method == "POST":
            if (request.headers.get("sec-fetch-site") or "same-origin") not in {"same-origin", "none"}:
                return _error(403, "CSRF_REJECTED", "Cross-site request rejected")
            if not hmac.compare_digest(request.headers.get("x-csrf-token") or "", csrf_token(csrf_secret, raw)):
                return _error(403, "CSRF_REJECTED", "CSRF token missing or invalid")
            raw_body = await request.body()
            if len(raw_body) > MAX_JSON_BODY:
                return _error(413, "PAYLOAD_TOO_LARGE", "Request body is too large")
            try:
                body = json.loads(raw_body) if raw_body else {}
            except ValueError:
                return _error(422, "REQUEST_VALIDATION_FAILED", "Body must be JSON")
            if not isinstance(body, dict):
                return _error(422, "REQUEST_VALIDATION_FAILED", "Body must be a JSON object")
        query = urlencode([(k, v) for k, v in request.query_params.multi_items()])
        status, data = brain.request(method, f"/v1/{path}" + (f"?{query}" if query else ""), s["access_token"], json=body)
        if status == 401:
            store.delete_session(raw)
        if not isinstance(data, (dict, list)):
            data = {"error": {"code": "UPSTREAM_INVALID", "message": "Unexpected upstream response", "details": {}}}
            status = 502 if status < 400 else status
        return JSONResponse(data, status_code=status)

    def _spa_file(rel: str) -> Response:
        if web_dist is None or not (web_dist / "index.html").is_file():
            return HTMLResponse("<h1>AUTERRA Corporate</h1><p>Интерфейс не собран: выполните <code>npm run build</code> в apps/corporate-web.</p>", status_code=503)
        root = web_dist.resolve()
        candidate = (root / rel).resolve() if rel else root / "index.html"
        if rel and root in candidate.parents and candidate.is_file():
            cache = "public, max-age=31536000, immutable" if rel.startswith("assets/") else "no-cache"
            return FileResponse(candidate, headers={"Cache-Control": cache})
        if rel.startswith("assets/"):
            return Response(status_code=404)
        return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    def _login(rel: str) -> Response:
        return Response(status_code=303, headers={"Location": "/login?" + urlencode({"next": "/app/" + rel})})

    @app.get("/app")
    def spa_root(request: Request) -> Response:
        s, _ = session_of(request)
        return _spa_file("") if s else _login("")

    @app.get("/app/{rel:path}")
    def spa_any(rel: str, request: Request) -> Response:
        if not rel.startswith("assets/") and not session_of(request)[0]:
            return _login(rel)
        return _spa_file(rel)
