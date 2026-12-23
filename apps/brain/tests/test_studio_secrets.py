from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from auterra_brain.api import build_runtime, create_app
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal


@pytest.fixture
def secrets_env(tmp_path, clock, monkeypatch):
    monkeypatch.delenv("AUTERRA_STUDIO_SECRETS_KEY", raising=False)
    monkeypatch.delenv("AUTERRA_STUDIO_SECRETS_KEY_FILE", raising=False)
    admin = Principal("u1", "t1", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    operator = Principal("u7", "t1", (), scopes_for_roles(["AI_OPERATOR"]), "internal")
    ceo = Principal("u8", "t1", (), scopes_for_roles(["CEO"]), "confidential")
    other = Principal("u9", "t2", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    tokens = {"admin-su": AuthContext(admin, frozenset({"automation.manage"})),
              "operator": AuthContext(operator), "operator-su": AuthContext(operator, frozenset({"automation.manage"})),
              "ceo": AuthContext(ceo),
              "t2": AuthContext(other, frozenset({"automation.manage"}))}
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock)
    with TestClient(create_app(runtime)) as c:
        yield c


def h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_variable_is_encrypted_masked_resolved_and_versioned(secrets_env):
    c = secrets_env
    created = c.post("/v1/studio/variables", headers=h("admin-su"), json={"key": "CRM_TOKEN", "value": "super-secret-value", "description": "CRM API token"})
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["version"] == 1 and body["key"] == "CRM_TOKEN" and "value" not in body and body["masked"] is True

    listed = c.get("/v1/studio/variables", headers=h("admin-su"))
    assert listed.status_code == 200 and "super-secret-value" not in listed.text and "value" not in listed.json()["items"][0]

    resolved = c.post("/v1/studio/variables/CRM_TOKEN/resolve", headers=h("operator"))
    assert resolved.status_code == 200 and resolved.json()["value"] == "super-secret-value"

    # CEO has no secrets execution scope.
    assert c.post("/v1/studio/variables/CRM_TOKEN/resolve", headers=h("ceo")).status_code == 403

    stale = c.post("/v1/studio/variables", headers=h("admin-su"), json={"key": "CRM_TOKEN", "value": "new-secret", "expected_version": 0})
    assert stale.status_code == 409
    updated = c.post("/v1/studio/variables", headers=h("admin-su"), json={"key": "CRM_TOKEN", "value": "new-secret", "expected_version": 1})
    assert updated.status_code == 200 and updated.json()["version"] == 2 and updated.json()["created"] is False
    assert c.post("/v1/studio/variables/CRM_TOKEN/resolve", headers=h("operator")).json()["value"] == "new-secret"

    # Tenant isolation.
    assert c.get("/v1/studio/variables", headers=h("t2")).json()["items"] == []
    assert c.post("/v1/studio/variables/CRM_TOKEN/resolve", headers=h("t2")).status_code == 404


def test_variable_validation_and_delete(secrets_env):
    c = secrets_env
    assert c.post("/v1/studio/variables", headers=h("admin-su"), json={"key": "bad key", "value": "x"}).status_code == 422
    assert c.post("/v1/studio/variables", headers=h("ceo"), json={"key": "CRM_TOKEN", "value": "x"}).status_code == 403
    assert c.post("/v1/studio/variables", headers=h("admin-su"), json={"key": "TEMP", "value": "to-delete"}).status_code == 200
    assert c.delete("/v1/studio/variables/TEMP", headers=h("admin-su")).status_code == 200
    assert c.post("/v1/studio/variables/TEMP/resolve", headers=h("operator")).status_code == 404
