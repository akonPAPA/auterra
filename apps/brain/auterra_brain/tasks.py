"""Versioned corporate tasks with explicit transitions and audit events."""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .pagination import MAX_LIMIT, clamp_limit, decode_cursor, page
from .security import AuthContext
from .util import canonical_json, from_iso, new_id, now_utc, to_iso

STATUSES = ("BACKLOG", "TODO", "IN_PROGRESS", "WAITING_APPROVAL", "BLOCKED", "DONE", "CANCELLED")
PRIORITIES = ("LOW", "MEDIUM", "HIGH", "CRITICAL")
SOURCE_KINDS = ("MANUAL", "AGENT", "AUTOMATION")
VIEWS = ("mine", "created", "overdue")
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


def visibility_clause(principal, alias: str = "") -> tuple[str, list]:
    """SQL fragment + params restricting tasks to what the principal may read (same rule as _can_read)."""
    a = f"{alias}." if alias else ""
    clauses, params = [f"{a}tenant_id=?"], [principal.tenant_id]
    if not (principal.has("brain.admin") or principal.has("brain.tasks.read_all")):
        acl, acl_params = [f"{a}created_by=?", f"{a}assignee_id=?"], [principal.id, principal.id]
        if principal.department_ids:
            acl.append(f"{a}department_id IN (" + ",".join("?" * len(principal.department_ids)) + ")")
            acl_params += list(principal.department_ids)
        clauses.append("(" + " OR ".join(acl) + ")")
        params += acl_params
    return " AND ".join(clauses), params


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
                    initial_status: str = "TODO", source_run_id: str | None = None, source_kind: str | None = None) -> dict:
        """source_kind is never taken from public DTOs: internal callers (n8n gateway) pass it, otherwise it is derived."""
        ctx.require("brain.tasks.write")
        kind = source_kind or ("AGENT" if source_run_id else "MANUAL")
        if kind not in SOURCE_KINDS:
            raise ValidationFailure("invalid source_kind")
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
            if source_run_id is not None and conn.execute("SELECT 1 FROM runs WHERE id=? AND tenant_id=?", (source_run_id, ctx.principal.tenant_id)).fetchone() is None:
                raise ValidationFailure("source_run_id does not reference a run of this organization")
            conn.execute("INSERT INTO tasks (id,tenant_id,title,description,assignee_id,department_id,status,priority,due_at,created_by,source_run_id,source_kind,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (tid, ctx.principal.tenant_id, title.strip(), description[:20_000], assignee_id, department_id, initial_status, priority, due_at, ctx.principal.id, source_run_id, kind, 1, to_iso(now), to_iso(now)))
            self._event(conn, tid, ctx.principal.id, "created", {"status": initial_status, "assignee_id": assignee_id, "source_kind": kind}, now)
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
        task["allowed_transitions"] = sorted(TRANSITIONS[task["status"]]) if self._can_write(ctx, task) else []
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
        return self.page_tasks(ctx, status=status, assignee_id=assignee_id, limit=MAX_LIMIT)["items"]

    def _filters(self, ctx: AuthContext, *, assignee_id: str | None, source_kind: str | None, priority: str | None,
                 q: str | None, view: str | None) -> tuple[list[str], list]:
        if source_kind is not None and source_kind not in SOURCE_KINDS:
            raise ValidationFailure("invalid source_kind")
        if priority is not None and priority not in PRIORITIES:
            raise ValidationFailure("invalid priority")
        if view is not None and view not in VIEWS:
            raise ValidationFailure("invalid view")
        if q is not None and len(q) > 200:
            raise ValidationFailure("search is too long")
        visible, params = visibility_clause(ctx.principal)
        clauses = [visible]
        for column, value in (("assignee_id", assignee_id), ("source_kind", source_kind), ("priority", priority)):
            if value:
                clauses.append(f"{column}=?")
                params.append(value)
        if q and q.strip():
            clauses.append("LOWER(title) LIKE ?")
            params.append("%" + q.strip().lower().replace("\\", "").replace("%", "").replace("_", "") + "%")
        if view == "mine":
            clauses.append("assignee_id=?")
            params.append(ctx.principal.id)
        elif view == "created":
            clauses.append("created_by=?")
            params.append(ctx.principal.id)
        elif view == "overdue":
            clauses.append("status NOT IN ('DONE','CANCELLED') AND due_at IS NOT NULL AND due_at<?")
            params.append(to_iso(self.clock()))
        return clauses, params

    def summary(self, ctx: AuthContext, *, assignee_id: str | None = None, source_kind: str | None = None, priority: str | None = None,
                q: str | None = None, view: str | None = None) -> dict:
        """Per-status counts under the same ACL and filters as the list (kanban column headers)."""
        ctx.require("brain.tasks.read")
        clauses, params = self._filters(ctx, assignee_id=assignee_id, source_kind=source_kind, priority=priority, q=q, view=view)
        with self.db.read() as conn:
            rows = conn.execute("SELECT status, COUNT(*) AS n FROM tasks WHERE " + " AND ".join(clauses) + " GROUP BY status", params).fetchall()
        counts = {s: 0 for s in STATUSES}
        counts.update({r["status"]: r["n"] for r in rows})
        return {"by_status": counts, "total": sum(counts.values()), "transitions": {k: sorted(v) for k, v in TRANSITIONS.items()}}

    def page_tasks(self, ctx: AuthContext, *, status: str | None = None, assignee_id: str | None = None,
                   limit: int | None = None, cursor: str | None = None, source_kind: str | None = None,
                   priority: str | None = None, q: str | None = None, view: str | None = None) -> dict:
        ctx.require("brain.tasks.read")
        if status is not None and status not in STATUSES:
            raise ValidationFailure("invalid task status")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        clauses, params = self._filters(ctx, assignee_id=assignee_id, source_kind=source_kind, priority=priority, q=q, view=view)
        if status:
            clauses.append("status=?")
            params.append(status)
        if after:
            clauses.append("(created_at<? OR (created_at=? AND id<?))")
            params += [after[0], after[0], after[1]]
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM tasks WHERE " + " AND ".join(clauses) + " ORDER BY created_at DESC, id DESC LIMIT ?", (*params, size + 1)).fetchall()
        return page([_task(r) for r in rows], size, lambda t: (t["created_at"], t["id"]))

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
