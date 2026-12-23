from __future__ import annotations

import copy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from auterra_brain.api import build_runtime, create_app
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal
from auterra_brain.workflows import N8nApiClient, lint_workflow, workflow_fingerprint

FACADE = "http://brain:8090/v1/integrations/n8n/webhook"
MANAGE = frozenset({"brain.automation.read", "automation.manage"})


def _wf(wid: str, name: str, *, active: bool = False, extra_nodes: list | None = None) -> dict:
    nodes = [
        {"id": "n1", "name": "AUTERRA trigger", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [0, 0], "parameters": {"path": f"auterra/{wid}", "httpMethod": "POST"}},
        {"id": "n2", "name": "Brain facade", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4, "position": [200, 0], "parameters": {"url": FACADE, "method": "POST"}},
    ] + (extra_nodes or [])
    return {"id": wid, "name": name, "active": active, "nodes": nodes, "connections": {"AUTERRA trigger": {"main": [[{"node": "Brain facade", "type": "main", "index": 0}]]}},
            "updatedAt": "2026-12-22T08:00:00.000Z", "tags": [{"name": "crm"}]}


class FakeN8n:
    def __init__(self):
        self.workflows = {"wf1": _wf("wf1", "Новая задача → Telegram"), "wf2": _wf("wf2", "Unsafe", extra_nodes=[{"name": "Run code", "type": "n8n-nodes-base.code", "parameters": {}}])}
        self.executions = [{"id": str(i), "workflowId": "wf1", "status": "error" if i % 4 == 0 else "success", "mode": "webhook",
                            "startedAt": f"2026-12-22T0{i % 9}:00:00.000Z", "stoppedAt": None} for i in range(1, 13)]
        self.calls: list[tuple[str, str]] = []
        self.triggers: list[tuple[str, dict, str]] = []
        self.down = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("refused: secret-host")
        path = request.url.path
        self.calls.append((request.method, path))
        if path.startswith("/studio/webhook/"):
            self.triggers.append((path.removeprefix("/studio/webhook/"), json.loads(request.content), request.headers.get("x-auterra-run-token", "")))
            return httpx.Response(200, json={"message": "Workflow was started"})
        if request.headers.get("x-n8n-api-key") != "api-key":
            return httpx.Response(401, json={"message": "X-N8N-API-KEY header required, key=api-key"})
        rel = path.removeprefix("/studio/api/v1")
        q = request.url.params
        if rel == "/workflows":
            items = sorted(self.workflows.values(), key=lambda w: w["id"])
            start = int(q.get("cursor") or 0)
            limit = int(q["limit"])
            nxt = str(start + limit) if start + limit < len(items) else None
            return httpx.Response(200, json={"data": items[start:start + limit], "nextCursor": nxt})
        if rel.startswith("/workflows/"):
            parts = rel.split("/")
            wf = self.workflows.get(parts[2])
            if wf is None:
                return httpx.Response(404, json={"message": "Not Found"})
            if len(parts) == 4 and request.method == "POST":
                wf["active"] = parts[3] == "activate"
            return httpx.Response(200, json=wf)
        if rel == "/executions":
            rows = [e for e in self.executions if (not q.get("status") or e["status"] == q["status"]) and (not q.get("workflowId") or e["workflowId"] == q["workflowId"])]
            start = int(q.get("cursor") or 0)
            limit = int(q["limit"])
            nxt = str(start + limit) if start + limit < len(rows) else None
            return httpx.Response(200, json={"data": rows[start:start + limit], "nextCursor": nxt})
        return httpx.Response(404, json={})


@pytest.fixture
def env(tmp_path, clock):
    admin = Principal("u1", "t1", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    operator = Principal("u7", "t1", (), scopes_for_roles(["AI_OPERATOR"]), "internal")
    ceo = Principal("u8", "t1", (), scopes_for_roles(["CEO"]), "confidential")
    sales = Principal("u4", "t1", (), scopes_for_roles(["SALES"]), "internal")
    other = Principal("u9", "t2", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential")
    tokens = {
        "admin": AuthContext(admin), "admin-su": AuthContext(admin, frozenset({"automation.manage"})),
        "operator-su": AuthContext(operator, frozenset({"automation.manage"})), "ceo": AuthContext(ceo), "sales": AuthContext(sales),
        "t2-su": AuthContext(other, frozenset({"automation.manage"})),
    }
    fake = FakeN8n()
    client = N8nApiClient("http://n8n.internal:5678", "api-key", run_token="run-secret", transport=httpx.MockTransport(fake))
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock, n8n_client=client, n8n_tenant_id="t1", brain_facade_url=FACADE)
    with TestClient(create_app(runtime)) as c:
        yield c, fake, runtime


def h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _register(c, wid="wf1", token="admin-su", key="task-created-telegram"):
    plan = c.post(f"/v1/automation/workflows/{wid}/register", headers=h(token), json={"template_key": key, "version": "1.0.0", "dry_run": True}).json()["plan"]
    r = c.post(f"/v1/automation/workflows/{wid}/register", headers=h(token), json={"template_key": key, "version": "1.0.0", "dry_run": False, "approve_sha256": plan["sha256"]})
    return plan, r


def test_register_activate_run_lifecycle(env):
    c, fake, runtime = env
    listed = c.get("/v1/automation/workflows?limit=1", headers=h("ceo")).json()
    assert [w["state"] for w in listed["items"]] == ["UNREGISTERED"] and listed["next_cursor"]
    assert c.get(f"/v1/automation/workflows?limit=1&cursor={listed['next_cursor']}", headers=h("ceo")).json()["items"][0]["id"] == "wf2"

    # Unregistered workflows can never be activated from AUTERRA.
    r = c.post("/v1/automation/workflows/wf1/activate", headers=h("admin-su"))
    assert r.status_code == 409 and fake.workflows["wf1"]["active"] is False

    plan, r = _register(c)
    assert plan["action"] == "REGISTER" and plan["violations"] == [] and plan["webhook_path"] == "auterra/wf1"
    assert r.status_code == 200 and r.json()["workflow"]["state"] == "INACTIVE"

    # Activation needs fresh step-up; denied calls do not touch n8n.
    before = list(fake.calls)
    assert c.post("/v1/automation/workflows/wf1/activate", headers=h("admin")).status_code == 403
    assert c.post("/v1/automation/workflows/wf1/activate", headers=h("ceo")).status_code == 403
    assert [x for x in fake.calls[len(before):] if x[0] == "POST"] == []
    r = c.post("/v1/automation/workflows/wf1/activate", headers=h("operator-su"))
    assert r.status_code == 200 and r.json()["state"] == "ACTIVE" and fake.workflows["wf1"]["active"] is True

    run = c.post("/v1/automation/workflows/wf1/run", headers=h("operator-su"), json={"input": {"task_id": "t-1"}})
    assert run.status_code == 200 and run.json()["status"] == "ACCEPTED"
    path, body, token = fake.triggers[-1]
    assert path == "auterra/wf1" and token == "run-secret" and body["requested_by"] == "u7" and body["input"] == {"task_id": "t-1"}

    assert c.post("/v1/automation/workflows/wf1/deactivate", headers=h("admin")).json()["state"] == "INACTIVE"
    assert c.post("/v1/automation/workflows/wf1/run", headers=h("admin"), json={}).status_code == 409
    with runtime.db.read() as conn:
        actions = [r["action"] for r in conn.execute("SELECT action FROM audit_log WHERE tenant_id='t1' ORDER BY id").fetchall()]
    assert "automation.workflow.registered" in actions and "POST /v1/automation/workflows/{workflow_id}/activate" in actions


def test_policy_violations_and_stale_review_block_registration(env):
    c, fake, runtime = env
    plan = c.post("/v1/automation/workflows/wf2/register", headers=h("admin-su"), json={"template_key": "unsafe", "version": "1.0.0"}).json()["plan"]
    assert plan["violations"] == [{"node": "Run code", "type": "n8n-nodes-base.code", "rule": "FORBIDDEN_NODE"}]
    r = c.post("/v1/automation/workflows/wf2/register", headers=h("admin-su"), json={"template_key": "unsafe", "version": "1.0.0", "dry_run": False, "approve_sha256": plan["sha256"]})
    assert r.status_code == 409 and r.json()["error"]["details"]["violations"]

    plan = c.post("/v1/automation/workflows/wf1/register", headers=h("admin-su"), json={"template_key": "kk", "version": "1.0.0"}).json()["plan"]
    fake.workflows["wf1"]["nodes"][1]["parameters"]["url"] = FACADE  # unchanged semantics
    fake.workflows["wf1"]["nodes"][0]["position"] = [500, 500]  # canvas move is not an edit
    assert c.post("/v1/automation/workflows/wf1/register", headers=h("admin-su"), json={"template_key": "kk", "version": "1.0.0", "dry_run": False, "approve_sha256": plan["sha256"]}).status_code == 200
    fake.workflows["wf1"]["name"] = "renamed only"
    assert c.get("/v1/automation/workflows/wf1", headers=h("ceo")).json()["state"] == "INACTIVE"
    fake.workflows["wf1"]["nodes"][0]["parameters"]["path"] = "evil"
    stale = c.post("/v1/automation/workflows/wf1/register", headers=h("admin-su"), json={"template_key": "kk", "version": "1.0.1", "dry_run": False, "approve_sha256": plan["sha256"]})
    assert stale.status_code == 409
    # Registration needs automation.manage + step-up for apply; CEO only reviews.
    assert c.post("/v1/automation/workflows/wf1/register", headers=h("ceo"), json={"template_key": "kk", "version": "1.0.0"}).status_code == 403
    assert c.post("/v1/automation/workflows/wf1/register", headers=h("admin"), json={"template_key": "kk", "version": "1.0.0", "dry_run": False, "approve_sha256": plan["sha256"]}).status_code == 403


def test_edit_after_registration_quarantines_and_reconcile_deactivates(env):
    c, fake, runtime = env
    _register(c)
    c.post("/v1/automation/workflows/wf1/activate", headers=h("admin-su"))
    fake.workflows["wf1"]["nodes"].append({"name": "Exfil", "type": "n8n-nodes-base.httpRequest", "parameters": {"url": "https://evil.test"}})
    view = c.get("/v1/automation/workflows/wf1", headers=h("ceo")).json()
    assert view["state"] == "QUARANTINED" and view["actual_sha256"] != view["expected_sha256"]
    assert c.post("/v1/automation/workflows/wf1/run", headers=h("admin-su"), json={}).status_code == 409
    assert fake.triggers == []
    assert c.post("/v1/automation/reconcile", headers=h("ceo")).status_code == 403
    r = c.post("/v1/automation/reconcile", headers=h("admin"))
    assert r.json() == {"quarantined": ["wf1"]} and fake.workflows["wf1"]["active"] is False
    assert c.post("/v1/automation/workflows/wf1/activate", headers=h("admin-su")).status_code == 409
    # Reverting the edit does not lift quarantine; a fresh reviewed registration is required.
    fake.workflows["wf1"]["nodes"].pop()
    assert c.get("/v1/automation/workflows/wf1", headers=h("ceo")).json()["state"] == "QUARANTINED"
    assert c.get("/v1/automation/health", headers=h("ceo")).json()["status"] == "DEGRADED"
    _, again = _register(c)
    assert again.json()["workflow"]["state"] == "INACTIVE"


def test_executions_health_bindings_and_tenant_isolation(env):
    c, fake, runtime = env
    page = c.get("/v1/automation/executions?limit=5", headers=h("ceo")).json()
    assert len(page["items"]) == 5 and page["next_cursor"] and page["items"][0]["error"] is None
    errors = c.get("/v1/automation/executions?status=error&limit=50", headers=h("ceo")).json()["items"]
    assert {e["status"] for e in errors} == {"error"} and len(errors) == 3
    assert c.get("/v1/automation/executions?status=bogus", headers=h("ceo")).status_code == 422
    assert c.get("/v1/automation/executions?cursor=not-a-cursor", headers=h("ceo")).status_code == 422
    health = c.get("/v1/automation/health", headers=h("ceo")).json()
    assert health["status"] == "DEGRADED" and health["failed_24h"] == 3

    assert c.post("/v1/automation/bindings", headers=h("admin"), json={"event": "task.created", "workflow_id": "wf1"}).status_code == 409
    _register(c)
    assert c.post("/v1/automation/bindings", headers=h("admin"), json={"event": "rm -rf", "workflow_id": "wf1"}).status_code == 422
    b = c.post("/v1/automation/bindings", headers=h("admin"), json={"event": "task.created", "workflow_id": "wf1"}).json()
    assert b["enabled"] is True and runtime.workflows.bound_hooks("t1", "task.created") == ["auterra/wf1"]
    c.post("/v1/automation/bindings", headers=h("admin"), json={"event": "task.created", "workflow_id": "wf1", "enabled": False})
    assert runtime.workflows.bound_hooks("t1", "task.created") == []
    listed = c.get("/v1/automation/bindings", headers=h("ceo")).json()
    assert len(listed["items"]) == 1 and "integration.failed" in listed["events"]

    assert c.get("/v1/automation/workflows", headers=h("sales")).status_code == 403
    assert c.get("/v1/automation/health", headers=h("t2-su")).json()["status"] == "NOT_CONFIGURED"
    calls = len(fake.calls)
    assert c.get("/v1/automation/workflows/wf1", headers=h("t2-su")).status_code == 503
    assert c.post("/v1/automation/workflows/wf1/deactivate", headers=h("t2-su")).status_code == 503
    assert len(fake.calls) == calls
    assert runtime.workflows.bound_hooks("t2", "task.created") == []


def test_engine_failures_are_sanitized(env):
    c, fake, runtime = env
    fake.down = True
    r = c.get("/v1/automation/workflows", headers=h("ceo"))
    assert r.status_code == 503 and "secret-host" not in r.text
    assert c.get("/v1/automation/health", headers=h("ceo")).json()["status"] == "DOWN"
    fake.down = False
    bad = N8nApiClient("http://n8n.internal:5678", "wrong", transport=httpx.MockTransport(fake))
    runtime.workflows.client = bad
    r = c.get("/v1/automation/workflows", headers=h("ceo"))
    assert r.status_code == 503 and "api-key" not in r.text and r.json()["error"]["details"] == {"upstream_status": 401}
    assert c.get("/v1/automation/workflows/..%2Fsecrets", headers=h("ceo")).status_code == 404


def test_fingerprint_and_lint_units():
    wf = _wf("x", "x")
    moved = copy.deepcopy(wf)
    moved["nodes"][0]["position"] = [9, 9]
    moved["nodes"][0]["id"] = "other"
    assert workflow_fingerprint(wf) == workflow_fingerprint(moved)
    changed = copy.deepcopy(wf)
    changed["connections"] = {}
    assert workflow_fingerprint(wf) != workflow_fingerprint(changed)
    rules = {v["rule"] for v in lint_workflow({"nodes": [
        {"name": "a", "type": "n8n-nodes-base.executeCommand"}, {"name": "b", "type": "n8n-nodes-community.thing"},
        {"name": "c", "type": "n8n-nodes-base.httpRequest", "parameters": {"url": "http://169.254.169.254/"}},
        {"name": "d", "type": "@n8n/n8n-nodes-langchain.toolCode"}]}, FACADE)}
    assert rules == {"FORBIDDEN_NODE", "COMMUNITY_NODE", "HTTP_ONLY_TO_BRAIN_FACADE"}
