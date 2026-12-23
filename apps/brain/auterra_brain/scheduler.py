"""Durable singleton-style job scheduler with dedupe, lease expiry and retry."""
from __future__ import annotations

from datetime import datetime, timedelta
import json
from typing import Callable

from .db import Database
from .errors import Conflict, NotFound, ValidationFailure
from .util import canonical_json, from_iso, new_id, now_utc, to_iso


def _job(row) -> dict:
    data = dict(row)
    data["payload"] = json.loads(data.pop("payload_json"))
    return data


class Scheduler:
    def __init__(self, db: Database, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.clock = clock

    def enqueue_once(self, *, tenant_id: str, job_name: str, dedupe_key: str, payload: dict,
                     available_at: datetime | None = None, max_attempts: int = 3) -> tuple[dict, bool]:
        if not tenant_id or not job_name or not dedupe_key or not isinstance(payload, dict):
            raise ValidationFailure("tenant_id, job_name, dedupe_key and payload are required")
        if max_attempts < 1 or max_attempts > 20:
            raise ValidationFailure("max_attempts must be 1..20")
        now = self.clock()
        due = available_at or now
        with self.db.tx() as conn:
            cur = conn.execute(
                "INSERT OR IGNORE INTO jobs (id,tenant_id,job_name,dedupe_key,payload_json,state,attempts,max_attempts,available_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (new_id("job"), tenant_id, job_name, dedupe_key, canonical_json(payload), "QUEUED", 0, max_attempts, to_iso(due), to_iso(now), to_iso(now)),
            )
            created = cur.rowcount == 1
            row = conn.execute("SELECT * FROM jobs WHERE dedupe_key=?", (dedupe_key,)).fetchone()
            if row["tenant_id"] != tenant_id or row["job_name"] != job_name:
                raise Conflict("dedupe_key belongs to another job/tenant")
            return _job(row), created

    def claim_due(self, worker_id: str, *, batch: int = 10, lease_seconds: int = 30, job_name: str | None = None) -> list[dict]:
        if not worker_id or batch < 1 or batch > 100 or lease_seconds < 1:
            raise ValidationFailure("invalid worker/batch/lease")
        now = self.clock()
        claimed: list[dict] = []
        with self.db.tx() as conn:
            name_clause, name_params = (" AND job_name=?", (job_name,)) if job_name else ("", ())
            rows = conn.execute(
                "SELECT * FROM jobs WHERE ((state='QUEUED' AND available_at<=?) OR (state='RUNNING' AND lease_until IS NOT NULL AND lease_until<=?))" + name_clause + " ORDER BY available_at,id LIMIT ?",
                (to_iso(now), to_iso(now), *name_params, batch),
            ).fetchall()
            for row in rows:
                if row["attempts"] >= row["max_attempts"]:
                    conn.execute("UPDATE jobs SET state='FAILED', lease_owner=NULL, lease_until=NULL, last_error='MAX_ATTEMPTS', updated_at=? WHERE id=?", (to_iso(now), row["id"]))
                    continue
                lease_until = now + timedelta(seconds=lease_seconds)
                cur = conn.execute(
                    "UPDATE jobs SET state='RUNNING', lease_owner=?, lease_until=?, attempts=attempts+1, updated_at=? WHERE id=? AND state=? AND attempts=?",
                    (worker_id, to_iso(lease_until), to_iso(now), row["id"], row["state"], row["attempts"]),
                )
                if cur.rowcount == 1:
                    claimed.append(_job(conn.execute("SELECT * FROM jobs WHERE id=?", (row["id"],)).fetchone()))
        return claimed

    def _owned(self, conn, job_id: str, worker_id: str, now: datetime):
        row = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row is None:
            raise NotFound("Job not found")
        if row["state"] != "RUNNING" or row["lease_owner"] != worker_id:
            raise Conflict("Job is not owned by this worker")
        if row["lease_until"] is None or from_iso(row["lease_until"]) <= now:
            raise Conflict("Worker lease has expired")
        return row

    def ack(self, job_id: str, worker_id: str) -> dict:
        now = self.clock()
        with self.db.tx() as conn:
            row = self._owned(conn, job_id, worker_id, now)
            conn.execute("UPDATE jobs SET state='SUCCEEDED', lease_until=NULL, updated_at=? WHERE id=? AND state='RUNNING' AND lease_owner=?", (to_iso(now), job_id, worker_id))
            return _job(conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone())

    def fail(self, job_id: str, worker_id: str, *, error_code: str = "JOB_FAILED", retry: bool = True) -> dict:
        now = self.clock()
        with self.db.tx() as conn:
            row = self._owned(conn, job_id, worker_id, now)
            if retry and row["attempts"] < row["max_attempts"]:
                delay = min(300, 2 ** min(row["attempts"], 8))
                available = now + timedelta(seconds=delay)
                conn.execute("UPDATE jobs SET state='QUEUED', available_at=?, lease_owner=NULL, lease_until=NULL, last_error=?, updated_at=? WHERE id=? AND state='RUNNING' AND lease_owner=?",
                             (to_iso(available), error_code[:64], to_iso(now), job_id, worker_id))
            else:
                conn.execute("UPDATE jobs SET state='FAILED', lease_owner=NULL, lease_until=NULL, last_error=?, updated_at=? WHERE id=? AND state='RUNNING' AND lease_owner=?",
                             (error_code[:64], to_iso(now), job_id, worker_id))
            return _job(conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone())

    def get(self, job_id: str) -> dict:
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row is None:
            raise NotFound("Job not found")
        return _job(row)
