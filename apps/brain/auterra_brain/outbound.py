"""CRM → automation event outbox.

Events are derived from already-committed domain rows (task_events, documents, overdue tasks), so an
event exists only if its business write committed. Delivery goes through the durable jobs queue
(dedupe, lease, retry with backoff) to the webhook of each enabled, registered binding. Bodies are
HMAC-signed with the shared automation secret; confidential document metadata is never sent.
"""
from __future__ import annotations

from datetime import datetime, timedelta
import hashlib
import hmac
import logging
import threading
from typing import Callable

import httpx

from .db import Database
from .scheduler import Scheduler
from .util import canonical_json, from_iso, now_utc, sha256_text, to_iso
from .workflows import WorkflowService

log = logging.getLogger("auterra.brain.outbound")

JOB_NAME = "automation.dispatch"
# Commits may land out of id/time order; re-reading an overlap window is safe because job dedupe keys are unique.
OVERLAP = timedelta(seconds=60)
_OPEN_DOC_CLASSES = ("public", "internal")


class AutomationOutbox:
    def __init__(self, db: Database, scheduler: Scheduler, workflows: WorkflowService, *, origin: str, run_token: str, signing_secret: str,
                 transport: httpx.BaseTransport | None = None, clock: Callable[[], datetime] = now_utc, timeout: float = 10.0):
        if not signing_secret:
            raise ValueError("automation signing secret is required")
        self.db, self.scheduler, self.workflows = db, scheduler, workflows
        self.webhooks = origin.rstrip("/") + "/studio/webhook/"
        self.run_token, self.secret, self.transport, self.clock, self.timeout = run_token, signing_secret, transport, clock, timeout

    def emit(self, tenant_id: str, event: str, subject_key: str, data: dict, occurred_at: str | None = None) -> int:
        queued = 0
        for hook in self.workflows.bound_hooks(tenant_id, event):
            event_id = sha256_text(f"{tenant_id}|{event}|{subject_key}|{hook}")
            payload = {"event_id": event_id, "event": event, "hook": hook, "occurred_at": occurred_at or to_iso(self.clock()), "data": data}
            _, created = self.scheduler.enqueue_once(tenant_id=tenant_id, job_name=JOB_NAME, dedupe_key=f"automation:{event_id}", payload=payload, max_attempts=8)
            queued += int(created)
        return queued

    def _watermark(self, name: str) -> str:
        with self.db.read() as conn:
            row = conn.execute("SELECT value FROM automation_watermarks WHERE name=?", (name,)).fetchone()
        return row["value"] if row else to_iso(self.clock() - OVERLAP)

    def _advance(self, name: str, value: str) -> None:
        with self.db.tx() as conn:
            conn.execute("DELETE FROM automation_watermarks WHERE name=?", (name,))
            conn.execute("INSERT INTO automation_watermarks (name,value,updated_at) VALUES (?,?,?)", (name, value, to_iso(self.clock())))

    def collect(self, *, batch: int = 500) -> int:
        queued, now = 0, self.clock()
        since = to_iso(from_iso(self._watermark("task_events")) - OVERLAP)
        with self.db.read() as conn:
            rows = conn.execute("SELECT e.task_id, e.created_at, t.tenant_id, t.title, t.priority, t.assignee_id, t.department_id, t.due_at FROM task_events e "
                                "JOIN tasks t ON t.id=e.task_id WHERE e.kind='created' AND e.created_at>=? ORDER BY e.created_at, e.id LIMIT ?", (since, batch)).fetchall()
        for r in rows:
            queued += self.emit(r["tenant_id"], "task.created", r["task_id"], {"task_id": r["task_id"], "title": r["title"][:200], "priority": r["priority"],
                                "assignee_id": r["assignee_id"], "department_id": r["department_id"], "due_at": r["due_at"]}, r["created_at"])
        if rows:
            self._advance("task_events", rows[-1]["created_at"])

        since = to_iso(from_iso(self._watermark("documents")) - OVERLAP)
        with self.db.read() as conn:
            docs = conn.execute("SELECT id, tenant_id, filename, classification, scope, created_at FROM documents WHERE created_at>=? ORDER BY created_at, id LIMIT ?", (since, batch)).fetchall()
        for d in docs:
            data = {"document_id": d["id"], "classification": d["classification"], "scope": d["scope"]}
            if d["classification"] in _OPEN_DOC_CLASSES:
                data["filename"] = d["filename"][:200]
            queued += self.emit(d["tenant_id"], "document.uploaded", d["id"], data, d["created_at"])
        if docs:
            self._advance("documents", docs[-1]["created_at"])

        with self.db.read() as conn:
            overdue = conn.execute("SELECT id, tenant_id, title, assignee_id, department_id, due_at, status FROM tasks WHERE due_at IS NOT NULL AND due_at<? "
                                   "AND status NOT IN ('DONE','CANCELLED') ORDER BY due_at, id LIMIT ?", (to_iso(now), batch)).fetchall()
        for t in overdue:
            queued += self.emit(t["tenant_id"], "task.overdue", f"{t['id']}@{t['due_at']}", {"task_id": t["id"], "title": t["title"][:200], "status": t["status"],
                                "assignee_id": t["assignee_id"], "department_id": t["department_id"], "due_at": t["due_at"]})
        return queued

    def sign(self, timestamp: str, body: bytes) -> str:
        return hmac.new(self.secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()

    def deliver(self, *, worker_id: str = "automation-outbox", batch: int = 20) -> dict:
        result = {"delivered": 0, "failed": 0}
        for job in self.scheduler.claim_due(worker_id, batch=batch, lease_seconds=60, job_name=JOB_NAME):
            payload = job["payload"]
            body = canonical_json({k: payload[k] for k in ("event_id", "event", "occurred_at", "data")}).encode()
            ts = str(int(self.clock().timestamp()))
            headers = {"Content-Type": "application/json", "X-Auterra-Event": payload["event"], "X-Auterra-Timestamp": ts,
                       "X-Auterra-Signature": self.sign(ts, body), "X-Auterra-Run-Token": self.run_token}
            try:
                with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                    status = client.post(self.webhooks + payload["hook"], content=body, headers=headers).status_code
                error = None if 200 <= status < 300 else f"HTTP_{status}"
            except httpx.HTTPError:
                error = "UNREACHABLE"
            if error is None:
                self.scheduler.ack(job["id"], worker_id)
                result["delivered"] += 1
            else:
                self.scheduler.fail(job["id"], worker_id, error_code=error)
                result["failed"] += 1
                log.warning("automation delivery failed event=%s hook=%s error=%s", payload["event"], payload["hook"], error)
        return result

    def run_forever(self, stop: threading.Event, *, interval_seconds: float = 15.0) -> None:
        while not stop.is_set():
            try:
                self.collect()
                self.deliver()
            except Exception:
                log.exception("automation outbox cycle failed")
            stop.wait(interval_seconds)
