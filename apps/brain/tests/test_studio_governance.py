from __future__ import annotations

import copy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from auterra_brain.api import build_runtime, create_app
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal
from auterra_brain.workflows import N8nApiClient

FACADE = "http://brain:8090/v1/integrations/n8n/webhook"


def _wf(name="Task workflow"):
    return {"id": "wf1", "name": name, "active": False,
            "nodes": [{"id": "n1", "name": "Trigger", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [0, 0], "parameters": {"path": "auterra/wf1"}},
                      {"id": "n2", "name": "Brain", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4, "position": [200, 0], "parameters": {"url": FACADE}}],
            "connections": {}, "settings": {"executionOrder": "v1"}, "updatedAt": "2026-12-23T10:00:00.000Z"}


class FakeStudioN8n:
    def __init__(self):
        self.workflows = {"wf1": _wf()}
        self.calls = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append((request.method, path))
        if path == "/api/v1/workflows/wf1":
            if request.method == "PUT":
                data = json.loads(request.content)
                self.workflows["wf1"].update(data)
            return httpx.Response(200, json=copy.deepcopy(self.workflows["wf1"]))
        return httpx.Response(404, json={})


@pytest.fixture
def studio_env(tmp_path, clock):
    admin = Principal("u1", "t1", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    operator = Principal("u7", "t1", (), scopes_for_roles(["AI_OPERATOR"]), "internal")
    ceo = Principal("u8", "t1", (), scopes_for_roles(["CEO"]), "confidential")
    other = Principal("u9", "t2", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    tokens = {"admin-su": AuthContext(admin, frozenset({"automation.manage"})),
              "operator-su": AuthContext(operator, frozenset({"automation.manage"})),
              "ceo": AuthContext(ceo),
              "t2-su": AuthContext(other, frozenset({"automation.manage"}))}
    fake = FakeStudioN8n()
    client = N8nApiClient("http://n8n.internal:5678", "api-key", transport=httpx.MockTransport(fake))
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock, n8n_client=client,
                            n8n_tenant_id="t1", brain_facade_url=FACADE)
    with TestClient(create_app(runtime)) as c:
        yield c, fake


def h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_snapshots_names_diff_and_restore_require_approved_review(studio_env):
    c, fake = studio_env
    first = c.post("/v1/studio/workflows/wf1/snapshots", headers=h("admin-su"), json={"name_label": "baseline"}).json()
    assert first["created"] is True and first["name_label"] == "baseline"
    again = c.post("/v1/studio/workflows/wf1/snapshots", headers=h("admin-su"), json={}).json()
    assert again["id"] == first["id"] and again["created"] is False

    fake.workflows["wf1"]["name"] = "Task workflow v2"
    fake.workflows["wf1"]["nodes"][1]["parameters"]["method"] = "POST"
    second = c.post("/v1/studio/workflows/wf1/snapshots", headers=h("admin-su"), json={}).json()
    assert second["id"] != first["id"]
    labeled = c.post(f"/v1/studio/workflows/wf1/snapshots/{second['id']}/label", headers=h("admin-su"), json={"name_label": "v2 candidate"}).json()
    assert labeled["name_label"] == "v2 candidate"

    listed = c.get("/v1/studio/workflows/wf1/snapshots", headers=h("ceo")).json()["items"]
    assert {s["id"] for s in listed} == {first["id"], second["id"]}
    diff = c.get(f"/v1/studio/workflows/wf1/diff?from_snapshot={first['id']}&to_snapshot={second['id']}", headers=h("ceo")).json()
    assert diff["changed"] is True and "Task workflow v2" in diff["diff"] and '"method": "POST"' in diff["diff"]
    detail = c.get(f"/v1/studio/workflows/wf1/snapshots/{first['id']}", headers=h("ceo")).json()
    assert detail["document"]["name"] == "Task workflow"

    review = c.post("/v1/studio/workflows/wf1/reviews", headers=h("admin-su"), json={"base_snapshot_id": first["id"], "proposed_snapshot_id": second["id"], "comment": "please review"}).json()
    assert review["status"] == "PENDING" and review["requested_by"] == "u1"
    self_approved = c.post(f"/v1/studio/workflows/wf1/reviews/{review['id']}/decide", headers=h("admin-su"), json={"approve": True})
    assert self_approved.status_code == 409
    approved = c.post(f"/v1/studio/workflows/wf1/reviews/{review['id']}/decide", headers=h("operator-su"), json={"approve": True, "comment": "ok"}).json()
    assert approved["status"] == "APPROVED" and approved["decided_by"] == "u7"

    restored = c.post("/v1/studio/workflows/wf1/restore", headers=h("admin-su"), json={"snapshot_id": second["id"], "review_id": review["id"]})
    assert restored.status_code == 200, restored.text
    assert restored.json()["restored_snapshot"]["id"] == second["id"]
    assert fake.workflows["wf1"]["name"] == "Task workflow v2" and fake.workflows["wf1"]["nodes"][1]["parameters"]["method"] == "POST"
    assert ("PUT", "/api/v1/workflows/wf1") in fake.calls

    # Another admin cannot restore the same snapshot without an approved review for it.
    fake.workflows["wf1"]["name"] = "changed again"
    third = c.post("/v1/studio/workflows/wf1/snapshots", headers=h("admin-su"), json={}).json()
    pending = c.post("/v1/studio/workflows/wf1/reviews", headers=h("admin-su"), json={"proposed_snapshot_id": third["id"]}).json()
    denied = c.post("/v1/studio/workflows/wf1/restore", headers=h("admin-su"), json={"snapshot_id": third["id"], "review_id": pending["id"]})
    assert denied.status_code == 409


def test_review_is_tenant_isolated_and_cannot_be_decided_twice(studio_env):
    c, fake = studio_env
    snap = c.post("/v1/studio/workflows/wf1/snapshots", headers=h("admin-su"), json={}).json()
    assert c.get(f"/v1/studio/workflows/wf1/snapshots/{snap['id']}", headers=h("t2-su")).status_code == 404
    assert c.get("/v1/studio/workflows/wf1/snapshots", headers=h("t2-su")).json()["items"] == []

    review = c.post("/v1/studio/workflows/wf1/reviews", headers=h("admin-su"), json={"proposed_snapshot_id": snap["id"]}).json()
    duplicate = c.post("/v1/studio/workflows/wf1/reviews", headers=h("admin-su"), json={"proposed_snapshot_id": snap["id"]})
    assert duplicate.status_code == 409
    rejected = c.post(f"/v1/studio/workflows/wf1/reviews/{review['id']}/decide", headers=h("operator-su"), json={"approve": False, "comment": "no"}).json()
    assert rejected["status"] == "REJECTED"
    second = c.post(f"/v1/studio/workflows/wf1/reviews/{review['id']}/decide", headers=h("admin-su"), json={"approve": True})
    assert second.status_code == 409
