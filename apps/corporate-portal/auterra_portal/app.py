"""Separate AUTERRA Corporate Portal (employee login/session + Brain API UI)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import base64
import html
import json
import secrets
from urllib.parse import parse_qs, quote

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.responses import Response

from .brain import BrainClient
from .oidc import KeycloakOidcProvider, OidcProvider, pkce_pair
from .store import PortalStore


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


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def _page(title: str, principal: dict, body: str, *, active: str = "") -> str:
    nav = [("", "Обзор"), ("agents", "Агенты"), ("chats", "Чаты"), ("tasks", "Задачи"), ("documents", "Документы"), ("analytics", "BI/KPI"), ("cameras", "Камеры"), ("integrations", "Интеграции"), ("n8n", "n8n"), ("roles", "Роли"), ("automation", "Автоматизация"), ("settings", "Настройки")]
    links = " ".join(f'<a class="{"active" if key == active else ""}" href="/{key}">{label}</a>' for key, label in nav)
    return f"""<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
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


def create_portal(config: PortalConfig, *, oidc: OidcProvider | None = None, brain: BrainClient | None = None, store: PortalStore | None = None, vision: object | None = None, n8n_monitor: object | None = None, n8n_launcher: object | None = None) -> FastAPI:
    app = FastAPI(title="AUTERRA Corporate Portal", docs_url=None, redoc_url=None)
    oidc = oidc or KeycloakOidcProvider(issuer=config.issuer, client_id=config.client_id, client_secret=config.client_secret, redirect_uri=config.redirect_uri)
    brain = brain or BrainClient("http://127.0.0.1:8090")
    store = store or PortalStore("data/portal/portal.sqlite3")
    app.state.config, app.state.oidc, app.state.brain, app.state.store, app.state.vision, app.state.n8n_monitor, app.state.n8n_launcher = config, oidc, brain, store, vision, n8n_monitor, n8n_launcher

    @app.middleware("http")
    async def portal_security_headers(request: Request, call_next):
        response = await call_next(request)
        https = request.url.scheme == "https" or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
        response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src http://127.0.0.1:5678 http://localhost:5678; frame-ancestors 'none'"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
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

    @app.get("/login")
    def login() -> RedirectResponse:
        state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        verifier, challenge = pkce_pair()
        store.create_auth_tx(state=state, verifier=verifier, nonce=nonce, redirect_to="/", ttl_seconds=config.auth_tx_ttl_seconds)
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

    @app.get("/", response_class=HTMLResponse)
    def dashboard(request: Request) -> Response:
        s = session(request)
        if not s:
            return login_redirect()
        principal = s["principal"]
        calls = {name: brain.request("GET", path, s["access_token"]) for name, path in [("runs", "/v1/runs"), ("tasks", "/v1/tasks"), ("chats", "/v1/conversations"), ("agents", "/v1/agents")]}
        cards = []
        for name, (status, data) in calls.items():
            if status == 401:
                store.delete_session(request.cookies.get(config.cookie_name)); return login_redirect()
            count = len(data.get("items", [])) if isinstance(data, dict) and "items" in data else "—"
            cards.append(f'<article><div class="muted">{esc(name)}</div><h2>{esc(count)}</h2></article>')
        body = f"<h1>Обзор</h1><p class='muted'>Роли: {esc(', '.join(principal.get('roles') or []))}</p><div style='display:flex;gap:14px;flex-wrap:wrap'>{''.join(cards)}</div><section><h2>Состояние Brain</h2><p>{'Brain отвечает' if all(st < 500 for st, _ in calls.values()) else 'Brain недоступен — портал сохраняет сессию и не выдумывает данные'}</p></section>"
        return render("Обзор", principal, body, active="")

    @app.get("/agents", response_class=HTMLResponse)
    def agents(request: Request) -> Response:
        s = session(request)
        if not s:
            return login_redirect()
        status, data = brain.request("GET", "/v1/agents", s["access_token"])
        if status == 401: return login_redirect()
        body = "<h1>Агенты</h1>"
        if status != 200: body += _error_box(status, data)
        else:
            rows = "".join(f"<tr><td><b>{esc(a.get('id'))}</b></td><td>{esc(a.get('title'))}</td><td>{esc(a.get('department'))}</td><td>{esc(', '.join(a.get('allowed_tools', [])))}</td></tr>" for a in data.get("items", []))
            body += f"<section><table><tr><th>ID</th><th>Название</th><th>Отдел</th><th>Tools</th></tr>{rows}</table></section>"
        return render("Агенты", s["principal"], body, active="agents")

    @app.get("/analytics", response_class=HTMLResponse)
    def analytics_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/analytics/overview", s["access_token"])
        if status == 401: return login_redirect()
        body = "<h1>BI / KPI</h1>"
        if status != 200: body += _error_box(status, data)
        else:
            ops = data.get("operational", {})
            biz = data.get("business", {})
            op_cards = "".join(f"<article style='min-width:170px'><div class='muted'>{esc(k)}</div><h2>{esc(v)}</h2></article>" for k, v in ops.items())
            def metric_card(title, key):
                m = biz.get(key, {})
                val = m.get("value")
                display = "—" if val is None else json.dumps(val, ensure_ascii=False)
                return f"<article><h2>{esc(title)}</h2><div class='muted'>{esc(m.get('status', '—'))}</div><div style='white-space:pre-wrap;font-weight:600'>{esc(display)}</div><div class='muted'>{esc(m.get('definition',''))}</div></article>"
            body += f"<section><h2>Операционные показатели</h2><div style='display:flex;gap:12px;flex-wrap:wrap'>{op_cards}</div></section>"
            body += metric_card("Выручка (minor units)", "revenue_by_currency_minor") + metric_card("Возвраты (minor units)", "refunds_by_currency_minor") + metric_card("Net (minor units)", "net_by_currency_minor")
            body += f"<p class='muted'>{esc(data.get('notice', ''))}</p>"
        return render("BI/KPI", s["principal"], body, active="analytics")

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

    @app.get("/tasks", response_class=HTMLResponse)
    def tasks_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/tasks", s["access_token"])
        if status == 401: return login_redirect()
        body = '<h1>Задачи</h1><section><h2>Новая задача</h2><form method="post" action="/tasks"><label>Название</label><input name="title" required maxlength="300"><label>Описание</label><textarea name="description" rows="3" maxlength="20000"></textarea><label>Приоритет</label><select name="priority"><option>MEDIUM</option><option>HIGH</option><option>LOW</option><option>CRITICAL</option></select><button>Создать</button></form></section>'
        if status != 200: body += _error_box(status, data)
        else:
            rows = "".join(f"<tr><td>{esc(t.get('title'))}</td><td><span class='badge'>{esc(t.get('status'))}</span></td><td>{esc(t.get('priority'))}</td><td>{esc(t.get('assignee_id') or '—')}</td><td>v{esc(t.get('version'))}</td></tr>" for t in data.get("items", []))
            body += f"<section><table><tr><th>Задача</th><th>Статус</th><th>Приоритет</th><th>Assignee</th><th>Версия</th></tr>{rows or '<tr><td colspan=5>Задач пока нет</td></tr>'}</table></section>"
        return render("Задачи", s["principal"], body, active="tasks")

    @app.post("/tasks")
    async def create_task(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        form = await _form(request)
        payload = {"title": form.get("title", ""), "description": form.get("description", ""), "priority": form.get("priority", "MEDIUM")}
        status, data = brain.request("POST", "/v1/tasks", s["access_token"], json=payload)
        if status in (200, 201): return RedirectResponse("/tasks", status_code=303)
        body = "<h1>Задачи</h1>" + _error_box(status, data) + "<p><a class='link' href='/tasks'>Назад</a></p>"
        return render("Ошибка задачи", s["principal"], body, active="tasks", status_code=status if status >= 400 else 502)

    @app.get("/chats", response_class=HTMLResponse)
    def chats_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/conversations", s["access_token"])
        if status == 401: return login_redirect()
        body = '<h1>Чаты с агентами</h1><section><h2>Новый чат</h2><form method="post" action="/chats"><label>Агент</label><input name="agent_id" value="executive" required><label>Название</label><input name="title" required maxlength="200"><button>Создать</button></form></section>'
        if status != 200: body += _error_box(status, data)
        else:
            rows = "".join(f"<tr><td><a class='link' href='/chats/{esc(c.get('id'))}'>{esc(c.get('title'))}</a></td><td>{esc(c.get('agent_id'))}</td><td>{esc(c.get('state'))}</td><td>{esc(c.get('updated_at'))}</td></tr>" for c in data.get("items", []))
            body += f"<section><table><tr><th>Чат</th><th>Агент</th><th>Статус</th><th>Обновлён</th></tr>{rows or '<tr><td colspan=4>Чатов пока нет</td></tr>'}</table></section>"
        return render("Чаты", s["principal"], body, active="chats")

    @app.post("/chats")
    async def create_chat(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        form = await _form(request)
        status, data = brain.request("POST", "/v1/conversations", s["access_token"], json={"agent_id": form.get("agent_id", ""), "title": form.get("title", "")})
        if status in (200, 201): return RedirectResponse(f"/chats/{data['id']}", status_code=303)
        return render("Ошибка чата", s["principal"], "<h1>Чаты</h1>" + _error_box(status, data), active="chats", status_code=status if status >= 400 else 502)

    @app.get("/chats/{conversation_id}", response_class=HTMLResponse)
    def chat_detail(conversation_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", f"/v1/conversations/{conversation_id}/messages", s["access_token"])
        if status == 401: return login_redirect()
        if status == 404: return HTMLResponse("Чат не найден", status_code=404)
        body = f"<p><a class='link' href='/chats'>← Все чаты</a></p><h1>Чат</h1>"
        if status != 200: body += _error_box(status, data)
        else:
            messages = data.get("items", [])
            rows = "".join(f"<article><div class='muted'>{esc(m.get('sender_type'))} · {esc(m.get('sender_id'))} · {esc(m.get('created_at'))}</div><div style='white-space:pre-wrap'>{esc(m.get('content'))}</div>" + (f"<div class='muted'>citations: {len(m.get('citations') or [])}</div>" if m.get("citations") else "") + "</article>" for m in messages)
            body += rows or "<p class='muted'>Сообщений пока нет</p>"
            body += f'<section><form method="post" action="/chats/{esc(conversation_id)}/messages"><label>Сообщение</label><textarea name="content" rows="3" required maxlength="50000"></textarea><button>Отправить</button></form></section>'
        return render("Чат", s["principal"], body, active="chats")

    @app.post("/chats/{conversation_id}/messages")
    async def send_chat_message(conversation_id: str, request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        form = await _form(request)
        status, data = brain.request("POST", f"/v1/conversations/{conversation_id}/messages", s["access_token"], json={"content": form.get("content", "")})
        if status == 200:
            run_state = ((data.get("run") or {}).get("state")) if isinstance(data, dict) else None
            if run_state == "FAILED":
                # Still redirect to show the durable message; a banner via query param is rendered without storing error text.
                return RedirectResponse(f"/chats/{conversation_id}?notice=model_unavailable", status_code=303)
            return RedirectResponse(f"/chats/{conversation_id}", status_code=303)
        return render("Ошибка сообщения", s["principal"], "<h1>Чат</h1>" + _error_box(status, data), active="chats", status_code=status if status >= 400 else 502)

    @app.get("/roles", response_class=HTMLResponse)
    def roles_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/roles", s["access_token"])
        if status == 401: return login_redirect()
        body = "<h1>Роли и полномочия</h1>"
        if status != 200: body += _error_box(status, data)
        else:
            rows = "".join(f"<tr><td><b>{esc(r.get('id'))}</b></td><td>{esc(r.get('title'))}</td><td>{esc(r.get('description'))}</td></tr>" for r in data.get("items", []))
            body += f"<section><table><tr><th>Роль</th><th>Название</th><th>Назначение</th></tr>{rows}</table></section>"
        return render("Роли", s["principal"], body, active="roles")

    @app.get("/automation", response_class=HTMLResponse)
    def automation_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/automation/settings/default", s["access_token"])
        if status == 401: return login_redirect()
        m_status, modes = brain.request("GET", "/v1/automation/modes", s["access_token"])
        body = "<h1>Режимы автоматизации</h1>"
        if status != 200: body += _error_box(status, data)
        else:
            mode = data.get("mode") if isinstance(data, dict) else "?"
            version = data.get("version") if isinstance(data, dict) else "?"
            body += f"<section><h2>Текущий режим: {esc(mode)}</h2><div class='muted'>version {esc(version)} · scope default</div></section>"
            if m_status == 200 and isinstance(modes, dict):
                cards = ""
                for m in modes.get("items", []):
                    cons = "".join(f"<li>{esc(c)}</li>" for c in m.get("consequences", []))
                    cards += f"<section><h2>{esc(m.get('title'))} <span class='badge'>{esc(m.get('id'))}</span></h2><ul>{cons}</ul></section>"
                body += cards
                checkboxes = "".join(f"<label><input type='checkbox' name='ack' value='{esc(w)}' style='width:auto'> {esc(w)}</label>" for w in ["AI_REVIEW_AUTONOMY", "AI_REVIEW_SAMPLE_AUDIT", "AI_REVIEW_ANOMALY_ROLLBACK", "FULL_SECURITY_AI_DISABLED", "FULL_SECURITY_APPROVAL_FRICTION"])
                body += f'<section><h2>Изменить режим</h2><p class="muted">Опасные режимы требуют явного подтверждения последствий. AI_REVIEW дополнительно требует свежий step-up.</p><form method="post" action="/automation"><input type="hidden" name="expected_version" value="{esc(version)}"><label>Режим</label><select name="target"><option>REVIEW</option><option>AI_REVIEW</option><option>FULL_SECURITY</option></select><label>Причина</label><input name="reason" required maxlength="2000">{checkboxes}<button>Применить</button></form></section>'
        return render("Автоматизация", s["principal"], body, active="automation")

    @app.get("/settings", response_class=HTMLResponse)
    def settings_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/inference/status", s["access_token"])
        if status == 401: return login_redirect()
        body = "<h1>Настройки AI Gateway</h1>"
        if status != 200:
            body += _error_box(status, data)
        else:
            enabled = bool(data.get("enabled"))
            badge = "ВКЛЮЧЁН" if enabled else "ОТКЛЮЧЁН"
            color = "#b91c1c" if not enabled else "#047857"
            body += f"<section><h2>Статус: <span style='color:{color}'>{badge}</span></h2><p>{esc(data.get('notice'))}</p><p class='muted'>mode: {esc(data.get('mode'))} · text: {esc(data.get('capabilities', {}).get('text'))} · vision: {esc(data.get('capabilities', {}).get('vision'))} · embeddings: {esc(data.get('capabilities', {}).get('embeddings'))}</p></section>"
            emb_status, emb = brain.request("GET", "/v1/embeddings/status", s["access_token"])
            if emb_status == 200 and isinstance(emb, dict):
                body += f"<section><h2>Embeddings / pgvector</h2><p class='muted'>enabled: {esc(emb.get('enabled'))} · provider: {esc(emb.get('provider'))} · dimensions: {esc(emb.get('dimensions'))} · pgvector available: {esc(emb.get('pgvector_available'))}</p><p class='muted'>{esc(emb.get('notice'))}</p></section>"
            elif emb_status not in (200, 401):
                body += _error_box(emb_status, emb)
            body += "<section><h2>Будущее подключение Qwen4-35B-A3B / Mac Mini</h2><p class='muted'>Контракт: OpenAI-compatible local endpoint, включается только явным INFERENCE_ENABLED=true. Адреса основного компьютера и Mac Mini задаются через переменные окружения и не хранятся в портале. Пока inference отключён, AI-зависимые процессы остаются в ручном режиме, а недоступный анализ отображается как unavailable, не подменяясь выдуманным результатом.</p><p class='muted'>Переменные: AUTERRA_BRAIN_INFERENCE_ENABLED, AUTERRA_BRAIN_LOCAL_INFERENCE_URL, AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL, AUTERRA_INFERENCE_MAC_MINI_URL, AUTERRA_INFERENCE_MAC_MINI_MODEL (см. infra/brain/inference.env.example).</p></section>"
        return render("Настройки", s["principal"], body, active="settings")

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

    @app.get("/integrations", response_class=HTMLResponse)
    def integrations_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        status, data = brain.request("GET", "/v1/integrations/status", s["access_token"])
        if status == 401: return login_redirect()
        body = "<h1>Интеграции и состояние подключения</h1><p class='muted'>Показаны только фактические настройки Brain; секреты и URL не раскрываются. NOT_CONFIGURED означает блокер, а не рабочий адаптер.</p>"
        if status != 200:
            body += _error_box(status, data)
        else:
            colors = {"CONNECTED": "#047857", "CONFIGURED": "#047857", "ENABLED": "#047857", "DISABLED": "#b91c1c", "NOT_CONFIGURED": "#b45309"}
            rows = "".join(f"<tr><td><b>{esc(i.get('id'))}</b></td><td><span class='badge' style='color:{colors.get(i.get('status'), '#334155')}'>{esc(i.get('status'))}</span></td><td>{esc(i.get('detail'))}</td></tr>" for i in data.get("items", []))
            body += f"<section><table><tr><th>Интеграция</th><th>Статус</th><th>Детали</th></tr>{rows}</table></section>"
            if data.get("vision_gateway"):
                body += f"<p class='muted'>Vision Gateway: {esc(data.get('vision_gateway'))} (см. /cameras).</p>"
        return render("Интеграции", s["principal"], body, active="integrations")

    @app.get("/n8n", response_class=HTMLResponse)
    def n8n_page(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        principal = s["principal"]
        if not any(role in {"TRUSTED_ADMIN", "CEO", "AI_OPERATOR"} for role in (principal.get("roles") or [])):
            return render("n8n", principal, "<h1>n8n monitor</h1>" + _error_box(403, {"error": {"code": "FORBIDDEN", "message": "n8n monitor is restricted to CEO/AI_OPERATOR/TRUSTED_ADMIN"}}), active="n8n", status_code=403)
        launcher = app.state.n8n_launcher
        native_cookies = {}
        if launcher is not None:
            try:
                native_cookies = launcher.login_cookies()
            except Exception:
                native_cookies = {}
        if native_cookies:
            native_url = esc(getattr(launcher, "base_url", "http://127.0.0.1:5678").rstrip("/") + "/")
            native_html = f"<section><h2>Нативный n8n UI</h2><p class='muted'>Открывается без отдельного входа: Portal уже проверил вашу сессию и выдал n8n session-cookie. Автоматизации, workflow, executions и credentials редактируются в штатном интерфейсе n8n.</p><p><a class='link' href='/n8n/launch' target='_blank' rel='noopener'>Открыть нативный n8n в новой вкладке</a></p><iframe title='AUTERRA n8n native UI' src='{native_url}' style='width:100%;height:78vh;border:1px solid #cbd5e1;border-radius:10px;background:#fff'></iframe></section>"
        else:
            native_html = "<section class='error'><b>Нативный n8n UI недоступен</b><div class='muted'>Блокировано: не удалось выполнить локальный single-auth вход в n8n. Проверьте, что n8n запущен на 127.0.0.1:5678 и выполнена настройка data\\n8n-owner.json.</div></section>"
        body = "<h1>n8n automation</h1><p class='muted'>Нативный интерфейс n8n — рабочее место автоматизаций. Ниже дополнительно показан read-only снимок из PostgreSQL n8n.</p>" + native_html
        monitor = app.state.n8n_monitor
        if monitor is None:
            body += "<section class='error'><b>n8n monitor не настроен</b><div class='muted'>Блокировано: задайте AUTERRA_N8N_DATABASE_URL (read-only мониторинг).</div></section>"
        else:
            try:
                data = monitor.snapshot(limit=25)
            except Exception:
                body += _error_box(503, {"error": {"code": "N8N_UNAVAILABLE", "message": "n8n database unavailable"}})
            else:
                exec_rows = "".join(f"<tr><td>{esc(e.get('id'))}</td><td><span class='badge'>{esc(e.get('status'))}</span></td><td>{esc(e.get('mode'))}</td><td>{esc(e.get('workflow_id'))}</td><td>{esc(e.get('started_at'))}</td><td>{esc(e.get('stopped_at'))}</td></tr>" for e in data.get("executions", []))
                wf_rows = "".join(f"<tr><td>{esc(w.get('id'))}</td><td>{esc(w.get('name'))}</td><td>{'active' if w.get('active') else 'inactive'}</td></tr>" for w in data.get("workflows", []))
                body += f"<section><h2>Executions</h2><table><tr><th>ID</th><th>Status</th><th>Mode</th><th>Workflow</th><th>Started</th><th>Stopped</th></tr>{exec_rows or '<tr><td colspan=6>Запусков пока нет</td></tr>'}</table></section>"
                body += f"<section><h2>Workflows</h2><table><tr><th>ID</th><th>Name</th><th>State</th></tr>{wf_rows or '<tr><td colspan=3>Workflow пока нет</td></tr>'}</table></section>"
        response = render("n8n", principal, body, active="n8n")
        for name, value in native_cookies.items():
            response.set_cookie(name, value, path="/", httponly=True, samesite="lax", secure=config.cookie_secure)
        return response

    @app.get("/n8n/launch")
    def n8n_native_launch(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        principal = s["principal"]
        if not any(role in {"TRUSTED_ADMIN", "CEO", "AI_OPERATOR"} for role in (principal.get("roles") or [])):
            return render("n8n", principal, "<h1>n8n</h1>" + _error_box(403, {"error": {"code": "FORBIDDEN", "message": "n8n UI is restricted to CEO/AI_OPERATOR/TRUSTED_ADMIN"}}), active="n8n", status_code=403)
        launcher = app.state.n8n_launcher
        if launcher is None:
            return render("n8n", principal, "<h1>n8n</h1>" + _error_box(503, {"error": {"code": "N8N_LAUNCH_UNAVAILABLE", "message": "n8n single-auth launcher is not configured"}}), active="n8n", status_code=503)
        try:
            cookies = launcher.login_cookies()
        except Exception:
            return render("n8n", principal, "<h1>n8n</h1>" + _error_box(503, {"error": {"code": "N8N_UNAVAILABLE", "message": "n8n native UI login unavailable"}}), active="n8n", status_code=503)
        target = getattr(launcher, "base_url", "http://127.0.0.1:5678").rstrip("/") + "/"
        response = RedirectResponse(target, status_code=303)
        for name, value in cookies.items():
            response.set_cookie(name, value, path="/", httponly=True, samesite="lax", secure=config.cookie_secure)
        return response

    @app.post("/automation")
    async def change_automation(request: Request) -> Response:
        s = session(request)
        if not s: return login_redirect()
        form = await _form(request)
        raw = (await request.body()).decode("utf-8", errors="replace")
        acks = parse_qs(raw).get("ack", [])
        try:
            version = int(form.get("expected_version", "0"))
        except ValueError:
            version = -1
        status, data = brain.request("POST", "/v1/automation/settings/default", s["access_token"], json={"target": form.get("target", ""), "expected_version": version, "acknowledgements": acks, "reason": form.get("reason", "")})
        if status == 200: return RedirectResponse("/automation", status_code=303)
        return render("Ошибка режима", s["principal"], "<h1>Автоматизация</h1>" + _error_box(status, data) + "<p><a class='link' href='/automation'>Назад</a></p>", active="automation", status_code=status if status >= 400 else 502)

    return app
