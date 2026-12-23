"""Signed, replay-safe inbound n8n automation contract.

n8n workflows call Brain with a service identity; each event is HMAC-signed,
timestamp-bound, schema-allowlisted and deduped by event_id through a durable
inbox. Arbitrary payload/fields are not executed.
"""
from __future__ import annotations

from datetime import datetime
import hashlib
import hmac
import json
from typing import Callable

from .analytics import AnalyticsService
from .db import Database
from .errors import BrainError, Conflict, Unauthenticated, Unavailable, ValidationFailure
from .security import AuthContext
from .tasks import TaskService
from .util import new_id, now_utc, sha256_json, to_iso


class N8nGateway:
    def __init__(self, db: Database, tasks: TaskService, analytics: AnalyticsService, service_ctx: AuthContext,
                 webhook_secret: str, *, clock: Callable[[], datetime] = now_utc, max_skew_seconds: int = 300):
        if not webhook_secret:
            raise ValueError("n8n webhook_secret is required")
        self.db = db
        self.tasks = tasks
        self.analytics = analytics
        self.ctx = service_ctx
        self.secret = webhook_secret
        self.clock = clock
        self.max_skew = max_skew_seconds

    def _verify(self, raw_body: bytes, timestamp: str | None, signature: str | None) -> None:
        if not timestamp or not signature:
            raise Unauthenticated("Missing automation signature headers")
        try:
            ts = int(timestamp)
        except Exception:
            raise Unauthenticated("Invalid automation timestamp")
        if abs(int(self.clock().timestamp()) - ts) > self.max_skew:
            raise Unauthenticated("Automation timestamp outside allowed window")
        expected = hmac.new(self.secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw_body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, signature.lower()):
            raise Unauthenticated("Invalid automation signature")

    def receive(self, raw_body: bytes, timestamp: str | None, signature: str | None) -> dict:
        self._verify(raw_body, timestamp, signature)
        try:
            body = json.loads(raw_body.decode("utf-8"))
        except Exception:
            raise ValidationFailure("Invalid automation JSON")
        if not isinstance(body, dict):
            raise ValidationFailure("Automation body must be an object")
        event_id, event_type, payload = body.get("event_id"), body.get("event_type"), body.get("payload")
        if not isinstance(event_id, str) or not 1 <= len(event_id) <= 128:
            raise ValidationFailure("event_id must be 1..128 chars")
        if event_type not in {"task.create", "task.status.update", "kpi.overview"}:
            raise ValidationFailure("Event type is not allowed")
        if event_type == "kpi.overview":
            if payload not in (None, {}):
                raise ValidationFailure("kpi.overview payload must be empty")
            payload = {}
        elif not isinstance(payload, dict):
            raise ValidationFailure("payload must be an object")
        payload_hash = sha256_json({"event_type": event_type, "payload": payload})
        now = self.clock()
        with self.db.tx() as conn:
            existing = conn.execute("SELECT * FROM automation_inbox WHERE tenant_id=? AND event_id=?", (self.ctx.principal.tenant_id, event_id)).fetchone()
            if existing is not None:
                if existing["payload_hash"] != payload_hash:
                    raise Conflict("event_id already used with different payload")
                if existing["status"] == "PROCESSING":
                    raise Conflict("Automation event is already processing")
                return {"duplicate": True, "status": existing["status"], "result": json.loads(existing["result_json"]) if existing["result_json"] else None, "error_code": existing["error_code"], "event_id": event_id}
            conn.execute("INSERT INTO automation_inbox (id,tenant_id,event_id,event_type,payload_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
                         (new_id("n8n"), self.ctx.principal.tenant_id, event_id, event_type, payload_hash, "PROCESSING", to_iso(now), to_iso(now)))
        try:
            result = self._dispatch(event_type, payload)
        except BrainError as exc:
            with self.db.tx() as conn:
                conn.execute("UPDATE automation_inbox SET status='FAILED', error_code=?, result_json=?, updated_at=? WHERE tenant_id=? AND event_id=?", (exc.code, json.dumps({"error_code": exc.code}), to_iso(self.clock()), self.ctx.principal.tenant_id, event_id))
            raise
        except Exception:
            with self.db.tx() as conn:
                conn.execute("UPDATE automation_inbox SET status='FAILED', error_code='AUTOMATION_FAILED', result_json=?, updated_at=? WHERE tenant_id=? AND event_id=?", (json.dumps({"error_code": "AUTOMATION_FAILED"}), to_iso(self.clock()), self.ctx.principal.tenant_id, event_id))
            raise Unavailable("Automation handler failed")
        with self.db.tx() as conn:
            conn.execute("UPDATE automation_inbox SET status='COMPLETED', result_json=?, updated_at=? WHERE tenant_id=? AND event_id=?", (json.dumps(result, ensure_ascii=False, sort_keys=True), to_iso(self.clock()), self.ctx.principal.tenant_id, event_id))
        return {"duplicate": False, "status": "COMPLETED", "result": result, "event_id": event_id}

    def _dispatch(self, event_type: str, payload: dict) -> dict:
        if event_type == "task.create":
            allowed = {"title", "description", "assignee_id", "department_id", "priority", "due_at", "initial_status", "source_run_id"}
            unknown = set(payload) - allowed
            if unknown:
                raise ValidationFailure("Unsupported task.create fields", details={"fields": sorted(unknown)})
            if not isinstance(payload.get("title"), str):
                raise ValidationFailure("task.create requires title")
            task = self.tasks.create_task(self.ctx, **payload, source_kind="AUTOMATION")
            return {"task": task}
        if event_type == "task.status.update":
            allowed = {"task_id", "target", "expected_version", "note"}
            unknown = set(payload) - allowed
            if unknown:
                raise ValidationFailure("Unsupported task.status.update fields", details={"fields": sorted(unknown)})
            if not isinstance(payload.get("task_id"), str) or not isinstance(payload.get("expected_version"), int) or not isinstance(payload.get("target"), str):
                raise ValidationFailure("task.status.update requires task_id, target, expected_version")
            task = self.tasks.update_status(self.ctx, payload["task_id"], payload["target"], payload["expected_version"], note=str(payload.get("note", "")))
            return {"task": task}
        if event_type == "kpi.overview":
            return {"overview": self.analytics.overview(self.ctx)}
        raise ValidationFailure("Event type is not allowed")
