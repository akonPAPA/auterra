from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import build_runtime, create_app
from auterra_brain.security import AuthContext, Principal
from auterra_brain.roles import scopes_for_roles


def _ctx(uid, roles, tenant="t1", departments=()):
    return AuthContext(Principal(uid, tenant, tuple(departments), scopes_for_roles(roles), "internal", roles=tuple(roles)))


@pytest.fixture
def env(tmp_path, clock):
    tokens = {"ceo": _ctx("ceo1", ["CEO"]), "admin": _ctx("adm1", ["TRUSTED_ADMIN"]), "sales": _ctx("s1", ["SALES"], departments=("sales",)),
              "sales2": _ctx("s2", ["SALES"]), "ceo-t2": _ctx("ceo9", ["CEO"], tenant="t2"), "none": AuthContext(Principal("x", "t1"))}
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock)
    with TestClient(create_app(runtime)) as c:
        yield c, runtime, tokens


def h(t):
    return {"Authorization": f"Bearer {t}"}


def test_role_defaults_layout_editing_and_templates(env):
    c, runtime, tokens = env
    ceo = c.get("/v1/dashboards/me", headers=h("ceo")).json()
    assert ceo["role"] == "CEO" and ceo["source"] == "DEFAULT" and ceo["layout"][0]["widget"] == "kpi_cards"
    sales = c.get("/v1/dashboards/me", headers=h("sales")).json()
    assert sales["role"] == "SALES" and [i["widget"] for i in sales["layout"]] == ["my_tasks", "attention", "agents_activity"]
    catalog = {w["id"] for w in c.get("/v1/dashboards/widgets", headers=h("sales")).json()["items"]}
    assert "audit_feed" not in catalog and "kpi_cards" not in catalog and "my_tasks" in catalog
    assert c.get("/v1/dashboards/me", headers=h("none")).status_code == 403

    layout = [{"id": "a", "widget": "my_tasks", "w": 4, "h": 2}, {"id": "b", "widget": "attention"}]
    saved = c.post("/v1/dashboards/me", headers=h("sales"), json={"layout": layout, "expected_version": 0}).json()
    assert saved["source"] == "USER" and saved["version"] == 1 and saved["layout"][1]["w"] == 2
    assert c.post("/v1/dashboards/me", headers=h("sales"), json={"layout": layout, "expected_version": 0}).status_code == 409
    for bad, code in (([{"id": "a", "widget": "audit_feed"}], 403), ([{"id": "a", "widget": "nope"}], 422),
                      ([{"id": "a", "widget": "my_tasks"}, {"id": "a", "widget": "attention"}], 422), ([{"id": "a", "widget": "my_tasks", "w": 9}], 422),
                      ([{"id": "a", "widget": "my_tasks", "options": {"period": "year"}}], 422)):
        assert c.post("/v1/dashboards/me", headers=h("sales"), json={"layout": bad, "expected_version": 1}).status_code == code
    assert c.get("/v1/dashboards/me", headers=h("sales")).json()["version"] == 1  # rejected saves changed nothing

    tpl = [{"id": "t1", "widget": "attention"}, {"id": "t2", "widget": "my_tasks"}]
    assert c.post("/v1/dashboards/templates/SALES", headers=h("sales"), json={"layout": tpl}).status_code == 403
    assert c.post("/v1/dashboards/templates/SALES", headers=h("ceo"), json={"layout": [{"id": "k", "widget": "kpi_cards"}]}).status_code == 403
    assert c.post("/v1/dashboards/templates/SALES", headers=h("ceo"), json={"layout": tpl}).status_code == 200
    assert c.get("/v1/dashboards/me", headers=h("sales")).json()["source"] == "USER"
    reset = c.post("/v1/dashboards/me/reset", headers=h("sales")).json()
    assert reset["source"] == "TENANT_TEMPLATE" and [i["widget"] for i in reset["layout"]] == ["attention", "my_tasks"]
    assert c.get("/v1/dashboards/me", headers=h("sales2")).json()["source"] == "TENANT_TEMPLATE"
    assert c.get("/v1/dashboards/me", headers=h("ceo-t2")).json()["source"] == "DEFAULT"  # templates are per tenant
    items = {r["role"]: r for r in c.get("/v1/dashboards/templates", headers=h("admin")).json()["items"]}
    assert items["SALES"]["source"] == "TENANT_TEMPLATE"
    assert "audit_feed" not in items["SALES"]["available"] and "kpi_cards" not in items["SALES"]["available"] and "my_tasks" in items["SALES"]["available"]
    assert {"audit_feed", "kpi_cards"} <= set(items["TRUSTED_ADMIN"]["available"])


def test_widget_data_respects_task_acl_and_tenant(env, clock):
    c, runtime, tokens = env
    t = runtime.tasks
    t.create_task(tokens["sales"], title="Мой звонок", assignee_id="s1", due_at="2026-12-21T00:00:00Z")
    t.create_task(tokens["sales2"], title="Чужая задача", assignee_id="s2", due_at="2026-12-20T00:00:00Z")
    t.create_task(tokens["ceo"], title="Стратегия", assignee_id="s2")
    data = c.get("/v1/dashboards/widgets/my_tasks/data", headers=h("sales")).json()["data"]
    assert [i["title"] for i in data["items"]] == ["Мой звонок"] and data["by_status"] == {"TODO": 1}
    attention = {i["key"]: i["count"] for i in c.get("/v1/dashboards/widgets/attention/data", headers=h("sales")).json()["data"]["items"]}
    assert attention["overdue"] == 1 and "approvals" not in attention and "role_requests" not in attention
    assert c.get("/v1/dashboards/widgets/team_tasks/data", headers=h("sales")).status_code == 403
    team = c.get("/v1/dashboards/widgets/team_tasks/data", headers=h("ceo")).json()["data"]
    assert team["by_status"] == {"TODO": 3} and team["overdue"] == 2 and team["workload"][0] == {"assignee_id": "s2", "open": 2}
    assert c.get("/v1/dashboards/widgets/team_tasks/data", headers=h("ceo-t2")).json()["data"]["by_status"] == {}
    assert c.get("/v1/dashboards/widgets/nope/data", headers=h("ceo")).status_code == 404
    admin_attention = {i["key"] for i in c.get("/v1/dashboards/widgets/attention/data", headers=h("admin")).json()["data"]["items"]}
    assert {"approvals", "quarantined", "role_requests"} <= admin_attention
    assert c.get("/v1/dashboards/widgets/automation_health/data", headers=h("admin")).json()["data"]["status"] == "NOT_CONFIGURED"
    assert c.get("/v1/dashboards/widgets/audit_feed/data", headers=h("admin")).status_code == 200


def test_kpis_no_data_targets_trend_and_revenue_channels(env, clock):
    c, runtime, tokens = env
    kpis = {k["id"]: k for k in c.get("/v1/kpi/values?period=week", headers=h("ceo")).json()["items"]}
    assert kpis["revenue"]["status"] == "NO_DATA" and kpis["revenue"]["value"] is None and kpis["task_cycle_hours"]["value"] is None
    assert c.get("/v1/kpi/values", headers=h("sales")).status_code == 403
    assert c.get("/v1/kpi/values?period=year", headers=h("ceo")).status_code == 422

    task = runtime.tasks.create_task(tokens["ceo"], title="Done one")
    clock.advance(hours=5)
    task = runtime.tasks.update_status(tokens["ceo"], task["id"], "IN_PROGRESS", task["version"])
    runtime.tasks.update_status(tokens["ceo"], task["id"], "DONE", task["version"])
    a = runtime.analytics
    a.ingest_event(tokens["admin"], event_id="e1", event_type="order.paid", occurred_at="2026-12-22T10:00:00Z", amount_minor=500_000, currency="KZT", dimensions={"channel": "kaspi"})
    a.ingest_event(tokens["admin"], event_id="e2", event_type="order.paid", occurred_at="2026-12-22T11:00:00Z", amount_minor=200_000, currency="KZT", dimensions={"channel": "site"})
    a.ingest_event(tokens["admin"], event_id="e3", event_type="refund.confirmed", occurred_at="2026-12-22T12:00:00Z", amount_minor=-50_000, currency="KZT", dimensions={"channel": "kaspi"})
    clock.advance(hours=4)

    assert c.post("/v1/kpi/targets/tasks_completed", headers=h("sales"), json={"period": "week", "target": 4}).status_code == 403
    assert c.post("/v1/kpi/targets/unknown", headers=h("ceo"), json={"period": "week", "target": 4}).status_code == 422
    assert c.post("/v1/kpi/targets/tasks_completed", headers=h("ceo"), json={"period": "week", "target": 4}).status_code == 200
    kpis = {k["id"]: k for k in c.get("/v1/kpi/values?period=week", headers=h("ceo")).json()["items"]}
    assert kpis["tasks_completed"]["value"] == 1 and kpis["tasks_completed"]["target"] == 4 and kpis["tasks_completed"]["attainment"] == 25.0
    assert kpis["tasks_completed"]["previous"] == 0 and kpis["task_cycle_hours"]["value"] == 5.0
    assert kpis["revenue"]["value"] == 650_000 and kpis["revenue"]["currency"] == "KZT"
    channels = c.get("/v1/dashboards/widgets/revenue_by_channel/data", headers=h("ceo")).json()["data"]
    assert channels["items"] == [{"channel": "kaspi", "currency": "KZT", "amount_minor": 450_000}, {"channel": "site", "currency": "KZT", "amount_minor": 200_000}]
    only = c.get("/v1/dashboards/widgets/kpi_cards/data?period=month&kpis=revenue", headers=h("ceo")).json()["data"]
    assert only["period"] == "month" and [k["id"] for k in only["items"]] == ["revenue"]
    assert c.post("/v1/kpi/targets/tasks_completed", headers=h("ceo"), json={"period": "week", "target": None}).json()["target"] is None
    t2 = {k["id"]: k for k in c.get("/v1/kpi/values", headers=h("ceo-t2")).json()["items"]}
    assert t2["revenue"]["value"] is None and t2["tasks_completed"]["value"] == 0
