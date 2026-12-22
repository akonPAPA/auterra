from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Forbidden


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_audit_hash_chain_tenant_isolation_and_immutability(runtime, ctx, tokens, clock):
    a = runtime.audit.append("t1", "u1", "task.created", "SUCCESS", resource_type="task", resource_id="t-1", detail={"title": "one"})
    assert a["prev_hash"] == "0" * 64 and len(a["entry_hash"]) == 64
    clock.advance(seconds=1)
    b = runtime.audit.append("t1", "u1", "task.updated", "SUCCESS", resource_type="task", resource_id="t-1", detail={"title": "two"})
    assert b["prev_hash"] == a["entry_hash"] and b["entry_hash"] != a["entry_hash"]
    c = runtime.audit.append("t2", "u9", "task.created", "SUCCESS")
    assert c["prev_hash"] == "0" * 64
    assert runtime.audit.verify_chain("t1") is True and runtime.audit.verify_chain("t2") is True
    listed = runtime.audit.list(ctx, limit=10)
    assert [x["action"] for x in listed] == ["task.updated", "task.created"]
    assert listed[0]["detail"] == {"title": "two"}
    assert runtime.audit.list(tokens["tok-t2"])[0]["action"] == "task.created"
    with pytest.raises(Forbidden):
        runtime.audit.list(tokens["tok-u2"])
    # Database trigger must reject both UPDATE and DELETE even when called directly.
    with pytest.raises(Exception):
        with runtime.db.tx() as conn:
            conn.execute("UPDATE audit_log SET action='tampered' WHERE id=?", (a["id"],))
    with pytest.raises(Exception):
        with runtime.db.tx() as conn:
            conn.execute("DELETE FROM audit_log WHERE id=?", (a["id"],))
    assert runtime.audit.verify_chain("t1") is True and len(runtime.audit.list(ctx)) == 2


def test_api_middleware_audits_authenticated_mutations_and_failures(runtime):
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        created = c.post("/v1/tasks", headers=auth("tok-owner"), json={"title": "Audited task", "priority": "MEDIUM"})
        assert created.status_code == 201
        tid = created.json()["id"]
        # Stale version leads to a 409 business failure; both actions must be audited in the chain.
        conflict = c.post(f"/v1/tasks/{tid}/status", headers=auth("tok-owner"), json={"target": "IN_PROGRESS", "expected_version": 999, "note": "x"})
        assert conflict.status_code == 409
        unauthenticated = c.post("/v1/tasks", json={"title": "no auth"})
        assert unauthenticated.status_code == 401
        logs = c.get("/v1/audit/events", headers=auth("tok-owner"))
        assert logs.status_code == 200 and logs.json()["chain_valid"] is True
        items = logs.json()["items"]
        actions = [(x["action"], x["outcome"]) for x in items]
        assert ("POST /v1/tasks", "SUCCESS") in actions
        assert ("POST /v1/tasks/{task_id}/status", "ERROR_409") in actions
        assert all(x["actor_id"] == "u1" for x in items)
        assert all(x["action"] != "POST /v1/tasks" or x["outcome"] == "SUCCESS" for x in items)
        # unauthenticated mutation never wrote an audit entry for anonymous actor
        assert all(x["actor_id"] == "u1" for x in items)
        denied = c.get("/v1/audit/events", headers=auth("tok-u2"))
        assert denied.status_code == 403
