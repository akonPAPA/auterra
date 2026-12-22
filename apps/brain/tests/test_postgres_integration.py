"""Real PostgreSQL integration tests.

Run with AUTERRA_TEST_POSTGRES_DSN pointing to a disposable database, e.g.:
`AUTERRA_TEST_POSTGRES_DSN=postgresql://auterra:...@127.0.0.1:55432/auterra_brain_test`.
Skipped in SQLite-only CI where no disposable PostgreSQL database is present.
"""
from __future__ import annotations

from datetime import datetime, timezone
import os

import psycopg
import pytest

from auterra_brain.api import build_runtime
from auterra_brain.errors import Conflict
from auterra_brain.security import AuthContext, Principal
from auterra_brain.util import now_utc

DSN = os.environ.get("AUTERRA_TEST_POSTGRES_DSN", "")
pytestmark = pytest.mark.skipif(not DSN, reason="AUTERRA_TEST_POSTGRES_DSN is not configured")


class Clock:
    def __init__(self):
        self.current = datetime(2026, 12, 22, 10, 0, tzinfo=timezone.utc)

    def __call__(self):
        return self.current

    def advance(self, **kwargs):
        from datetime import timedelta
        self.current += timedelta(**kwargs)


def tokens():
    owner = Principal("u1", "t1", ("sales",), frozenset({"brain.run", "brain.execute", "brain.tools.invoke", "memory.read", "memory.write", "memory.publish", "memory.review", "erp.reserve", "brain.chat.read", "brain.chat.write", "documents.read", "documents.write", "documents.review", "documents.publish"}), "confidential")
    approver = Principal("u2", "t1", (), frozenset({"brain.approve", "brain.approve.high", "memory.read"}), "internal")
    return {"owner": AuthContext(owner), "approver": AuthContext(approver)}


@pytest.fixture
def pg_runtime():
    admin = psycopg.connect(DSN, autocommit=True)
    admin.execute("DROP SCHEMA IF EXISTS public CASCADE")
    admin.execute("CREATE SCHEMA public")
    admin.close()
    clock = Clock()
    rt = build_runtime(DSN, tokens=tokens(), clock=clock)
    return rt, clock


def test_postgres_schema_migration_and_service_flow(pg_runtime):
    rt, clock = pg_runtime
    assert rt.db.backend == "postgresql" and rt.db.ready() is True
    t = tokens()
    ctx = t["owner"]
    run = rt.runs.create(ctx, "executive", {"query": "revenue plan"})
    assert run.state == "QUEUED" and rt.runs.get(ctx, run.id).id == run.id
    assert rt.runs.start(ctx, run.id).state == "RUNNING"
    # Tool idempotency + A2 approval on real PostgreSQL transactions.
    item = rt.memory.create_item(ctx, title="Revenue plan", content="Renewals and hardware revenue", scope="personal", classification="internal", source_ref="doc://rev", retention_days=5)
    assert item.status == "DRAFT"
    inv = rt.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "pg-key")
    assert inv["state"] == "WAITING_APPROVAL"
    approval = rt.tool_service.get_approval(ctx, inv["approval_id"])
    assert approval["state"] == "PENDING"
    approved = rt.tool_service.decide_approval(t["approver"], approval["id"], "APPROVE")
    assert approved["state"] == "APPROVED"
    replay = rt.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "pg-key")
    assert replay["state"] == "EXECUTED" and replay["result"]["status"] == "PUBLISHED"
    assert any(i.id == item.id for i, _ in rt.memory.search(ctx, "renewals hardware"))
    with pytest.raises(Conflict):
        rt.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": "mem_other"}, "pg-key")
    # New run with same key is an idempotency conflict, not replay.
    run2 = rt.runs.create(ctx, "executive", {"query": "other"})
    rt.runs.start(ctx, run2.id)
    with pytest.raises(Conflict):
        rt.tool_service.invoke(ctx, run2.id, "memory.publish", {"item_id": item.id}, "pg-key")


def test_postgres_scheduler_lease_ack_and_retry(pg_runtime):
    rt, clock = pg_runtime
    job, created = rt.scheduler.enqueue_once(tenant_id="t1", job_name="report", dedupe_key="k1", payload={"a": 1}, max_attempts=2)
    assert created is True
    again, created2 = rt.scheduler.enqueue_once(tenant_id="t1", job_name="report", dedupe_key="k1", payload={"a": 1})
    assert created2 is False and again["id"] == job["id"]
    first = rt.scheduler.claim_due("w1", batch=1, lease_seconds=10)[0]
    assert first["lease_owner"] == "w1" and first["attempts"] == 1
    assert rt.scheduler.claim_due("w2", batch=1, lease_seconds=10) == []
    clock.advance(seconds=11)
    second = rt.scheduler.claim_due("w2", batch=1, lease_seconds=10)[0]
    assert second["lease_owner"] == "w2" and second["attempts"] == 2
    with pytest.raises(Conflict):
        rt.scheduler.ack(job["id"], "w1")
    assert rt.scheduler.ack(job["id"], "w2")["state"] == "SUCCEEDED"
    assert rt.scheduler.claim_due("w3", batch=1) == []


def test_postgres_retention_and_context_inference(pg_runtime):
    rt, clock = pg_runtime
    ctx = tokens()["owner"]
    item = rt.memory.create_item(ctx, title="Temporary", content="ephemeral data", scope="personal", classification="internal", source_ref="doc://tmp", retention_days=1)
    rt.memory.publish(ctx, item.id)
    compiled = rt.memory.compile_context(ctx, "ephemeral data")
    assert compiled["citations"][0]["memory_id"] == item.id
    clock.advance(days=2)
    assert rt.memory.search(ctx, "ephemeral data") == []
    assert rt.memory.compile_context(ctx, "ephemeral data")["insufficient_evidence"] is True


def test_postgres_telegram_webhook_dedupe_and_reply(pg_runtime):
    from auterra_brain.inference import InferenceRequest, InferenceResponse
    from auterra_brain.telegram import TelegramService

    class Fixed:
        def complete(self, request: InferenceRequest):
            return InferenceResponse(text="ok from local", model="test")

    class Transport:
        def __init__(self): self.sent = []
        def send_message(self, chat_id, text): self.sent.append((chat_id, text))

    rt, clock = pg_runtime
    ctx = tokens()["owner"]
    transport = Transport()
    service = TelegramService(rt.db, rt.chat, transport, "secret", {"-100": "executive"}, {"42": ctx}, Fixed(), clock=clock)
    update = {"update_id": 9001, "message": {"message_id": 1, "chat": {"id": -100}, "from": {"id": 42}, "text": "Revenue?"}}
    assert service.handle_update(update, "secret")["status"] == "SENT"
    assert transport.sent == [("-100", "ok from local")]
    assert service.handle_update(update, "secret")["duplicate"] is True and len(transport.sent) == 1
    assert len(rt.chat.list_messages(ctx, rt.chat.list_conversations(ctx)[0]["id"])) == 2


def test_postgres_audit_hash_chain_and_immutable_triggers(pg_runtime):
    rt, clock = pg_runtime
    a = rt.audit.append("t1", "u1", "test.one", "SUCCESS", detail={"n": 1})
    b = rt.audit.append("t1", "u1", "test.two", "SUCCESS", detail={"n": 2})
    assert a["prev_hash"] == "0" * 64 and b["prev_hash"] == a["entry_hash"]
    assert rt.audit.verify_chain("t1") is True
    with pytest.raises(Exception):
        with rt.db.tx() as conn:
            conn.execute("UPDATE audit_log SET action='tamper' WHERE id=?", (a["id"],))
    with pytest.raises(Exception):
        with rt.db.tx() as conn:
            conn.execute("DELETE FROM audit_log WHERE id=?", (a["id"],))
    assert rt.audit.verify_chain("t1") is True


def test_postgres_document_full_text_search_and_acl(pg_runtime):
    rt, clock = pg_runtime
    ctx = tokens()["owner"]
    doc = rt.documents.create_document(ctx, filename="warehouse.txt", mime="text/plain", content=b"Invoice SKU-FTS-42 quantity 7 delivered to dock", scope="department", department_id="sales", classification="internal", source_ref="upload")
    rt.documents.extract(ctx, doc["id"]); rt.documents.publish(ctx, doc["id"])
    hits = rt.documents.search(ctx, "SKU-FTS-42")
    assert len(hits) == 1 and hits[0]["id"] == doc["id"] and "SKU-FTS-42" in hits[0]["snippet"] and hits[0]["score"] > 0
    other_dept = AuthContext(Principal("u8", "t1", ("warehouse",), frozenset({"documents.read"}), "internal"))
    assert rt.documents.search(other_dept, "SKU-FTS-42") == []
    assert rt.documents.search(ctx, "unrelatedterm") == []
