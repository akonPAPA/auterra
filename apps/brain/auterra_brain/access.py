"""Roles & permissions: scope matrix and user role assignments through Keycloak Admin (ADR-0001).

The role catalog itself is code (roles.py) and is never edited from the UI. Only user ↔ role
assignments change, always server-side with roles.manage + fresh step-up, a mandatory reason and
audit. Nobody changes their own roles, the last TRUSTED_ADMIN cannot be removed, and privileged
grants need an independent second approver (two-person rule). Keycloak is called outside DB
transactions; upstream errors are never surfaced.
"""
from __future__ import annotations

from datetime import datetime, timedelta
import time
from typing import Any, Callable

import httpx

from .audit import AuditService
from .db import Database
from .errors import Conflict, Forbidden, NotFound, Unavailable, ValidationFailure
from .pagination import clamp_limit, decode_cursor, encode_cursor, page
from .roles import ROLE_CATALOG
from .security import AuthContext
from .util import from_iso, new_id, now_utc, to_iso

PRIVILEGED_ROLES = frozenset({"TRUSTED_ADMIN", "SECURITY", "CEO"})
REQUEST_TTL = timedelta(hours=72)

ROLE_TITLES_RU = {
    "TRUSTED_ADMIN": "Администратор платформы", "CEO": "Собственник / CEO", "DEPARTMENT_HEAD": "Руководитель отдела", "SECURITY": "Безопасность",
    "AI_OPERATOR": "AI-оператор", "ACCOUNTANT": "Бухгалтерия", "HR": "Персонал", "SALES": "Продажи", "WAREHOUSE": "Склад",
    "MARKETING": "Маркетинг", "SUPPORT": "Поддержка", "EMPLOYEE": "Сотрудник",
}
SCOPE_CATALOG: dict[str, tuple[str, str]] = {
    "brain.run": ("Агенты", "Запуск агентов"), "brain.execute": ("Агенты", "Выполнение инструментов агентом"),
    "brain.tools.invoke": ("Агенты", "Вызов инструментов"), "brain.chat.read": ("Агенты", "Чтение чатов с агентами"),
    "brain.chat.write": ("Агенты", "Сообщения агентам"),
    "brain.tasks.read": ("Задачи", "Свои и назначенные задачи"), "brain.tasks.write": ("Задачи", "Создание и изменение задач"),
    "brain.tasks.assign": ("Задачи", "Назначение исполнителей"), "brain.tasks.read_all": ("Задачи", "Все задачи организации"),
    "brain.tasks.write_all": ("Задачи", "Изменение любых задач"),
    "crm.read": ("CRM", "Просмотр лидов, клиентов и сделок"), "crm.write": ("CRM", "Создание и изменение лидов, клиентов и сделок"),
    "memory.read": ("Знания и документы", "Чтение базы знаний"), "memory.write": ("Знания и документы", "Добавление знаний"),
    "memory.publish": ("Знания и документы", "Публикация знаний"), "memory.review": ("Знания и документы", "Проверка знаний"),
    "memory.admin": ("Знания и документы", "Администрирование знаний"), "memory.manage": ("Знания и документы", "Память сотрудников своего отдела"),
    "documents.read": ("Знания и документы", "Чтение документов"),
    "documents.write": ("Знания и документы", "Загрузка документов"), "documents.review": ("Знания и документы", "Проверка карантина"),
    "documents.publish": ("Знания и документы", "Публикация документов"),
    "brain.approve": ("Согласования", "Согласование действий"), "brain.approve.high": ("Согласования", "Согласование высокого риска"),
    "brain.automation.read": ("Автоматизация", "Просмотр автоматизаций"), "brain.automation.manage": ("Автоматизация", "Режимы автономности"),
    "automation.studio": ("Автоматизация", "Вход в AUTERRA Studio"), "automation.manage": ("Автоматизация", "Включение и запуск сценариев"),
    "studio.secrets.execute": ("Автоматизация", "Чтение секретов AUTERRA Studio сценариями"),
    "analytics.read": ("Аналитика", "Просмотр KPI и отчётов"), "analytics.write": ("Аналитика", "Запись бизнес-метрик"),
    "dashboards.manage": ("Аналитика", "Шаблоны дашбордов ролей"),
    "erp.reserve": ("Интеграции", "Резервирование в ERP"), "integrations.manage": ("Интеграции", "Управление интеграциями"),
    "audit.read": ("Администрирование", "Журнал аудита"), "roles.read": ("Администрирование", "Просмотр ролей"),
    "roles.manage": ("Администрирование", "Назначение ролей"), "brain.admin": ("Администрирование", "Администрирование платформы"),
}
CATEGORIES = ("Агенты", "Задачи", "CRM", "Знания и документы", "Согласования", "Автоматизация", "Аналитика", "Интеграции", "Администрирование")


class KeycloakAdminClient:
    def __init__(self, base_url: str, realm: str, client_id: str, client_secret: str, *, transport: httpx.BaseTransport | None = None,
                 timeout: float = 10.0, clock: Callable[[], float] = time.monotonic):
        self.base, self.realm, self.client_id, self.client_secret = base_url.rstrip("/"), realm, client_id, client_secret
        self.transport, self.timeout, self.clock = transport, timeout, clock
        self._token: tuple[str, float] | None = None

    def _send(self, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                return client.request(method, url, **kwargs)
        except httpx.HTTPError:
            raise Unavailable("Identity provider is unavailable") from None

    def _access_token(self) -> str:
        if self._token and self._token[1] > self.clock():
            return self._token[0]
        r = self._send("POST", f"{self.base}/realms/{self.realm}/protocol/openid-connect/token",
                       data={"grant_type": "client_credentials", "client_id": self.client_id, "client_secret": self.client_secret})
        if r.status_code != 200:
            raise Unavailable("Identity provider rejected Brain credentials")
        body = r.json()
        self._token = (str(body["access_token"]), self.clock() + max(10, int(body.get("expires_in", 60)) - 30))
        return self._token[0]

    def call(self, method: str, path: str, *, params: dict | None = None, json: Any = None) -> Any:
        r = self._send(method, f"{self.base}/admin/realms/{self.realm}{path}", params=params, json=json,
                       headers={"Authorization": f"Bearer {self._access_token()}", "Accept": "application/json"})
        if r.status_code == 404:
            raise NotFound("User or role not found")
        if r.status_code >= 400:
            raise Unavailable("Identity provider rejected the request", details={"upstream_status": r.status_code})
        return r.json() if r.content else None

    def list_users(self, *, first: int, max_results: int, search: str | None) -> list[dict]:
        params = {"first": first, "max": max_results, "briefRepresentation": "true"}
        if search:
            params["search"] = search
        return self.call("GET", "/users", params=params) or []

    def user(self, user_id: str) -> dict:
        return self.call("GET", f"/users/{user_id}")

    def user_roles(self, user_id: str) -> list[str]:
        return [str(r.get("name")) for r in self.call("GET", f"/users/{user_id}/role-mappings/realm") or []]

    def role_member_count(self, role: str, *, at_most: int) -> int:
        return len(self.call("GET", f"/roles/{role}/users", params={"first": 0, "max": at_most, "briefRepresentation": "true"}) or [])

    def set_role(self, user_id: str, role: str, present: bool) -> None:
        rep = self.call("GET", f"/roles/{role}")
        self.call("POST" if present else "DELETE", f"/users/{user_id}/role-mappings/realm", json=[{"id": rep["id"], "name": rep["name"]}])


class AccessService:
    def __init__(self, db: Database, audit: AuditService, client: KeycloakAdminClient | None, *, tenant_id: str, clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.client, self.tenant_id, self.clock = db, audit, client, tenant_id, clock

    def _idp(self, ctx: AuthContext) -> KeycloakAdminClient:
        if self.client is None or ctx.principal.tenant_id != self.tenant_id:
            raise Unavailable("Identity administration is not configured for this organization")
        return self.client

    def matrix(self, ctx: AuthContext) -> dict:
        ctx.require("roles.read")
        roles = [{"id": r.id, "title": ROLE_TITLES_RU.get(r.id, r.title), "description": r.description, "privileged": r.id in PRIVILEGED_ROLES,
                  "scopes": sorted(r.scopes)} for r in ROLE_CATALOG.values()]
        scopes = [{"id": s, "category": c, "label": label} for s, (c, label) in SCOPE_CATALOG.items()]
        return {"roles": roles, "scopes": scopes, "categories": list(CATEGORIES)}

    @staticmethod
    def _user(u: dict, roles: list[str]) -> dict:
        name = " ".join(x for x in (u.get("firstName"), u.get("lastName")) if x) or None
        return {"id": str(u.get("id")), "username": str(u.get("username") or ""), "name": name, "email": u.get("email"),
                "enabled": bool(u.get("enabled", True)), "roles": sorted(r for r in roles if r in ROLE_CATALOG)}

    def page_assignments(self, ctx: AuthContext, *, q: str | None = None, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("roles.read")
        size = min(clamp_limit(limit), 50)
        offset = (decode_cursor(cursor, 1, (int,)) or (0,))[0]
        if offset < 0 or (q and len(q) > 100):
            raise ValidationFailure("invalid search")
        idp = self._idp(ctx)
        users = idp.list_users(first=offset, max_results=size + 1, search=(q or "").strip() or None)
        # Bounded fan-out: at most `size` role lookups per page.
        items = [self._user(u, idp.user_roles(str(u["id"]))) for u in users[:size]]
        return {"items": items, "next_cursor": encode_cursor(offset + size) if len(users) > size else None}

    def change(self, ctx: AuthContext, user_id: str, role: str, grant: bool, reason: str) -> dict:
        ctx.require_step_up("roles.manage")
        if role not in ROLE_CATALOG:
            raise ValidationFailure("Unknown role")
        if not reason or not reason.strip():
            raise ValidationFailure("reason is required")
        if user_id == ctx.principal.id:
            raise Forbidden("You cannot change your own roles")
        idp = self._idp(ctx)
        user = self._user(idp.user(user_id), idp.user_roles(user_id))
        if grant == (role in user["roles"]):
            raise Conflict("User already has this role" if grant else "User does not have this role")
        if not grant and role == "TRUSTED_ADMIN" and idp.role_member_count("TRUSTED_ADMIN", at_most=2) <= 1:
            raise Conflict("The last platform administrator cannot be removed")
        action = "GRANT" if grant else "REVOKE"
        now = to_iso(self.clock())
        if grant and role in PRIVILEGED_ROLES:
            request_id = new_id("rcr")
            with self.db.tx() as conn:
                dup = conn.execute("SELECT id FROM role_change_requests WHERE tenant_id=? AND target_user_id=? AND role=? AND status='PENDING'", (ctx.principal.tenant_id, user_id, role)).fetchone()
                if dup is not None:
                    raise Conflict("An approval request for this grant is already pending")
                self._insert(conn, request_id, ctx, user, role, action, "PENDING", reason.strip(), now)
            self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "roles.grant.requested", "SUCCESS", resource_type="user", resource_id=user_id, detail={"role": role, "request_id": request_id})
            return {"status": "PENDING_APPROVAL", "request": self.get_request(ctx, request_id)}
        idp.set_role(user_id, role, grant)
        request_id = new_id("rcr")
        with self.db.tx() as conn:
            self._insert(conn, request_id, ctx, user, role, action, "APPLIED", reason.strip(), now, decided_by=ctx.principal.id)
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, f"roles.{action.lower()}", "SUCCESS", resource_type="user", resource_id=user_id, detail={"role": role, "request_id": request_id})
        return {"status": "APPLIED", "request": self.get_request(ctx, request_id)}

    @staticmethod
    def _insert(conn, request_id: str, ctx: AuthContext, user: dict, role: str, action: str, status: str, reason: str, now: str, decided_by: str | None = None) -> None:
        conn.execute("INSERT INTO role_change_requests (id,tenant_id,target_user_id,target_label,role,action,status,reason,requested_by,decided_by,created_at,decided_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                     (request_id, ctx.principal.tenant_id, user["id"], user["username"][:200], role, action, status, reason[:2000], ctx.principal.id, decided_by, now, now if decided_by else None, now))

    def get_request(self, ctx: AuthContext, request_id: str) -> dict:
        ctx.require("roles.read")
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM role_change_requests WHERE id=? AND tenant_id=?", (request_id, ctx.principal.tenant_id)).fetchone()
        if row is None:
            raise NotFound("Request not found")
        return dict(row)

    def page_requests(self, ctx: AuthContext, *, status: str | None = None, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("roles.read")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        sql, params = "SELECT * FROM role_change_requests WHERE tenant_id=?", [ctx.principal.tenant_id]
        if status:
            if status not in ("PENDING", "APPROVED", "APPLIED", "REJECTED", "FAILED"):
                raise ValidationFailure("Unknown request status")
            sql, params = sql + " AND status=?", params + [status]
        if after:
            sql, params = sql + " AND (created_at<? OR (created_at=? AND id<?))", params + [after[0], after[0], after[1]]
        with self.db.read() as conn:
            rows = [dict(r) for r in conn.execute(sql + " ORDER BY created_at DESC, id DESC LIMIT ?", (*params, size + 1)).fetchall()]
        return page(rows, size, lambda r: (r["created_at"], r["id"]))

    def decide(self, ctx: AuthContext, request_id: str, approve: bool, reason: str) -> dict:
        ctx.require_step_up("roles.manage")
        req = self.get_request(ctx, request_id)
        if req["status"] != "PENDING":
            raise Conflict("Request is not pending")
        if req["requested_by"] == ctx.principal.id:
            raise Forbidden("Independent approval is required: the requester cannot decide")
        if req["target_user_id"] == ctx.principal.id:
            raise Forbidden("You cannot decide on your own role change")
        if approve and from_iso(req["created_at"]) + REQUEST_TTL < self.clock():
            raise Conflict("Request has expired; create a new one")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            claimed = conn.execute("UPDATE role_change_requests SET status=?, decided_by=?, decision_reason=?, decided_at=?, updated_at=? WHERE id=? AND tenant_id=? AND status='PENDING'",
                                   ("APPROVED" if approve else "REJECTED", ctx.principal.id, (reason or "").strip()[:2000], now, now, request_id, ctx.principal.tenant_id)).rowcount
        if claimed != 1:
            raise Conflict("Request was decided concurrently")
        outcome = "REJECTED"
        if approve:
            try:
                self._idp(ctx).set_role(req["target_user_id"], req["role"], req["action"] == "GRANT")
                outcome = "APPLIED"
            except Exception:
                outcome = "FAILED"
            with self.db.tx() as conn:
                conn.execute("UPDATE role_change_requests SET status=?, updated_at=? WHERE id=?", (outcome, to_iso(self.clock()), request_id))
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, f"roles.request.{outcome.lower()}", "SUCCESS" if outcome != "FAILED" else "FAILED",
                          resource_type="user", resource_id=req["target_user_id"], detail={"role": req["role"], "request_id": request_id, "requested_by": req["requested_by"]})
        if outcome == "FAILED":
            raise Unavailable("Identity provider did not apply the approved change; the request is marked FAILED")
        return self.get_request(ctx, request_id)
