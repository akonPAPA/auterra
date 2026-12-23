"""Separate AUTERRA Corporate Portal (employee login/session + Brain API UI)."""
from __future__ import annotations

from dataclasses import dataclass
import base64
import html
from pathlib import Path
import secrets
from typing import Callable
from urllib.parse import parse_qs, quote

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.responses import Response

from .bff import register_bff
from .brain import BrainClient
from .oidc import KeycloakOidcProvider, OidcProvider, pkce_pair
from .store import PortalStore
from .studio import StudioSessions, register_studio


@dataclass(frozen=True)
class PortalConfig:
    issuer: str
    client_id: str
    client_secret: str
    redirect_uri: str
    cookie_name: str = "auterra_portal_session"
    cookie_secure: bool = True
    session_ttl_seconds: int = 3600
    auth_tx_ttl_seconds: int = 600
    csrf_secret: str = ""
    web_dist: str | None = None
    n8n_origin: str = "http://127.0.0.1:5678"


LEGACY_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'"
# Server-rendered pages retired in favour of the SPA; documents (multipart upload, binary versions) and cameras remain until the SPA covers them.
LEGACY_REDIRECTS = {
    "/": "/app/", "/agents": "/app/agents", "/chats": "/app/agents", "/analytics": "/app/", "/tasks": "/app/tasks", "/roles": "/app/roles",
    "/automation": "/app/automation", "/settings": "/app/settings", "/integrations": "/app/integrations", "/n8n": "/app/studio", "/n8n/launch": "/app/studio",
}
SPA_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"


def safe_next(value: str | None) -> str:
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value or len(value) > 512:
        return "/"
    return value


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def _page(title: str, principal: dict, body: str, *, active: str = "") -> str:
    nav = [("app/", "← Рабочее пространство"), ("documents", "Документы"), ("cameras", "Камеры")]
    links = " ".join(f'<a class="{"active" if key == active else ""}" href="/{key}">{label}</a>' for key, label in nav)
    return f"""<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/app/favicon.svg" type="image/svg+xml">
<title>{esc(title)} · AUTERRA Corporate</title><style>
:root{{color-scheme:light}}*{{box-sizing:border-box}}body{{margin:0;font:15px/1.45 system-ui,Segoe UI,Arial;background:#f4f6fb;color:#172033}}
header{{background:#111827;color:#fff;padding:14px 24px;display:flex;align-items:center;gap:24px;flex-wrap:wrap}}header b{{font-size:18px}}nav a{{color:#cbd5e1;text-decoration:none;margin-right:12px}}nav a.active{{color:#fff;font-weight:700}}
main{{max-width:1180px;margin:24px auto;padding:0 18px}}section,article{{background:#fff;border:1px solid #dce2ee;border-radius:12px;padding:18px;margin-bottom:16px}}
h1,h2{{margin:0 0 12px}}table{{width:100%;border-collapse:collapse}}td,th{{text-align:left;padding:8px;border-bottom:1px solid #e4e8f0;vertical-align:top}}
label{{display:block;font-size:13px;color:#475569;margin:8px 0 3px}}input,select,textarea{{font:inherit;width:100%;max-width:620px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:7px;background:#fff}}
button{{font:inherit;padding:8px 16px;border:0;border-radius:7px;background:#2563eb;color:#fff;cursor:pointer;margin-top:10px}}.muted{{color:#64748b;font-size:13px}}.badge{{display:inline-block;padding:2px 8px;border-radius:99px;background:#e2e8f0;font-size:12px}}.error{{background:#fef2f2;border-color:#fecaca;color:#991b1b}}.link{{color:#2563eb;text-decoration:none}}
</style></head><body><header><b>AUTERRA Corporate</b><nav>{links}</nav><span style="margin-left:auto">{esc(principal.get("name") or principal.get("id"))} · <form method="post" action="/logout" style="display:inline"><button style="background:transparent;padding:0;margin:0;color:#cbd5e1">выход</button></form></span></header><main>{body}</main></body></html>"""


def _error_box(status: int, body: dict | str) -> str:
    if isinstance(body, dict) and isinstance(body.get("error"), dict):
        err = body["error"]
        text = f"{err.get('code', 'ERROR')}: {err.get('message', '')}"
        details = err.get("details")
        if details:
            text += f" · {details}"
    else:
        text = str(body)
    return f'<section class="error"><b>Ошибка Brain ({status})</b><div class="muted">{esc(text)}</div></section>'


async def _form(request: Request) -> dict[str, str]:
    raw = (await request.body()).decode("utf-8", errors="replace")
    return {k: v[0] for k, v in parse_qs(raw, keep_blank_values=True).items()}


def create_portal(config: PortalConfig, *, oidc: OidcProvider | None = None, brain: BrainClient | None = None, store: PortalStore | None = None, vision: object | None = None, n8n_launcher: object | None = None, studio_transport: object | None = None) -> FastAPI:
    app = FastAPI(title="AUTERRA Corporate Portal", docs_url=None, redoc_url=None)
    oidc = oidc or KeycloakOidcProvider(issuer=config.issuer, client_id=config.client_id, client_secret=config.client_secret, redirect_uri=config.redirect_uri)
    brain = brain or BrainClient("http://127.0.0.1:8090")
    store = store or PortalStore("data/portal/portal.sqlite3")
    app.state.config, app.state.oidc, app.state.brain, app.state.store, app.state.vision, app.state.n8n_launcher = config, oidc, brain, store, vision, n8n_launcher
    register_bff(app, cookie_name=config.cookie_name, csrf_secret=config.csrf_secret or secrets.token_urlsafe(32), store=store, brain=brain,
                 web_dist=Path(config.web_dist) if config.web_dist else None)
    register_studio(app, cookie_name=config.cookie_name, store=store, upstream=config.n8n_origin, transport=studio_transport,
                    sessions=StudioSessions(n8n_launcher.login_cookies) if n8n_launcher is not None else None)

    @app.middleware("http")
    async def portal_security_headers(request: Request, call_next):
        response = await call_next(request)
        https = request.url.scheme == "https" or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
        path = request.url.path
        if path.startswith("/studio/"):
            # Studio is framed only by the same-origin SPA; its own CSP is set by the proxy.
            response.headers["X-Frame-Options"] = "SAMEORIGIN"
        else:
            response.headers["Content-Security-Policy"] = SPA_CSP if path == "/app" or path.startswith(("/app/", "/api/")) else LEGACY_CSP
            response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        if "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        response.headers["Permissions-Policy"] = "geolocation=(), camera=(), microphone=(), payment=()"
        if https:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return response

    def session(request: Request) -> dict | None:
        return store.get_session(request.cookies.get(config.cookie_name))

    def login_redirect() -> RedirectResponse:
        return RedirectResponse("/login", status_code=303)

    def render(title: str, principal: dict, body: str, active: str = "", status_code: int = 200) -> HTMLResponse:
        return HTMLResponse(_page(title, principal, body, active=active), status_code=status_code)

    @app.get("/healthz")
    def healthz() -> dict:
        brain_status, _ = brain.request("GET", "/healthz")
        return {"status": "ok" if brain_status == 200 else "degraded", "brain_status": brain_status}

    def _login_page(next: str, error: str = "", status_code: int = 200) -> HTMLResponse:
        error_html = f"<div class='err'>{esc(error)}</div>" if error else ""
        return HTMLResponse(f"""<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/app/favicon.svg" type="image/svg+xml">
<title>Вход · AUTERRA Corporate</title><style>
*{{box-sizing:border-box}}body{{margin:0;font:15px/1.5 system-ui,Segoe UI,Arial;background:radial-gradient(1200px 600px at 10% 0%,#e0e7ff 0,transparent 55%),#f4f6fb;color:#0f172a;min-height:100vh;display:grid;place-items:center;padding:24px}}
.card{{width:min(430px,100%);background:#fff;border:1px solid #dbe2ee;border-radius:20px;box-shadow:0 24px 70px rgba(15,23,42,.12);padding:34px}}
.brand{{display:flex;align-items:center;gap:10px;font-weight:800;font-size:20px;letter-spacing:-.02em;margin-bottom:24px}}.mark{{width:34px;height:34px;border-radius:10px;background:#0f172a;color:#fb923c;display:grid;place-items:center;font-weight:900}}
h1{{margin:0 0 6px;font-size:24px}}.sub{{margin:0 0 22px;color:#64748b;font-size:14px}}
label{{display:block;font-size:13px;font-weight:600;color:#334155;margin:14px 0 6px}}input{{width:100%;padding:12px 13px;border:1px solid #cbd5e1;border-radius:10px;font:inherit;background:#fff;outline:none}}input:focus{{border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.15)}}
button{{width:100%;margin-top:22px;padding:12px 16px;border:0;border-radius:10px;background:#111827;color:#fff;font:inherit;font-weight:700;cursor:pointer}}button:hover{{background:#1f2937}}
.err{{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:13px;margin-bottom:12px}}
.foot{{margin-top:18px;color:#94a3b8;font-size:12px;text-align:center}}.secure{{color:#047857;font-weight:600}}
</style></head><body><main class="card"><div class="brand"><span class="mark">A</span> AUTERRA Corporate</div>
<h1>Вход в портал</h1><p class="sub">Единая учётная запись сотрудника. После входа откроется рабочее пространство AUTERRA.</p>{error_html}
<form method="post" action="/login"><input type="hidden" name="next" value="{esc(next)}">
<label for="username">Логин или email</label><input id="username" name="username" autocomplete="username" required autofocus>
<label for="password">Пароль</label><input id="password" type="password" name="password" autocomplete="current-password" required>
<button type="submit">Войти в AUTERRA</button></form>
<p class="foot"><span class="secure">● Защищённый вход</span> · одна учётная запись, без повторного входа в Keycloak</p></main></body></html>""", status_code=status_code)

    @app.get("/login")
    def login(request: Request, next: str = "/") -> Response:
        if session(request):
            return RedirectResponse("/app/", status_code=303)
        return _login_page(safe_next(next))

    @app.post("/login")
    async def login_submit(request: Request) -> Response:
        form = await _form(request)
        target = safe_next(form.get("next"))
        username, password = form.get("username", ""), form.get("password", "")
        try:
            tokens = oidc.password_login(username=username, password=password)
        except Exception:
            return _login_page(target, error="Неверный логин или пароль. Проверьте данные и попробуйте ещё раз.", status_code=401)
        raw_sid = store.create_session(tokens.principal, tokens.access_token, ttl_seconds=config.session_ttl_seconds)
        response = RedirectResponse(target or "/", status_code=303)
        response.set_cookie(config.cookie_name, raw_sid, max_age=config.session_ttl_seconds, httponly=True, samesite="lax", secure=config.cookie_secure, path="/")
        return response

    @app.get("/auth/keycloak")
    def login_keycloak(next: str = "/") -> RedirectResponse:
        state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        verifier, challenge = pkce_pair()
        store.create_auth_tx(state=state, verifier=verifier, nonce=nonce, redirect_to=safe_next(next), ttl_seconds=config.auth_tx_ttl_seconds)
        return RedirectResponse(oidc.authorization_url(state=state, nonce=nonce, code_challenge=challenge, redirect_uri=config.redirect_uri), status_code=302)

    @app.get("/auth/callback")
    def auth_callback(code: str = "", state: str = "") -> Response:
        tx = store.consume_auth_tx(state)
        if tx is None or not code:
            return HTMLResponse("<h1>Вход не выполнен</h1><p>Сессия входа истекла или state не распознан. <a href='/login'>Повторить вход</a></p>", status_code=400)
        try:
            tokens = oidc.exchange_code(code=code, code_verifier=tx["code_verifier"], redirect_uri=config.redirect_uri)
        except Exception:
            return HTMLResponse("<h1>Вход не выполнен</h1><p>Провайдер отклонил вход. <a href='/login'>Повторить вход</a></p>", status_code=401)
        raw_sid = store.create_session(tokens.principal, tokens.access_token, ttl_seconds=config.session_ttl_seconds)
        response = RedirectResponse(tx["redirect_to"] or "/", status_code=303)
        response.set_cookie(config.cookie_name, raw_sid, max_age=config.session_ttl_seconds, httponly=True, samesite="lax", secure=config.cookie_secure, path="/")
        return response

    @app.get("/logout")
    def logout_get(request: Request) -> RedirectResponse:
        store.delete_session(request.cookies.get(config.cookie_name))
        response = RedirectResponse("/login", status_code=303)
        response.delete_cookie(config.cookie_name, path="/")
        return response

    @app.post("/logout")
    def logout_post(request: Request) -> RedirectResponse:
        return logout_get(request)

    @app.get("/api/me")
    def me(request: Request) -> JSONResponse:
        s = session(request)
        return JSONResponse({"principal": s["principal"]} if s else {"error": {"code": "UNAUTHENTICATED"}}, status_code=200 if s else 401)

    def _to_app(target: str) -> Callable[[], RedirectResponse]:
        return lambda: RedirectResponse(target, status_code=302)

    for legacy, target in LEGACY_REDIRECTS.items():
        app.add_api_route(legacy, _to_app(target), methods=["GET"], include_in_schema=False)

    @app.get("/chats/{conversation_id}")
    def legacy_chat(conversation_id: str) -> RedirectResponse:
        return RedirectResponse(f"/app/agents?chat={quote(conversation_id, safe='')}", status_code=302)

    @app.get("/documents", response_class=HTMLResponse)
    def documents_page(request: Request, q: str = "") -> Response:
        s = session(request)
        if not s: return login_redirect()
        query = q.strip()
        status, data = (brain.request("GET", f"/v1/documents/search?q={quote(query)}", s["access_token"]) if query else brain.request("GET", "/v1/documents", s["access_token"]))
        if status == 401: return login_redirect()
        body = "<h1>Документы</h1><p class='muted'>Загрузка в карантинный/рабочий контур, извлечение текста, проверка и поиск. Brain остаётся источником RBAC/ACL; все действия проверяются сервером.</p>"
        body += '<section><h2>Загрузить документ</h2><form method="post" action="/documents/upload" enctype="multipart/form-data"><label>Файл (pdf/png/jpeg/webp/txt/md/json/docx/xlsx, до 25 МБ)</label><input type="file" name="file" required><label>Классификация</label><select name="classification"><option>internal</option><option>public</option><option>confidential</option><option>restricted</option></select><label>Scope</label><select name="scope"><option>personal</option><option>corporate</option><option>department</option></select><label>Department (только для scope=department)</label><input name="department_id" maxlength="100"><button>Загрузить и извлечь</button></form></section>'
        body += f'<section><h2>Поиск по опубликованным</h2><form method="get" action="/documents"><input name="q" value="{esc(q)}" placeholder="SKU, номер счёта, текст"><button>Найти</button></form></section>'
        if status != 200: body += _error_box(status, data)
        elif query:
            rows = "".join(f"<tr><td><b>{esc(h.get('filename'))}</b><div class='muted'>{esc(h.get('snippet'))}</div></td><td>{esc(h.get('classification'))}</td><td>{esc(h.get('score'))}</td></tr>" for h in data.get("items", []))
            body += f"<section><table><tr><th>Найденный документ</th><th>Классификация</th><th>Score</th></tr>{rows or '<tr><td colspan=3>Ничего не найдено</td></tr>'}</table></section>"
        else:
            rows = ""
            for d in data.get("items", []):
                did = esc(d.get("id"))
                actions = ""
                if d.get("extraction_status") in {"PENDING", "FAILED", "UNAVAILABLE"} and d.get("status") in {"DRAFT", "QUARANTINED"}:
                    actions += f'<form method="post" action="/documents/{did}/extract" style="display:inline"><button>Извлечь</button></form> '
                if d.get("status") == "DRAFT":
                    actions += f'<form method="post" action="/documents/{did}/publish" style="display:inline"><button>Опубликовать</button></form> '
                if d.get("status") in {"DRAFT", "PUBLISHED"}:
                    actions += f'<form method="post" action="/documents/{did}/retire" style="display:inline"><button>В архив</button></form>'
                if d.get("status") in {"DRAFT", "PUBLISHED"}:
                    actions += f'<form method="post" action="/documents/{did}/new-version" enctype="multipart/form-data" style="display:inline"><input type="file" name="file" required style="max-width:180px"><button>Новая версия</button></form>'
                actions += f' <a class="link" href="/documents/{did}/versions">Версии</a>'
                if d.get("status") == "QUARANTINED":
                    actions += f'<form method="post" action="/documents/{did}/review"><input name="reason" required placeholder="Причина проверки" maxlength="500" style="max-width:220px"><select name="decision"><option value="approve">Принять</option><option value="reject">Отклонить</option></select><button>Проверить</button></form>'
                rows += f"<tr><td>{esc(d.get('filename'))}</td><td>{esc(d.get('mime'))}</td><td><span class='badge'>{esc(d.get('status'))}</span></td><td>{esc(d.get('classification'))}</td><td>{esc(d.get('extraction_status'))}</td><td>{esc(d.get('created_at'))}</td><td>{actions or '—'}</td></tr>"
            body += f"<section><table><tr><th>Файл</th><th>MIME</th><th>Статус</th><th>Классификация</th><th>Extraction</th><th>Создан</th><th>Действия</th></tr>{rows or '<tr><td colspan=7>Документов пока нет</td></tr>'}</table></section>"
        return render("Документы", s["principal"], body, active="documents")

    @app.post("/documents/upload")
    async def upload_document(request: Request, file: UploadFile = File(...), classification: str = Form("internal"), scope: str = Form("personal"), department_id: str = Form("")) -> Response:
        s = session(request)
        if not s: return login_redirect()
        limit = 25 * 1024 * 1024
        content = await file.read(limit + 1)
        if len(content) > limit or not content:
            return render("Ошибка загрузки", s["principal"], "<h1>Документы</h1>" + _error_box(422, {"error": {"code": "VALIDATION_FAILED", "message": "Файл пустой или больше 25 МБ"}}) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=422)
        payload = {"filename": file.filename or "upload.bin", "mime": file.content_type or "application/octet-stream", "content_base64": base64.b64encode(content).decode("ascii"), "scope": scope, "classification": classification, "department_id": department_id.strip() or None, "trust_state": "trusted", "source_ref": "portal-upload"}
        status, data = brain.request("POST", "/v1/documents", s["access_token"], json=payload)
        if status in (200, 201) and isinstance(data, dict) and data.get("id"):
            brain.request("POST", f"/v1/documents/{data['id']}/extract", s["access_token"])
            return RedirectResponse("/documents", status_code=303)
        return render("Ошибка загрузки", s["principal"], "<h1>Документы</h1>" + _error_box(status, data) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=status if status >= 400 else 502)

    @app.post("/documents/{doc_id}/new-version")
    async def upload_document_version(doc_id: str, request: Request, file: UploadFile = File(...)) -> Response:
        s = session(request)
        if not s: return login_redirect()
        limit = 25 * 1024 * 1024
        content = await file.read(limit + 1)
        if len(content) > limit or not content:
            return render("Ошибка версии", s["principal"], "<h1>Документы</h1>" + _error_box(422, {"error": {"code": "VALIDATION_FAILED", "message": "Файл пустой или больше 25 МБ"}}) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=422)
        payload = {"content_base64": base64.b64encode(content).decode("ascii"), "filename": file.filename or "version.bin", "mime": file.content_type or "application/octet-stream"}
        status, data = brain.request("PUT", f"/v1/documents/{doc_id}/content", s["access_token"], json=payload)
        if status == 200:
            brain.request("POST", f"/v1/documents/{doc_id}/extract", s["access_token"])
            return RedirectResponse("/documents", status_code=303)
        if status == 401: return login_redirect()
        return render("Ошибка версии", s["principal"], "<h1>Документы</h1>" + _error_box(status, data) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=status if status >= 400 else 502)

    def _document_action_result(s: dict, status: int, data: dict | str, title: str) -> Response:
        if status == 200: return RedirectResponse("/documents", status_code=303)
        if status == 401: return login_redirect()
        return render(title, s["principal"], "<h1>Документы</h1>" + _error_box(status, data) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=status if status >= 400 else 502)

    @app.post("/documents/{doc_id}/extract")
    def extract_document_ui(doc_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("POST", f"/v1/documents/{doc_id}/extract", s["access_token"])
        return _document_action_result(s, status, data, "Ошибка извлечения")

    @app.post("/documents/{doc_id}/publish")
    def publish_document_ui(doc_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("POST", f"/v1/documents/{doc_id}/publish", s["access_token"])
        return _document_action_result(s, status, data, "Ошибка публикации")

    @app.post("/documents/{doc_id}/retire")
    def retire_document_ui(doc_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("POST", f"/v1/documents/{doc_id}/retire", s["access_token"])
        return _document_action_result(s, status, data, "Ошибка архивации")

    @app.post("/documents/{doc_id}/review")
    async def review_document_ui(doc_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        form = await _form(request)
        status, data = brain.request("POST", f"/v1/documents/{doc_id}/review", s["access_token"], json={"approve": form.get("decision") == "approve", "reason": form.get("reason", "")})
        return _document_action_result(s, status, data, "Ошибка проверки")

    @app.get("/documents/{doc_id}/versions", response_class=HTMLResponse)
    def document_versions_page(doc_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", f"/v1/documents/{doc_id}/versions", s["access_token"])
        if status == 401: return login_redirect()
        body = f"<p><a class='link' href='/documents'>← Документы</a></p><h1>Версии документа</h1>"
        if status != 200:
            body += _error_box(status, data)
        else:
            rows = "".join(f"<tr><td>v{esc(v.get('version'))}</td><td>{esc(v.get('mime'))}</td><td>{esc(v.get('size_bytes'))}</td><td><span class='muted'>{esc(v.get('content_hash'))}</span></td><td>{esc(v.get('created_at'))}</td><td><a class='link' href='/documents/{esc(doc_id)}/versions/{esc(v.get('version'))}/content'>Скачать</a></td></tr>" for v in data.get("items", []))
            body += f"<section><table><tr><th>Версия</th><th>MIME</th><th>Размер</th><th>SHA-256</th><th>Создана</th><th>Файл</th></tr>{rows or '<tr><td colspan=6>Версий нет</td></tr>'}</table></section>"
        return render("Версии документа", s["principal"], body, active="documents")

    @app.get("/documents/{doc_id}/versions/{version}/content")
    def document_version_content(doc_id: str, version: int, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, headers, content = brain.request_bytes("GET", f"/v1/documents/{doc_id}/versions/{version}/content", s["access_token"])
        if status == 401: return login_redirect()
        if status != 200:
            return render("Ошибка версии", s["principal"], "<h1>Документы</h1>" + _error_box(status, {"error": {"code": "NOT_FOUND" if status == 404 else "ERROR", "message": "Не удалось получить версию"}}) + "<p><a class='link' href='/documents'>Назад</a></p>", active="documents", status_code=status if status >= 400 else 502)
        return Response(content=content, media_type=headers.get("content-type", "application/octet-stream"), headers={"Content-Disposition": f'attachment; filename="document-{doc_id}-v{version}.bin"', "X-Autera-Document-Version": str(version), "Cache-Control": "no-store"})

    @app.get("/cameras", response_class=HTMLResponse)
    def cameras_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        body = "<h1>Камеры и видеособытия</h1><p class='muted'>События Frigate/MQTT; AI-анализ в этой сборке отключён и показывается как UNAVAILABLE, без выдуманного описания.</p>"
        if app.state.vision is None:
            body += "<section class='error'><b>Vision Gateway не настроен</b><div class='muted'>Блокировано: задайте AUTERRA_VISION_URL и AUTERRA_VISION_TOKEN. Камера/RTSP и MQTT-брокер не подключены в этом окружении.</div></section>"
        else:
            status, data = app.state.vision.list_events()
            if status != 200: body += _error_box(status, data)
            else:
                rows = ""
                for e in data.get("items", []):
                    ai = e.get("ai_analysis") or {}
                    rows += f"<tr><td>{esc(e.get('event_id'))}</td><td>{esc(e.get('camera'))}</td><td>{esc(e.get('zone'))}</td><td>{esc(e.get('label'))}</td><td><span class='badge'>{esc(e.get('status'))}</span></td><td>{esc(e.get('started_at'))}</td><td>{esc(ai.get('status'))}</td><td>{esc(ai.get('reason'))}</td></tr>"
                body += f"<section><table><tr><th>Event</th><th>Камера</th><th>Зона</th><th>Label</th><th>Статус</th><th>Начало</th><th>AI</th><th>Причина</th></tr>{rows or '<tr><td colspan=8>Видеособытий пока нет</td></tr>'}</table></section>"
        return render("Камеры", s["principal"], body, active="cameras")

    return app
