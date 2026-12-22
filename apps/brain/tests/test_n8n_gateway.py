from __future__ import annotations

import hashlib
import hmac
import json

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Conflict, Unauthenticated, ValidationFailure
from auterra_brain.n8n_gateway import N8nGateway
from auterra_brain.security import AuthContext, Principal

SECRET = "n8n-webhook-secret-test"


def gateway(runtime, clock):
    principal = Principal("automation:n8n", "t1", (), frozenset({"brain.tasks.write", "brain.tasks.write_all", "brain.tasks.read_all", "analytics.read"}), "internal")
    return N8nGateway(runtime.db, runtime.tasks, runtime.analytics, AuthContext(principal), SECRET, clock=clock)


def signed(clock, event_id, event_type, payload, *, delta=0, secret=SECRET):
    raw = json.dumps({"event_id": event_id, "event_type": event_type, "payload": payload}, ensure_ascii=False, separators=(",", ":")).encode()
    ts = str(int(clock().timestamp()) + delta)
    sig = hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return raw, ts, sig


def test_n8n_signed_task_create_idempotent_replay_and_conflict(runtime, clock, ctx):
    gw = gateway(runtime, clock)
    raw, ts, sig = signed(clock, "n8n-1", "task.create", {"title": "Call supplier", "priority": "HIGH", "description": "from n8n"})
    result = gw.receive(raw, ts, sig)
    assert result["status"] == "COMPLETED" and result["duplicate"] is False
    task = result["result"]["task"]
    assert task["title"] == "Call supplier" and task["created_by"] == "automation:n8n" and task["version"] == 1
    replay = gw.receive(raw, ts, sig)
    assert replay["duplicate"] is True and replay["result"]["task"]["id"] == task["id"]
    assert len(runtime.tasks.list_tasks(ctx)) == 1
    raw2, ts2, sig2 = signed(clock, "n8n-1", "task.create", {"title": "Different title"})
    with pytest.raises(Conflict):
        gw.receive(raw2, ts2, sig2)
    raw3, ts3, sig3 = signed(clock, "n8n-2", "task.create", {"title": "Bad field", "admin": True})
    with pytest.raises(ValidationFailure):
        gw.receive(raw3, ts3, sig3)
    replay_failed = gw.receive(raw3, ts3, sig3)
    assert replay_failed["duplicate"] is True and replay_failed["status"] == "FAILED" and replay_failed["error_code"] == "VALIDATION_FAILED"


def test_n8n_task_status_update_and_kpi_overview(runtime, clock, ctx):
    gw = gateway(runtime, clock)
    created = gw.receive(*signed(clock, "s-create", "task.create", {"title": "Report"}))["result"]["task"]
    updated = gw.receive(*signed(clock, "s-update", "task.status.update", {"task_id": created["id"], "target": "IN_PROGRESS", "expected_version": 1, "note": "n8n"})).get("result")
    # result of gateway is {"duplicate":False,"status":...,"result":{...}}
    assert updated is not None
    task = runtime.tasks.get_task(ctx, created["id"])
    assert task["status"] == "IN_PROGRESS" and task["version"] == 2
    # replay status update does not double increment
    replay = gw.receive(*signed(clock, "s-update", "task.status.update", {"task_id": created["id"], "target": "IN_PROGRESS", "expected_version": 1, "note": "n8n"}))
    assert replay["duplicate"] is True and runtime.tasks.get_task(ctx, created["id"])["version"] == 2
    invalid = signed(clock, "s-invalid", "task.status.update", {"task_id": created["id"], "target": "TODO", "expected_version": 2})
    with pytest.raises(Conflict):
        gw.receive(*invalid)
    ov = gw.receive(*signed(clock, "s-kpi", "kpi.overview", {}))
    assert ov["status"] == "COMPLETED" and ov["result"]["overview"]["operational"]["tasks_open"] == 1
    assert ov["result"]["overview"]["business"]["revenue_by_currency_minor"]["status"] == "NO_DATA"


def test_n8n_signature_timestamp_and_payload_validation(runtime, clock, ctx):
    gw = gateway(runtime, clock)
    raw, ts, sig = signed(clock, "sig-1", "kpi.overview", {})
    with pytest.raises(Unauthenticated):
        gw.receive(raw, ts, sig[:-1] + ("0" if sig[-1] != "0" else "1"))
    with pytest.raises(Unauthenticated):
        gw.receive(raw, ts, "0" * 64)
    with pytest.raises(Unauthenticated):
        gw.receive(raw, None, sig)
    old = signed(clock, "sig-old", "kpi.overview", {}, delta=-301)
    with pytest.raises(Unauthenticated):
        gw.receive(*old)
    future = signed(clock, "sig-future", "kpi.overview", {}, delta=301)
    with pytest.raises(Unauthenticated):
        gw.receive(*future)
    raw_bad = b"not-json"
    ts_bad = str(int(clock().timestamp()))
    sig_bad = hmac.new(SECRET.encode(), ts_bad.encode() + b"." + raw_bad, hashlib.sha256).hexdigest()
    with pytest.raises(ValidationFailure):
        gw.receive(raw_bad, ts_bad, sig_bad)
    bad_type = signed(clock, "sig-type", "shell.exec", {})
    with pytest.raises(ValidationFailure):
        gw.receive(*bad_type)
    unknown = signed(clock, "sig-event", "kpi.overview", {"extra": 1})
    with pytest.raises(ValidationFailure):
        gw.receive(*unknown)


def test_n8n_webhook_api_signature_success_and_failure(runtime, clock):
    gw = gateway(runtime, clock)
    runtime.n8n_gateway = gw
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        raw, ts, sig = signed(clock, "api-1", "task.create", {"title": "API automation task"})
        headers = {"X-Auterra-Timestamp": ts, "X-Auterra-Signature": sig, "Content-Type": "application/json"}
        ok = c.post("/v1/integrations/n8n/webhook", headers=headers, content=raw)
        assert ok.status_code == 200 and ok.json()["status"] == "COMPLETED"
        bad = c.post("/v1/integrations/n8n/webhook", headers={**headers, "X-Auterra-Signature": "0" * 64}, content=raw)
        assert bad.status_code == 401
        missing = c.post("/v1/integrations/n8n/webhook", content=raw)
        assert missing.status_code == 401
        runtime.n8n_gateway = None
        unconfigured = c.post("/v1/integrations/n8n/webhook", headers=headers, content=raw)
        assert unconfigured.status_code == 404
