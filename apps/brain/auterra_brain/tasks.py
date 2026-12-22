"""Versioned corporate tasks with explicit transitions and audit events."""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .security import AuthContext
from .util import canonical_json, from_iso, new_id, now_utc, to_iso

STATUSES = ("BACKLOG", "TODO", "IN_PROGRESS", "WAITING_APPROVAL", "BLOCKED", "DONE", "CANCELLED")
PRIORITIES = ("LOW", "MEDIUM", "HIGH", "CRITICAL")
TRANSITIONS = {
    "BACKLOG": {"TODO", "CANCELLED"},
    "TODO": {"IN_PROGRESS", "BLOCKED", "CANCELLED"},
    "IN_PROGRESS": {"WAITING_APPROVAL", "BLOCKED", "DONE", "CANCELLED"},
    "WAITING_APPROVAL": {"IN_PROGRESS", "BLOCKED", "DONE", "CANCELLED"},
    "BLOCKED": {"TODO", "IN_PROGRESS", "CANCELLED"},
    "DONE": set(),
    "CANCELLED": set(),
}


def _task(row) -> dict:
    return dict(row)


class TaskService:
    def __init__(self, db: Database, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.clock = clock

    def _can_read(self, ctx: AuthContext, task: dict) -> bool:
        p = ctx.principal
        return p.tenant_id == task["tenant_id"] and (p.has("brain.admin") or p.has("brain.tasks.read_all") or task["created_by"] == p.id or task["assignee_id"] == p.id or (task["department_id"] is not None and task["department_id"] in p.department_ids))

    def _can_write(self, ctx: AuthContext, task: dict) -> bool:
        p = ctx.principal
        return p.has("brain.admin") or p.has("brain.tasks.write_all") or task["created_by"] == p.id or task["assignee_id"] == p.id

    def _event(self, conn, task_id: str, actor_id: str, kind: str, detail: dict, now: datetime) -> None:
        conn.execute("INSERT INTO task_events (task_id,actor_id,kind,detail_json,created_at) VALUES (?,?,?,?,?)", (task_id, actor_id, kind, canonical_json(detail), to_iso(now)))

    def create_task(self, ctx: AuthContext, *, title: str, description: str = "", assignee_id: str | None = None,
                    department_id: str | None = None, priority: str = "MEDIUM", due_at: str | None = None,
                    initial_status: str = "TODO", source_run_id: str | None = None) -> dict:
        ctx.require("brain.tasks.write")
        if not title or not title.strip() or len(title) > 300:
            raise ValidationFailure("title must be 1..300 chars")
        if priority not in PRIORITIES:
            raise ValidationFailure("invalid priority")
        if initial_status not in {"BACKLOG", "TODO"}:
            raise ValidationFailure("initial_status must be BACKLOG or TODO")
        if due_at is not None:
            try:
                from_iso(due_at)
            except Exception:
                raise ValidationFailure("due_at must be ISO-8601 UTC")
        if assignee_id is not None and not str(assignee_id).strip():
            raise ValidationFailure("assignee_id must be non-empty")
        now = self.clock()
        tid = new_id("task")
        with self.db.tx() as conn:
            conn.execute("INSERT INTO tasks (id,tenant_id,title,description,assignee_id,department_id,status,priority,due_at,created_by,source_run_id,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (tid, ctx.principal.tenant_id, title.strip(), description[:20_000], assignee_id, department_id, initial_status, priority, due_at, ctx.principal.id, source_run_id, 1, to_iso(now), to_iso(now)))
            self._event(conn, tid, ctx.principal.id, "created", {"status": initial_status, "assignee_id": assignee_id}, now)
            return _task(conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone())

    def get_task(self, ctx: AuthContext, task_id: str) -> dict:
        ctx.require("brain.tasks.read")
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        if row is None:
            raise NotFound("Task not found")
        task = _task(row)
        if not self._can_read(ctx, task):
            raise NotFound("Task not found")
        return task

    def update_status(self, ctx: AuthContext, task_id: str, target: str, expected_version: int, *, note: str = "") -> dict:
        ctx.require("brain.tasks.write")
        if target not in STATUSES:
            raise ValidationFailure("invalid task status")
        now = self.clock()
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
            if row is None:
                raise NotFound("Task not found")
            task = _task(row)
            if task["tenant_id"] != ctx.principal.tenant_id or not self._can_read(ctx, task):
                raise NotFound("Task not found")
            if not self._can_write(ctx, task):
                raise Forbidden("Only creator, assignee or authorized admin may change task")
            if task["version"] != expected_version:
                raise Conflict("Task version is stale")
            if target not in TRANSITIONS.get(task["status"], set()):
                raise Conflict(f"Transition {task['status']} -> {target} is not allowed")
            cur = conn.execute("UPDATE tasks SET status=?, version=version+1, updated_at=? WHERE id=? AND version=?", (target, to_iso(now), task_id, expected_version))
            if cur.rowcount != 1:
                raise Conflict("Concurrent task update")
            self._event(conn, task_id, ctx.principal.id, "status_changed", {"from": task["status"], "to": target, "note": note[:2000]}, now)
            return _task(conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())

    def assign(self, ctx: AuthContext, task_id: str, assignee_id: str, expected_version: int) -> dict:
        ctx.require("brain.tasks.assign")
        if not assignee_id or not assignee_id.strip():
            raise ValidationFailure("assignee_id is required")
        now = self.clock()
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
            if row is None:
                raise NotFound("Task not found")
            task = _task(row)
            if task["tenant_id"] != ctx.principal.tenant_id or not self._can_read(ctx, task):
                raise NotFound("Task not found")
            if not (ctx.principal.has("brain.admin") or ctx.principal.has("brain.tasks.write_all") or task["created_by"] == ctx.principal.id):
                raise Forbidden("Only creator or authorized manager may assign task")
            if task["version"] != expected_version:
                raise Conflict("Task version is stale")
            conn.execute("UPDATE tasks SET assignee_id=?, version=version+1, updated_at=? WHERE id=? AND version=?", (assignee_id, to_iso(now), task_id, expected_version))
            self._event(conn, task_id, ctx.principal.id, "assigned", {"assignee_id": assignee_id}, now)
            return _task(conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())

    def list_tasks(self, ctx: AuthContext, *, status: str | None = None, assignee_id: str | None = None) -> list[dict]:
        ctx.require("brain.tasks.read")
        if status is not None and status not in STATUSES:
            raise ValidationFailure("invalid task status")
        clauses = ["tenant_id=?"]
        params: list = [ctx.principal.tenant_id]
        if status:
            clauses.append("status=?")
            params.append(status)
        if assignee_id:
            clauses.append("assignee_id=?")
            params.append(assignee_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM tasks WHERE " + " AND ".join(clauses) + " ORDER BY created_at DESC", tuple(params)).fetchall()
        return [t for t in (_task(r) for r in rows) if self._can_read(ctx, t)]

    def events(self, ctx: AuthContext, task_id: str) -> list[dict]:
        self.get_task(ctx, task_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM task_events WHERE task_id=? ORDER BY id", (task_id,)).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["detail"] = json.loads(item.pop("detail_json"))
            result.append(item)
        return result
