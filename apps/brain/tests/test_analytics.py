from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Conflict, Forbidden, ValidationFailure


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_empty_analytics_reports_no_data_not_fake_zero_revenue(runtime, ctx):
    ov = runtime.analytics.overview(ctx)
    assert ov["business"]["revenue_by_currency_minor"]["status"] == "NO_DATA"
    assert ov["business"]["revenue_by_currency_minor"]["value"] is None
    assert ov["business"]["net_by_currency_minor"]["value"] is None
    assert ov["operational"]["tasks_open"] == 0 and ov["operational"]["runs_total"] == 0
    assert "NO_DATA" in ov["notice"] or "NO_DATA" in runtime.analytics.overview(ctx)["business"]["events_recorded"]["status"]


def test_immutable_events_idempotency_conflict_and_revenue_rollup(runtime, ctx, clock):
    ts = "2026-12-22T10:00:00Z"
    first = runtime.analytics.ingest_event(ctx, event_id="e1", event_type="sale.confirmed", occurred_at=ts, amount_minor=100000, currency="KZT", dimensions={"order": "o1"}, source="commerce")
    assert first["duplicate"] is False and first["amount_minor"] == 100000
    dup = runtime.analytics.ingest_event(ctx, event_id="e1", event_type="sale.confirmed", occurred_at=ts, amount_minor=100000, currency="KZT", dimensions={"order": "o1"}, source="commerce")
    assert dup["duplicate"] is True and dup["id"] == first["id"]
    with pytest.raises(Conflict):
        runtime.analytics.ingest_event(ctx, event_id="e1", event_type="sale.confirmed", occurred_at=ts, amount_minor=999999, currency="KZT", dimensions={"order": "o1"}, source="commerce")
    runtime.analytics.ingest_event(ctx, event_id="e2", event_type="order.paid", occurred_at=ts, amount_minor=5000, currency="EUR", dimensions={}, source="commerce")
    runtime.analytics.ingest_event(ctx, event_id="r1", event_type="refund.confirmed", occurred_at=ts, amount_minor=10000, currency="KZT", dimensions={}, source="commerce")
    ov = runtime.analytics.overview(ctx)
    b = ov["business"]
    assert b["revenue_by_currency_minor"]["value"] == {"EUR": 5000, "KZT": 100000}
    assert b["refunds_by_currency_minor"]["value"] == {"KZT": 10000}
    assert b["net_by_currency_minor"]["value"] == {"EUR": 5000, "KZT": 90000}
    assert b["events_recorded"]["value"] == 3


def test_operational_metrics_derived_from_brain_tables(runtime, ctx):
    runtime.tasks.create_task(ctx, title="Open task")
    done = runtime.tasks.create_task(ctx, title="Done task")
    runtime.tasks.update_status(ctx, done["id"], "IN_PROGRESS", 1)
    done = runtime.tasks.update_status(ctx, done["id"], "DONE", 2)
    run = runtime.runs.create(ctx, "executive", {"query": "x"})
    runtime.runs.execute(ctx, run.id)  # default inference unavailable -> FAILED
    ov = runtime.analytics.overview(ctx)["operational"]
    assert ov["tasks_open"] == 1 and ov["tasks_done"] == 1
    assert ov["runs_total"] == 1 and ov["runs_failed"] == 1 and ov["runs_succeeded"] == 0


def test_analytics_validation_permissions_and_tenant_isolation(runtime, tokens, ctx):
    ts = "2026-12-22T10:00:00Z"
    with pytest.raises(ValidationFailure):
        runtime.analytics.ingest_event(ctx, event_id="bad1", event_type="sale.confirmed", occurred_at=ts, amount_minor=1, currency=None)
    with pytest.raises(ValidationFailure):
        runtime.analytics.ingest_event(ctx, event_id="bad2", event_type="sale.confirmed", occurred_at=ts, amount_minor=1, currency="kzt")
    with pytest.raises(ValidationFailure):
        runtime.analytics.ingest_event(ctx, event_id="bad3", event_type="Bad Type!", occurred_at=ts)
    with pytest.raises(ValidationFailure):
        runtime.analytics.ingest_event(ctx, event_id="bad4", event_type="sale.confirmed", occurred_at="not-a-date")
    with pytest.raises(Forbidden):
        runtime.analytics.ingest_event(tokens["tok-u2"], event_id="e", event_type="sale.confirmed", occurred_at=ts)
    with pytest.raises(Forbidden):
        runtime.analytics.overview(tokens["tok-u2"])
    runtime.analytics.ingest_event(ctx, event_id="tenant1", event_type="sale.confirmed", occurred_at=ts, amount_minor=700, currency="KZT")
    assert runtime.analytics.overview(tokens["tok-t2"])["business"]["revenue_by_currency_minor"]["status"] == "NO_DATA"


def test_analytics_api(runtime):
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        body = {"event_id": "api-e1", "event_type": "sale.confirmed", "occurred_at": "2026-12-22T10:00:00Z", "amount_minor": 120000, "currency": "KZT", "dimensions": {"order": "1"}, "source": "test"}
        r = c.post("/v1/analytics/events", headers=auth("tok-owner"), json=body)
        assert r.status_code == 201 and r.json()["duplicate"] is False
        again = c.post("/v1/analytics/events", headers=auth("tok-owner"), json=body)
        assert again.status_code == 201 and again.json()["duplicate"] is True
        ov = c.get("/v1/analytics/overview", headers=auth("tok-owner"))
        assert ov.status_code == 200 and ov.json()["business"]["revenue_by_currency_minor"]["value"] == {"KZT": 120000}
        denied = c.get("/v1/analytics/overview", headers=auth("tok-u2"))
        assert denied.status_code == 403
        bad = c.post("/v1/analytics/events", headers=auth("tok-owner"), json={**body, "event_id": "api-e2", "currency": None})
        assert bad.status_code == 422
