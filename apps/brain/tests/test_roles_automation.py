from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Conflict, Forbidden, ValidationFailure
from auterra_brain.roles import ROLE_CATALOG, roles_catalog, scopes_for_roles


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_role_catalog_least_privilege_and_union():
    assert "brain.admin" in ROLE_CATALOG["TRUSTED_ADMIN"].scopes
    assert "brain.admin" not in ROLE_CATALOG["CEO"].scopes
    assert {"documents.read", "documents.write", "documents.review", "documents.publish"} <= ROLE_CATALOG["CEO"].scopes
    for role_id in ("EMPLOYEE", "SALES", "WAREHOUSE", "SUPPORT", "MARKETING"):
        scopes = ROLE_CATALOG[role_id].scopes
        assert "brain.admin" not in scopes and "brain.approve.high" not in scopes and "brain.automation.manage" not in scopes
    assert {"brain.tasks.read", "brain.chat.read", "memory.read"} <= scopes_for_roles(["SALES", "ACCOUNTANT"])
    with pytest.raises(ValueError):
        scopes_for_roles(["SUPERUSER_UNKNOWN"])
    catalog = roles_catalog()
    assert len(catalog) == len(ROLE_CATALOG) and all(r["scopes"] for r in catalog)


def test_automation_default_and_acknowledgement_gate(runtime, tokens, ctx):
    assert runtime.automation.get(ctx)["mode"] == "REVIEW"
    assert runtime.automation.get(ctx)["version"] == 0 and runtime.automation.get(ctx)["implicit_default"] is True
    with pytest.raises(ValidationFailure) as exc:
        runtime.automation.set_mode(ctx, "AI_REVIEW", 0, [], "need autonomy")
    assert set(exc.value.details["missing_warning_ids"]) == {"AI_REVIEW_AUTONOMY", "AI_REVIEW_SAMPLE_AUDIT", "AI_REVIEW_ANOMALY_ROLLBACK"}
    all_ack = ["AI_REVIEW_AUTONOMY", "AI_REVIEW_SAMPLE_AUDIT", "AI_REVIEW_ANOMALY_ROLLBACK"]
    with pytest.raises(Forbidden):
        runtime.automation.set_mode(ctx, "AI_REVIEW", 0, all_ack, "need autonomy")  # no fresh step-up
    switched = runtime.automation.set_mode(tokens["tok-owner-stepup"], "AI_REVIEW", 0, all_ack, "routine pre-approved actions")
    assert switched["mode"] == "AI_REVIEW" and switched["version"] == 1
    assert switched["acknowledged_warning_ids"] == all_ack
    with pytest.raises(Conflict):
        runtime.automation.set_mode(tokens["tok-owner-stepup"], "AI_REVIEW", 1, all_ack, "again")
    with pytest.raises(Conflict):
        runtime.automation.set_mode(tokens["tok-owner-stepup"], "REVIEW", 0, [], "stale")
    # FULL_SECURITY requires its own explicit acknowledgements; switching back to REVIEW is always allowed.
    with pytest.raises(ValidationFailure):
        runtime.automation.set_mode(ctx, "FULL_SECURITY", 1, [], "lock down")
    full_ack = ["FULL_SECURITY_AI_DISABLED", "FULL_SECURITY_APPROVAL_FRICTION"]
    lockdown = runtime.automation.set_mode(ctx, "FULL_SECURITY", 1, full_ack, "suspicious activity")
    assert lockdown["mode"] == "FULL_SECURITY" and lockdown["version"] == 2
    back = runtime.automation.set_mode(ctx, "REVIEW", 2, [], "incident resolved")
    assert back["mode"] == "REVIEW" and back["version"] == 3
    events = runtime.automation.events(ctx)
    assert [(e["from_mode"], e["to_mode"], e["version"]) for e in events] == [(None, "AI_REVIEW", 1), ("AI_REVIEW", "FULL_SECURITY", 2), ("FULL_SECURITY", "REVIEW", 3)]
    assert events[0]["acknowledged_warning_ids"] == all_ack and events[2]["acknowledged_warning_ids"] == []


def test_automation_requires_manage_scope_and_tenant_isolated(runtime, tokens, ctx):
    with pytest.raises(Forbidden):
        runtime.automation.set_mode(tokens["tok-u2"], "REVIEW", 0, [], "no scope")
    with pytest.raises(Forbidden):
        runtime.automation.get(tokens["tok-u2"])
    assert runtime.automation.get(tokens["tok-t2"])["mode"] == "REVIEW"
    # u2 cannot read modes via API either; t2 has its own implicit REVIEW.
    assert runtime.automation.get(tokens["tok-t2"])["version"] == 0


def test_roles_and_automation_api(runtime, tokens):
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        roles = c.get("/v1/roles", headers=auth("tok-owner"))
        assert roles.status_code == 200 and any(r["id"] == "TRUSTED_ADMIN" for r in roles.json()["items"])
        modes = c.get("/v1/automation/modes", headers=auth("tok-owner"))
        assert modes.status_code == 200 and {m["id"] for m in modes.json()["items"]} == {"REVIEW", "AI_REVIEW", "FULL_SECURITY"}
        missing = c.post("/v1/automation/settings/default", headers=auth("tok-owner-stepup"), json={"target": "AI_REVIEW", "expected_version": 0, "acknowledgements": [], "reason": "test"})
        assert missing.status_code == 422 and missing.json()["error"]["code"] == "VALIDATION_FAILED"
        ack = ["AI_REVIEW_AUTONOMY", "AI_REVIEW_SAMPLE_AUDIT", "AI_REVIEW_ANOMALY_ROLLBACK"]
        ok = c.post("/v1/automation/settings/default", headers=auth("tok-owner-stepup"), json={"target": "AI_REVIEW", "expected_version": 0, "acknowledgements": ack, "reason": "pilot"})
        assert ok.status_code == 200 and ok.json()["mode"] == "AI_REVIEW"
        current = c.get("/v1/automation/settings/default", headers=auth("tok-owner"))
        assert current.status_code == 200 and current.json()["version"] == 1
        events = c.get("/v1/automation/settings/default/events", headers=auth("tok-owner"))
        assert len(events.json()["items"]) == 1 and events.json()["items"][0]["to_mode"] == "AI_REVIEW"
