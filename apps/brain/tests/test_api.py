from __future__ import annotations

from fastapi.testclient import TestClient
from auterra_brain.api import create_app, build_runtime


def client(runtime):
    return TestClient(create_app(runtime), raise_server_exceptions=False)


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_health_auth_and_error_envelope(runtime):
    with client(runtime) as c:
        assert c.get("/healthz").status_code == 200
        assert c.get("/readyz").json()["status"] == "ready"
        r = c.get("/v1/agents")
        assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"
        r = c.get("/v1/agents", headers=auth("bad"))
        assert r.status_code == 401
        r = c.get("/v1/agents", headers=auth("tok-owner"))
        assert r.status_code == 200 and any(a["id"] == "executive" for a in r.json()["items"])
        r = c.post("/v1/runs", headers=auth("tok-owner"), json={"agent_id": "executive"})
        assert r.status_code == 422 and r.json()["error"]["code"] == "REQUEST_VALIDATION_FAILED"


def test_api_run_memory_context_and_permissions(runtime):
    with client(runtime) as c:
        run = c.post("/v1/runs", headers=auth("tok-owner"), json={"agent_id": "executive", "input": {"query": "revenue"}})
        assert run.status_code == 201 and run.json()["state"] == "QUEUED"
        run_id = run.json()["id"]
        assert c.get(f"/v1/runs/{run_id}", headers=auth("tok-owner")).status_code == 200
        # u2 lacks brain.run? Actually has brain.run but not owner and not admin -> Forbidden.
        assert c.get(f"/v1/runs/{run_id}", headers=auth("tok-u2")).status_code == 403
        assert c.get(f"/v1/runs/{run_id}", headers=auth("tok-t2")).status_code == 404
        assert c.post(f"/v1/runs/{run_id}/execute", headers=auth("tok-owner")).json()["state"] == "FAILED"
        created = c.post("/v1/memory/items", headers=auth("tok-owner"), json={"title": "Forecast", "content": "Revenue plan for the new product line", "scope": "personal", "classification": "internal", "source_ref": "doc://1"})
        assert created.status_code == 201 and created.json()["status"] == "DRAFT"
        item_id = created.json()["id"]
        published = c.post(f"/v1/memory/items/{item_id}/publish", headers=auth("tok-owner"))
        assert published.status_code == 200 and published.json()["status"] == "PUBLISHED"
        context = c.post("/v1/context/compile", headers=auth("tok-owner"), json={"query": "revenue plan", "budget_chars": 500})
        assert context.status_code == 200 and context.json()["citations"][0]["memory_id"] == item_id
        # u2 can't see personal memory (404, not 403).
        assert c.get(f"/v1/memory/items/{item_id}", headers=auth("tok-u2")).status_code == 404


def test_api_tool_flow_and_idempotency(runtime):
    with client(runtime) as c:
        run = c.post("/v1/runs", headers=auth("tok-owner"), json={"agent_id": "executive", "input": {"query": "search"}}).json()
        assert c.post(f"/v1/runs/{run['id']}/start", headers=auth("tok-owner")).json()["state"] == "RUNNING"
        body = {"run_id": run["id"], "tool_name": "memory.search", "args": {"query": "anything"}, "idempotency_key": "api-search-1"}
        first = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json=body)
        assert first.status_code == 200 and first.json()["state"] == "EXECUTED"
        second = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json=body)
        assert second.status_code == 200 and second.json()["id"] == first.json()["id"]
        bad = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json={**body, "args": {"query": "x", "extra": True}})
        assert bad.status_code == 422
        conflict = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json={**body, "args": {"query": "different"}})
        assert conflict.status_code == 409


def test_api_approval_endpoint(runtime, tokens):
    with client(runtime) as c:
        item = runtime.memory.create_item(tokens["tok-owner"], title="Draft", content="Publish me", scope="personal", classification="internal", source_ref="doc")
        run = c.post("/v1/runs", headers=auth("tok-owner"), json={"agent_id": "executive", "input": {"query": "publish"}}).json()
        c.post(f"/v1/runs/{run['id']}/start", headers=auth("tok-owner"))
        inv = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json={"run_id": run["id"], "tool_name": "memory.publish", "args": {"item_id": item.id}, "idempotency_key": "api-pub-1"}).json()
        assert inv["state"] == "WAITING_APPROVAL"
        approval_id = inv["approval_id"]
        assert c.get(f"/v1/approvals/{approval_id}", headers=auth("tok-owner")).status_code == 200
        self_vote = c.post(f"/v1/approvals/{approval_id}/decide", headers=auth("tok-owner"), json={"decision": "APPROVE"})
        assert self_vote.status_code == 403
        vote = c.post(f"/v1/approvals/{approval_id}/decide", headers=auth("tok-u2"), json={"decision": "APPROVE"})
        assert vote.status_code == 200 and vote.json()["state"] == "APPROVED"
        done = c.post("/v1/tools/invoke", headers=auth("tok-owner"), json={"run_id": run["id"], "tool_name": "memory.publish", "args": {"item_id": item.id}, "idempotency_key": "api-pub-1"})
        assert done.status_code == 200 and done.json()["state"] == "EXECUTED"


def test_persistence_across_rebuild(tmp_path, tokens, clock):
    db = tmp_path / "persist.sqlite3"
    rt1 = build_runtime(db, tokens=tokens, clock=clock)
    run = rt1.runs.create(tokens["tok-owner"], "executive", {"query": "persist me"})
    rt2 = build_runtime(db, tokens=tokens, clock=clock)
    assert rt2.runs.get(tokens["tok-owner"], run.id).input == {"query": "persist me"}
