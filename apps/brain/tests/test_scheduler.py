from __future__ import annotations

from datetime import timedelta
import pytest

from auterra_brain.errors import Conflict


def test_enqueue_once_dedup_and_conflict(runtime):
    job, created = runtime.scheduler.enqueue_once(tenant_id="t1", job_name="morning_report", dedupe_key="t1:2026-12-22", payload={"a": 1})
    assert created is True and job["state"] == "QUEUED"
    again, created2 = runtime.scheduler.enqueue_once(tenant_id="t1", job_name="morning_report", dedupe_key="t1:2026-12-22", payload={"a": 1})
    assert created2 is False and again["id"] == job["id"]
    with pytest.raises(Conflict):
        runtime.scheduler.enqueue_once(tenant_id="t1", job_name="other", dedupe_key="t1:2026-12-22", payload={})


def test_lease_claim_expiry_reclaim_and_ack_ownership(runtime, clock):
    job, _ = runtime.scheduler.enqueue_once(tenant_id="t1", job_name="report", dedupe_key="d1", payload={"x": 1})
    first = runtime.scheduler.claim_due("w1", batch=10, lease_seconds=30)
    assert len(first) == 1 and first[0]["id"] == job["id"] and first[0]["lease_owner"] == "w1" and first[0]["attempts"] == 1
    assert runtime.scheduler.claim_due("w2", batch=10, lease_seconds=30) == []
    clock.advance(seconds=31)
    second = runtime.scheduler.claim_due("w2", batch=10, lease_seconds=30)
    assert len(second) == 1 and second[0]["lease_owner"] == "w2" and second[0]["attempts"] == 2
    with pytest.raises(Conflict):
        runtime.scheduler.ack(job["id"], "w1")
    acked = runtime.scheduler.ack(job["id"], "w2")
    assert acked["state"] == "SUCCEEDED"


def test_retry_backoff_and_max_attempts(runtime, clock):
    job, _ = runtime.scheduler.enqueue_once(tenant_id="t1", job_name="email", dedupe_key="d2", payload={}, max_attempts=2)
    claimed = runtime.scheduler.claim_due("w1", batch=1, lease_seconds=30)[0]
    failed = runtime.scheduler.fail(job["id"], "w1", error_code="TEMP")
    assert failed["state"] == "QUEUED" and failed["last_error"] == "TEMP"
    assert runtime.scheduler.claim_due("w2", batch=1) == []
    clock.advance(seconds=failed and 3)
    second = runtime.scheduler.claim_due("w2", batch=1, lease_seconds=30)[0]
    assert second["attempts"] == 2
    final = runtime.scheduler.fail(job["id"], "w2", error_code="TEMP2")
    assert final["state"] == "FAILED" and final["attempts"] == 2
    assert runtime.scheduler.claim_due("w3", batch=1) == []
