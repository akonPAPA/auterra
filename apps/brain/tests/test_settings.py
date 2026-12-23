from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import build_runtime, create_app
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal


def _ctx(uid, roles, tenant="t1"):
    return AuthContext(Principal(uid, tenant, (), scopes_for_roles(roles), "internal", roles=tuple(roles)))


@pytest.fixture
def client(tmp_path, clock):
    tokens = {"admin": _ctx("a1", ["TRUSTED_ADMIN"]), "ceo": _ctx("c1", ["CEO"]), "emp": _ctx("e1", ["EMPLOYEE"]), "emp-t2": _ctx("e9", ["EMPLOYEE"], "t2"),
              "none": AuthContext(Principal("x", "t1"))}
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock)
    with TestClient(create_app(runtime)) as c:
        yield c, runtime


def h(t):
    return {"Authorization": f"Bearer {t}"}


def test_preferences_patch_merge_versioning_and_validation(client):
    c, runtime = client
    first = c.get("/v1/preferences/me", headers=h("emp")).json()
    assert first["version"] == 0 and first["theme"] == "system" and first["notifications"]["tasks"] is True
    assert first["accent_color"] == "#ea580c" and first["radius"] == "soft" and first["font_size"] == 14
    assert first["content_width"] == "wide" and first["background"] == "plain"
    saved = c.post("/v1/preferences/me", headers=h("emp"), json={
        "theme": "dark", "notifications": {"tasks": False}, "accent_color": "#0D9488",
        "radius": "round", "font_size": 16, "content_width": "narrow", "background": "grid",
        "expected_version": 0,
    }).json()
    assert saved["version"] == 1 and saved["theme"] == "dark" and saved["notifications"] == {"tasks": False, "approvals": True, "automation_failures": True, "agent_replies": True}
    assert saved["accent_color"] == "#0d9488" and saved["radius"] == "round" and saved["font_size"] == 16
    assert saved["content_width"] == "narrow" and saved["background"] == "grid"
    assert c.post("/v1/preferences/me", headers=h("emp"), json={"density": "compact", "expected_version": 0}).status_code == 409
    for bad in ({"theme": "neon"}, {"start_page": "https://evil.example"}, {"notifications": {"sms": True}}, {"sidebar_collapsed": "yes"}, {"role": "TRUSTED_ADMIN"},
                {"accent_color": "red"}, {"accent_color": "#fff"}, {"radius": "square"}, {"font_size": 30}, {"font_size": True},
                {"content_width": "huge"}, {"background": "image;url(evil)"}):
        assert c.post("/v1/preferences/me", headers=h("emp"), json={**bad, "expected_version": 1}).status_code == 422, bad
    assert c.get("/v1/preferences/me", headers=h("emp")).json()["version"] == 1  # rejected writes changed nothing
    assert c.post("/v1/preferences/me", headers=h("emp"), json={"sidebar_collapsed": True}).json()["version"] == 2  # version optional for own prefs
    assert c.post("/v1/preferences/me", headers=h("emp"), json={"start_page": "/memory", "density": "compact"}).json()["start_page"] == "/memory"
    assert c.get("/v1/preferences/me", headers=h("ceo")).json()["version"] == 0  # per user
    assert c.get("/v1/preferences/me", headers=h("emp-t2")).json()["theme"] == "system"  # per tenant
    assert c.get("/v1/preferences/me", headers=h("none")).status_code == 403


def test_tenant_settings_admin_only_validated_and_audited(client):
    c, runtime = client
    assert c.get("/v1/settings/tenant", headers=h("emp")).json()["can_edit"] is False
    body = {"company_name": "  ТОО Аутерра ", "timezone": "Asia/Almaty", "work_days": [1, 2, 3, 4, 5, 6], "expected_version": 0}
    assert c.post("/v1/settings/tenant", headers=h("ceo"), json=body).status_code == 403
    assert c.post("/v1/settings/tenant", headers=h("emp"), json=body).status_code == 403
    assert c.post("/v1/settings/tenant", headers=h("admin"), json={k: v for k, v in body.items() if k != "expected_version"}).status_code == 422
    saved = c.post("/v1/settings/tenant", headers=h("admin"), json=body).json()
    assert saved["company_name"] == "ТОО Аутерра" and saved["version"] == 1 and saved["currency"] == "KZT"
    for bad in ({"timezone": "Mars/Base"}, {"currency": "tenge"}, {"work_days": [0, 8]}, {"work_hours": {"start": "18:00", "end": "09:00"}},
                {"task_default_due_days": 365}, {"locale": "xx"}, {"secret": "x"}):
        assert c.post("/v1/settings/tenant", headers=h("admin"), json={**bad, "expected_version": 1}).status_code == 422, bad
    assert c.post("/v1/settings/tenant", headers=h("admin"), json={"currency": "USD", "expected_version": 0}).status_code == 409
    assert c.get("/v1/settings/tenant", headers=h("emp")).json()["company_name"] == "ТОО Аутерра"
    assert c.get("/v1/settings/tenant", headers=h("emp-t2")).json()["company_name"] == ""
    with runtime.db.read() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_log WHERE action='settings.tenant.updated'").fetchone()[0] == 1
