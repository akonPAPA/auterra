"""Role dashboards: widget registry, layouts, typed KPI definitions and targets.

Widgets and KPIs are code-defined (no user-supplied SQL). Every widget declares the scope it needs;
layouts are validated against it on save and filtered on read, and widget data re-checks the scope
and applies the same row-level ACL as the underlying services. Business KPIs are NO_DATA (null),
never invented zero, when there are no verified facts.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import json
import re
from typing import Any, Callable

from .analytics import REFUND_EVENTS, REVENUE_EVENTS
from .audit import AuditService
from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .registry import AgentRegistry
from .roles import ROLE_CATALOG
from .security import AuthContext
from .tasks import visibility_clause
from .util import canonical_json, from_iso, now_utc, to_iso


@dataclass(frozen=True)
class Widget:
    id: str
    title: str
    category: str
    scope: str
    size: tuple[int, int]
    description: str


WIDGETS: dict[str, Widget] = {w.id: w for w in (
    Widget("attention", "Требуют внимания", "Обзор", "brain.tasks.read", (2, 1), "Просрочки, блокировки, согласования, сбои"),
    Widget("kpi_cards", "Показатели KPI", "Аналитика", "analytics.read", (4, 1), "KPI периода с целями и динамикой"),
    Widget("my_tasks", "Мои задачи", "Задачи", "brain.tasks.read", (2, 2), "Назначенные мне задачи по сроку"),
    Widget("team_tasks", "Задачи команды", "Задачи", "brain.tasks.read_all", (2, 2), "Статусы, просрочки и загрузка исполнителей"),
    Widget("revenue_by_channel", "Выручка по каналам", "Аналитика", "analytics.read", (2, 2), "Подтверждённые продажи за 30 дней"),
    Widget("approvals_pending", "Ожидают согласования", "Согласования", "brain.approve", (2, 1), "Открытые согласования действий агентов"),
    Widget("agents_activity", "Активность AI-сотрудников", "Агенты", "brain.chat.read", (2, 2), "Запуски агентов за 24 часа"),
    Widget("automation_health", "Автоматизации", "Автоматизация", "brain.automation.read", (2, 1), "Состояние движка сценариев"),
    Widget("audit_feed", "Лента аудита", "Безопасность", "audit.read", (2, 2), "Последние события журнала"),
    Widget("role_requests", "Заявки на роли", "Безопасность", "roles.read", (2, 1), "Ожидающие подтверждения назначения"),
)}

ROLE_PRIORITY = ("TRUSTED_ADMIN", "CEO", "SECURITY", "DEPARTMENT_HEAD", "AI_OPERATOR", "ACCOUNTANT", "HR", "SALES", "WAREHOUSE", "MARKETING", "SUPPORT", "EMPLOYEE")
_EMPLOYEE_DEFAULT = ("my_tasks", "attention", "agents_activity")
ROLE_DEFAULTS: dict[str, tuple[str, ...]] = {
    "TRUSTED_ADMIN": ("attention", "kpi_cards", "automation_health", "role_requests", "audit_feed", "agents_activity"),
    "CEO": ("kpi_cards", "attention", "revenue_by_channel", "team_tasks", "approvals_pending", "agents_activity"),
    "DEPARTMENT_HEAD": ("attention", "kpi_cards", "team_tasks", "approvals_pending", "my_tasks"),
    "SECURITY": ("attention", "audit_feed", "approvals_pending", "role_requests", "automation_health"),
    "AI_OPERATOR": ("automation_health", "agents_activity", "attention", "my_tasks"),
    "ACCOUNTANT": ("kpi_cards", "revenue_by_channel", "approvals_pending", "my_tasks"),
    "HR": ("team_tasks", "role_requests", "approvals_pending", "my_tasks"),
}

PERIODS = {"day": 1, "week": 7, "month": 30}


@dataclass(frozen=True)
class Kpi:
    id: str
    title: str
    unit: str  # count | percent | hours | money
    direction: str  # up | down: which way is better
    description: str


KPIS: dict[str, Kpi] = {k.id: k for k in (
    Kpi("tasks_completed", "Выполнено задач", "count", "up", "Задачи, переведённые в DONE за период"),
    Kpi("tasks_overdue", "Просроченные задачи", "count", "down", "Открытые задачи с истёкшим сроком (на конец периода)"),
    Kpi("task_cycle_hours", "Время выполнения, ч", "hours", "down", "Среднее время от создания до DONE"),
    Kpi("agent_success_rate", "Успешность агентов", "percent", "up", "Доля успешных завершённых запусков"),
    Kpi("approvals_pending", "Открытые согласования", "count", "down", "Согласования в ожидании (текущее значение)"),
    Kpi("revenue", "Выручка", "money", "up", "Подтверждённые продажи минус возвраты; не бухгалтерский P&L"),
)}

_INSTANCE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
MAX_WIDGETS = 24


def primary_role(roles: tuple[str, ...]) -> str:
    return next((r for r in ROLE_PRIORITY if r in roles), "EMPLOYEE")


def default_layout(role: str) -> list[dict]:
    return [{"id": f"{w}-1", "widget": w, "w": WIDGETS[w].size[0], "h": WIDGETS[w].size[1], "options": {}} for w in ROLE_DEFAULTS.get(role, _EMPLOYEE_DEFAULT)]


class DashboardService:
    def __init__(self, db: Database, audit: AuditService, agents: AgentRegistry, *, clock: Callable[[], datetime] = now_utc,
                 automation_health: Callable[[AuthContext], dict] | None = None):
        self.db, self.audit, self.agents, self.clock, self.automation_health = db, audit, agents, clock, automation_health

    # ---- catalog & layouts -------------------------------------------------------------------
    def catalog(self, ctx: AuthContext) -> dict:
        ctx.require("brain.run")
        return {"items": [{"id": w.id, "title": w.title, "category": w.category, "w": w.size[0], "h": w.size[1], "description": w.description}
                          for w in WIDGETS.values() if ctx.principal.has(w.scope)], "periods": list(PERIODS)}

    @staticmethod
    def _validate(layout: Any, allowed: Callable[[Widget], bool]) -> list[dict]:
        if not isinstance(layout, list) or len(layout) > MAX_WIDGETS:
            raise ValidationFailure(f"layout must be a list of at most {MAX_WIDGETS} widgets")
        seen, result = set(), []
        for item in layout:
            if not isinstance(item, dict):
                raise ValidationFailure("widget entry must be an object")
            widget = WIDGETS.get(str(item.get("widget")))
            if widget is None:
                raise ValidationFailure("Unknown widget")
            if not allowed(widget):
                raise Forbidden(f"Widget {widget.id} is not available for this role")
            iid, w, h, options = item.get("id"), item.get("w", widget.size[0]), item.get("h", widget.size[1]), item.get("options") or {}
            if not isinstance(iid, str) or not _INSTANCE.match(iid) or iid in seen:
                raise ValidationFailure("widget id must be unique [A-Za-z0-9_-]{1,40}")
            if not (isinstance(w, int) and 1 <= w <= 4 and isinstance(h, int) and 1 <= h <= 3):
                raise ValidationFailure("w must be 1..4 and h 1..3")
            if not isinstance(options, dict) or len(canonical_json(options)) > 2000:
                raise ValidationFailure("options must be a small object")
            if "period" in options and options["period"] not in PERIODS:
                raise ValidationFailure("Unknown period")
            seen.add(iid)
            result.append({"id": iid, "widget": widget.id, "w": w, "h": h, "options": options})
        return result

    def _template(self, conn, tenant: str, role: str) -> tuple[list[dict], str]:
        row = conn.execute("SELECT layout_json FROM dashboard_templates WHERE tenant_id=? AND role=?", (tenant, role)).fetchone()
        return (json.loads(row["layout_json"]), "TENANT_TEMPLATE") if row else (default_layout(role), "DEFAULT")

    def my_dashboard(self, ctx: AuthContext) -> dict:
        ctx.require("brain.run")
        p = ctx.principal
        role = primary_role(p.roles)
        with self.db.read() as conn:
            row = conn.execute("SELECT layout_json, version, updated_at FROM dashboard_layouts WHERE tenant_id=? AND user_id=?", (p.tenant_id, p.id)).fetchone()
            layout, source = (json.loads(row["layout_json"]), "USER") if row else self._template(conn, p.tenant_id, role)
        visible = [i for i in layout if i.get("widget") in WIDGETS and p.has(WIDGETS[i["widget"]].scope)]
        return {"role": role, "source": source, "version": row["version"] if row else 0, "updated_at": row["updated_at"] if row else None, "layout": visible}

    def save_my(self, ctx: AuthContext, layout: Any, expected_version: int) -> dict:
        ctx.require("brain.run")
        p = ctx.principal
        clean = self._validate(layout, lambda w: p.has(w.scope))
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT version FROM dashboard_layouts WHERE tenant_id=? AND user_id=?", (p.tenant_id, p.id)).fetchone()
            current = row["version"] if row else 0
            if current != expected_version:
                raise Conflict("Dashboard was changed in another tab; reload and retry")
            if row:
                conn.execute("UPDATE dashboard_layouts SET layout_json=?, version=version+1, updated_at=? WHERE tenant_id=? AND user_id=? AND version=?",
                             (canonical_json(clean), now, p.tenant_id, p.id, expected_version))
            else:
                conn.execute("INSERT INTO dashboard_layouts (tenant_id,user_id,layout_json,version,updated_at) VALUES (?,?,?,?,?)", (p.tenant_id, p.id, canonical_json(clean), 1, now))
        return self.my_dashboard(ctx)

    def reset_my(self, ctx: AuthContext) -> dict:
        ctx.require("brain.run")
        with self.db.tx() as conn:
            conn.execute("DELETE FROM dashboard_layouts WHERE tenant_id=? AND user_id=?", (ctx.principal.tenant_id, ctx.principal.id))
        return self.my_dashboard(ctx)

    def templates(self, ctx: AuthContext) -> dict:
        ctx.require("dashboards.manage")
        with self.db.read() as conn:
            items = []
            for role in ROLE_PRIORITY:
                layout, source = self._template(conn, ctx.principal.tenant_id, role)
                available = [w.id for w in WIDGETS.values() if w.scope in ROLE_CATALOG[role].scopes]
                items.append({"role": role, "source": source, "layout": layout, "available": available})
        return {"items": items}

    def save_template(self, ctx: AuthContext, role: str, layout: Any) -> dict:
        ctx.require("dashboards.manage")
        if role not in ROLE_CATALOG:
            raise ValidationFailure("Unknown role")
        clean = self._validate(layout, lambda w: w.scope in ROLE_CATALOG[role].scopes)
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            conn.execute("DELETE FROM dashboard_templates WHERE tenant_id=? AND role=?", (ctx.principal.tenant_id, role))
            conn.execute("INSERT INTO dashboard_templates (tenant_id,role,layout_json,updated_by,updated_at) VALUES (?,?,?,?,?)", (ctx.principal.tenant_id, role, canonical_json(clean), ctx.principal.id, now))
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "dashboards.template.saved", "SUCCESS", resource_type="dashboard_template", resource_id=role, detail={"widgets": [i["widget"] for i in clean]})
        return {"role": role, "source": "TENANT_TEMPLATE", "layout": clean}

    # ---- KPI -----------------------------------------------------------------------------------
    def kpi_definitions(self, ctx: AuthContext) -> dict:
        ctx.require("analytics.read")
        return {"items": [k.__dict__ for k in KPIS.values()], "periods": list(PERIODS)}

    def _kpi(self, conn, tenant: str, kpi_id: str, since: datetime, until: datetime) -> tuple[float | None, str | None]:
        s, u = to_iso(since), to_iso(until)
        if kpi_id == "tasks_completed":
            return conn.execute("SELECT COUNT(*) FROM tasks WHERE tenant_id=? AND status='DONE' AND updated_at>=? AND updated_at<?", (tenant, s, u)).fetchone()[0], None
        if kpi_id == "tasks_overdue":
            return conn.execute("SELECT COUNT(*) FROM tasks WHERE tenant_id=? AND status NOT IN ('DONE','CANCELLED') AND due_at IS NOT NULL AND due_at<? AND created_at<?", (tenant, u, u)).fetchone()[0], None
        if kpi_id == "task_cycle_hours":
            rows = conn.execute("SELECT created_at, updated_at FROM tasks WHERE tenant_id=? AND status='DONE' AND updated_at>=? AND updated_at<? LIMIT 5000", (tenant, s, u)).fetchall()
            hours = [(from_iso(r["updated_at"]) - from_iso(r["created_at"])).total_seconds() / 3600 for r in rows]
            return (round(sum(hours) / len(hours), 1) if hours else None), None
        if kpi_id == "agent_success_rate":
            rows = conn.execute("SELECT state, COUNT(*) AS n FROM runs WHERE tenant_id=? AND state IN ('SUCCEEDED','FAILED','TIMED_OUT','CANCELLED') AND updated_at>=? AND updated_at<? GROUP BY state", (tenant, s, u)).fetchall()
            total = sum(r["n"] for r in rows)
            ok = sum(r["n"] for r in rows if r["state"] == "SUCCEEDED")
            return (round(100 * ok / total, 1) if total else None), None
        if kpi_id == "approvals_pending":
            return conn.execute("SELECT COUNT(*) FROM approvals WHERE tenant_id=? AND state='PENDING'", (tenant,)).fetchone()[0], None
        if kpi_id == "revenue":
            sums: dict[str, int] = {}
            for r in conn.execute("SELECT event_type, currency, amount_minor FROM metric_events WHERE tenant_id=? AND occurred_at>=? AND occurred_at<? AND amount_minor IS NOT NULL", (tenant, s, u)).fetchall():
                sign = 1 if r["event_type"] in REVENUE_EVENTS else -1 if r["event_type"] in REFUND_EVENTS else 0
                sums[r["currency"]] = sums.get(r["currency"], 0) + sign * abs(int(r["amount_minor"]))
            if not sums:
                return None, None
            currency = max(sums, key=lambda c: abs(sums[c]))
            return sums[currency], currency
        raise NotFound("Unknown KPI")

    def kpi_values(self, ctx: AuthContext, period: str = "week", ids: list[str] | None = None) -> dict:
        ctx.require("analytics.read")
        if period not in PERIODS:
            raise ValidationFailure("Unknown period")
        tenant, now = ctx.principal.tenant_id, self.clock()
        window = timedelta(days=PERIODS[period])
        wanted = [k for k in (ids or list(KPIS)) if k in KPIS]
        items = []
        with self.db.read() as conn:
            targets = {r["kpi_id"]: r["target"] for r in conn.execute("SELECT kpi_id, target FROM kpi_targets WHERE tenant_id=? AND period=?", (tenant, period)).fetchall()}
            for kpi_id in wanted:
                value, currency = self._kpi(conn, tenant, kpi_id, now - window, now)
                previous, _ = self._kpi(conn, tenant, kpi_id, now - 2 * window, now - window)
                target = targets.get(kpi_id)
                attainment = None
                if value is not None and target:
                    attainment = round(100 * (value / target if KPIS[kpi_id].direction == "up" else target / max(value, 1e-9)), 1)
                items.append({**KPIS[kpi_id].__dict__, "status": "OK" if value is not None else "NO_DATA", "value": value, "previous": previous,
                              "currency": currency, "target": target, "attainment": attainment})
        return {"period": period, "generated_at": to_iso(now), "items": items}

    def set_target(self, ctx: AuthContext, kpi_id: str, period: str, target: float | None) -> dict:
        ctx.require("dashboards.manage")
        if kpi_id not in KPIS or period not in PERIODS:
            raise ValidationFailure("Unknown KPI or period")
        if target is not None and (target < 0 or target > 1e15):
            raise ValidationFailure("target must be 0..1e15")
        with self.db.tx() as conn:
            conn.execute("DELETE FROM kpi_targets WHERE tenant_id=? AND kpi_id=? AND period=?", (ctx.principal.tenant_id, kpi_id, period))
            if target is not None:
                conn.execute("INSERT INTO kpi_targets (tenant_id,kpi_id,period,target,updated_by,updated_at) VALUES (?,?,?,?,?,?)",
                             (ctx.principal.tenant_id, kpi_id, period, float(target), ctx.principal.id, to_iso(self.clock())))
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "kpi.target.set", "SUCCESS", resource_type="kpi", resource_id=kpi_id, detail={"period": period, "target": target})
        return {"kpi_id": kpi_id, "period": period, "target": target}

    # ---- widget data ---------------------------------------------------------------------------
    def widget_data(self, ctx: AuthContext, widget_id: str, options: dict) -> dict:
        widget = WIDGETS.get(widget_id)
        if widget is None:
            raise NotFound("Unknown widget")
        ctx.require(widget.scope)
        handler = getattr(self, f"_w_{widget_id}")
        return {"widget": widget_id, "generated_at": to_iso(self.clock()), "data": handler(ctx, options)}

    def _w_attention(self, ctx: AuthContext, options: dict) -> dict:
        p, now = ctx.principal, to_iso(self.clock())
        visible, params = visibility_clause(p)
        items = []
        with self.db.read() as conn:
            items.append({"key": "overdue", "label": "Просроченные задачи", "count": conn.execute(f"SELECT COUNT(*) FROM tasks WHERE {visible} AND status NOT IN ('DONE','CANCELLED') AND due_at IS NOT NULL AND due_at<?", (*params, now)).fetchone()[0], "href": "/tasks?view=overdue"})
            items.append({"key": "blocked", "label": "Заблокированные задачи", "count": conn.execute(f"SELECT COUNT(*) FROM tasks WHERE {visible} AND status='BLOCKED'", params).fetchone()[0], "href": "/tasks?status=BLOCKED"})
            if p.has("brain.approve"):
                items.append({"key": "approvals", "label": "Ожидают согласования", "count": conn.execute("SELECT COUNT(*) FROM approvals WHERE tenant_id=? AND state='PENDING'", (p.tenant_id,)).fetchone()[0], "href": "/approvals"})
            own = "" if p.has("brain.admin") else " AND owner_id=?"
            items.append({"key": "failed_runs", "label": "Сбои агентов за 24 ч", "count": conn.execute(f"SELECT COUNT(*) FROM runs WHERE tenant_id=? AND state IN ('FAILED','TIMED_OUT') AND updated_at>=?{own}",
                          (p.tenant_id, to_iso(self.clock() - timedelta(days=1)), *([] if own == "" else [p.id]))).fetchone()[0], "href": "/agents"})
            if p.has("brain.automation.read"):
                items.append({"key": "quarantined", "label": "Сценарии в карантине", "count": conn.execute("SELECT COUNT(*) FROM automation_templates WHERE tenant_id=? AND status='QUARANTINED'", (p.tenant_id,)).fetchone()[0], "href": "/automation"})
            if p.has("roles.read"):
                items.append({"key": "role_requests", "label": "Заявки на роли", "count": conn.execute("SELECT COUNT(*) FROM role_change_requests WHERE tenant_id=? AND status='PENDING'", (p.tenant_id,)).fetchone()[0], "href": "/roles"})
        return {"items": items, "total": sum(i["count"] for i in items)}

    def _w_kpi_cards(self, ctx: AuthContext, options: dict) -> dict:
        ids = options.get("kpis") if isinstance(options.get("kpis"), list) else None
        return self.kpi_values(ctx, options.get("period", "week"), ids)

    def _task_rows(self, ctx: AuthContext, extra: str, extra_params: tuple, limit: int) -> list[dict]:
        visible, params = visibility_clause(ctx.principal)
        with self.db.read() as conn:
            return [dict(r) for r in conn.execute(f"SELECT id,title,status,priority,due_at,assignee_id,updated_at FROM tasks WHERE {visible} {extra} LIMIT ?", (*params, *extra_params, limit)).fetchall()]

    def _w_my_tasks(self, ctx: AuthContext, options: dict) -> dict:
        p = ctx.principal
        with self.db.read() as conn:
            counts = {r["status"]: r["n"] for r in conn.execute("SELECT status, COUNT(*) AS n FROM tasks WHERE tenant_id=? AND assignee_id=? GROUP BY status", (p.tenant_id, p.id)).fetchall()}
        top = self._task_rows(ctx, "AND assignee_id=? AND status NOT IN ('DONE','CANCELLED') ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at, updated_at DESC", (p.id,), 8)
        return {"by_status": counts, "items": top, "now": to_iso(self.clock())}

    def _w_team_tasks(self, ctx: AuthContext, options: dict) -> dict:
        visible, params = visibility_clause(ctx.principal)
        with self.db.read() as conn:
            counts = {r["status"]: r["n"] for r in conn.execute(f"SELECT status, COUNT(*) AS n FROM tasks WHERE {visible} GROUP BY status", params).fetchall()}
            overdue = conn.execute(f"SELECT COUNT(*) FROM tasks WHERE {visible} AND status NOT IN ('DONE','CANCELLED') AND due_at IS NOT NULL AND due_at<?", (*params, to_iso(self.clock()))).fetchone()[0]
            load = [dict(r) for r in conn.execute(f"SELECT assignee_id, COUNT(*) AS open FROM tasks WHERE {visible} AND status NOT IN ('DONE','CANCELLED') AND assignee_id IS NOT NULL GROUP BY assignee_id ORDER BY open DESC LIMIT 8", params).fetchall()]
        return {"by_status": counts, "overdue": overdue, "workload": load}

    def _w_revenue_by_channel(self, ctx: AuthContext, options: dict) -> dict:
        since = to_iso(self.clock() - timedelta(days=30))
        channels: dict[tuple[str, str], int] = {}
        with self.db.read() as conn:
            rows = conn.execute("SELECT event_type, currency, amount_minor, dimensions_json FROM metric_events WHERE tenant_id=? AND occurred_at>=? AND amount_minor IS NOT NULL LIMIT 20000", (ctx.principal.tenant_id, since)).fetchall()
        for r in rows:
            sign = 1 if r["event_type"] in REVENUE_EVENTS else -1 if r["event_type"] in REFUND_EVENTS else 0
            if sign:
                channel = str(json.loads(r["dimensions_json"]).get("channel") or "other")[:40]
                channels[(channel, r["currency"])] = channels.get((channel, r["currency"]), 0) + sign * abs(int(r["amount_minor"]))
        items = sorted(({"channel": ch, "currency": cur, "amount_minor": v} for (ch, cur), v in channels.items()), key=lambda i: -i["amount_minor"])
        return {"status": "OK" if items else "NO_DATA", "items": items, "window_days": 30}

    def _w_approvals_pending(self, ctx: AuthContext, options: dict) -> dict:
        with self.db.read() as conn:
            rows = [dict(r) for r in conn.execute("SELECT id, risk_class, required_count, created_at, expires_at FROM approvals WHERE tenant_id=? AND state='PENDING' ORDER BY created_at DESC LIMIT 6", (ctx.principal.tenant_id,)).fetchall()]
            total = conn.execute("SELECT COUNT(*) FROM approvals WHERE tenant_id=? AND state='PENDING'", (ctx.principal.tenant_id,)).fetchone()[0]
        return {"total": total, "items": rows}

    def _w_agents_activity(self, ctx: AuthContext, options: dict) -> dict:
        p = ctx.principal
        own = "" if p.has("brain.admin") else " AND owner_id=?"
        args = (p.tenant_id, to_iso(self.clock() - timedelta(days=1)), *([] if own == "" else [p.id]))
        with self.db.read() as conn:
            by_state = {r["state"]: r["n"] for r in conn.execute(f"SELECT state, COUNT(*) AS n FROM runs WHERE tenant_id=? AND created_at>=?{own} GROUP BY state", args).fetchall()}
            top = conn.execute(f"SELECT agent_id, COUNT(*) AS n FROM runs WHERE tenant_id=? AND created_at>=?{own} GROUP BY agent_id ORDER BY n DESC LIMIT 6", args).fetchall()
        agents = []
        for r in top:
            a = self.agents.get(r["agent_id"])
            agents.append({"agent_id": r["agent_id"], "persona": (a.persona or a.title) if a else r["agent_id"], "runs": r["n"]})
        return {"by_state": by_state, "agents": agents, "scope": "tenant" if own == "" else "own"}

    def _w_automation_health(self, ctx: AuthContext, options: dict) -> dict:
        if self.automation_health is None:
            return {"status": "NOT_CONFIGURED", "detail": None, "failed_24h": None}
        return self.automation_health(ctx)

    def _w_audit_feed(self, ctx: AuthContext, options: dict) -> dict:
        page = self.audit.page_events(ctx, limit=10)
        return {"items": [{"id": e["id"], "action": e["action"], "actor_id": e["actor_id"], "outcome": e["outcome"], "resource_type": e.get("resource_type"), "created_at": e["created_at"]} for e in page["items"]]}

    def _w_role_requests(self, ctx: AuthContext, options: dict) -> dict:
        with self.db.read() as conn:
            rows = [dict(r) for r in conn.execute("SELECT id, target_label, role, action, requested_by, created_at FROM role_change_requests WHERE tenant_id=? AND status='PENDING' ORDER BY created_at DESC LIMIT 6", (ctx.principal.tenant_id,)).fetchall()]
            total = conn.execute("SELECT COUNT(*) FROM role_change_requests WHERE tenant_id=? AND status='PENDING'", (ctx.principal.tenant_id,)).fetchone()[0]
        return {"total": total, "items": rows}
