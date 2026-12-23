"""AUTERRA-owned workflow governance: snapshots, named versions, diffs and reviews.

This is an AUTERRA module over the n8n Public API. It does not enable or alter
n8n Enterprise licensing; all records, permissions and audit live in Brain.
"""
from __future__ import annotations

import difflib
import json
from datetime import datetime
from typing import Any, Callable

from .audit import AuditService
from .db import Database
from .errors import Conflict, NotFound, ValidationFailure
from .security import AuthContext
from .util import canonical_json, new_id, now_utc, sha256_json, to_iso
from .workflows import WorkflowService

_EDITABLE = ("name", "nodes", "connections", "settings")
_REVIEW_STATUSES = ("PENDING", "APPROVED", "REJECTED", "WITHDRAWN")


def _workflow_document(workflow: dict) -> dict:
    """Stable, restorable workflow definition without volatile n8n metadata."""
    return {key: workflow.get(key) for key in _EDITABLE if key in workflow}


class StudioGovernanceService:
    def __init__(self, db: Database, audit: AuditService, workflows: WorkflowService, *, clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.workflows, self.clock = db, audit, workflows, clock

    @staticmethod
    def _tenant(ctx: AuthContext) -> str:
        return ctx.principal.tenant_id

    def _snapshot_row(self, ctx: AuthContext, workflow_id: str, snapshot_id: str):
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM studio_workflow_snapshots WHERE tenant_id=? AND workflow_id=? AND id=?",
                               (self._tenant(ctx), workflow_id, snapshot_id)).fetchone()
        if row is None:
            raise NotFound("Snapshot not found")
        return row

    def _review_row(self, ctx: AuthContext, workflow_id: str, review_id: str):
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM studio_workflow_reviews WHERE tenant_id=? AND workflow_id=? AND id=?",
                               (self._tenant(ctx), workflow_id, review_id)).fetchone()
        if row is None:
            raise NotFound("Review not found")
        return row

    @staticmethod
    def _snapshot_view(row) -> dict:
        return {"id": row["id"], "workflow_id": row["workflow_id"], "sha256": row["sha256"], "name_label": row["name_label"],
                "author_id": row["author_id"], "source": row["source"], "created_at": row["created_at"]}

    @staticmethod
    def _review_view(row) -> dict:
        return {"id": row["id"], "workflow_id": row["workflow_id"], "base_snapshot_id": row["base_snapshot_id"],
                "proposed_snapshot_id": row["proposed_snapshot_id"], "status": row["status"], "requested_by": row["requested_by"],
                "decided_by": row["decided_by"], "comment": row["comment"], "decision_comment": row["decision_comment"],
                "created_at": row["created_at"], "decided_at": row["decided_at"]}

    def capture(self, ctx: AuthContext, workflow_id: str, *, name_label: str | None = None, source: str = "manual") -> dict:
        ctx.require("automation.manage")
        if source not in ("manual", "review", "restore"):
            raise ValidationFailure("Invalid snapshot source")
        label = (name_label or "").strip()
        if len(label) > 120:
            raise ValidationFailure("Snapshot label is too long")
        wf = self.workflows._fetch(ctx, workflow_id)
        document = _workflow_document(wf)
        sha = sha256_json(document)
        doc_json = canonical_json(document)
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM studio_workflow_snapshots WHERE tenant_id=? AND workflow_id=? AND sha256=?",
                               (self._tenant(ctx), workflow_id, sha)).fetchone()
            if row is None:
                snap_id = new_id("wfs")
                conn.execute("INSERT INTO studio_workflow_snapshots (id,tenant_id,workflow_id,sha256,name_label,document_json,author_id,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                             (snap_id, self._tenant(ctx), workflow_id, sha, label or None, doc_json, ctx.principal.id, source, now))
                created = True
            else:
                snap_id, created = row["id"], False
                if label and not row["name_label"]:
                    conn.execute("UPDATE studio_workflow_snapshots SET name_label=? WHERE tenant_id=? AND id=?", (label, self._tenant(ctx), snap_id))
        row = self._snapshot_row(ctx, workflow_id, snap_id)
        if created:
            self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.workflow.snapshot.created", "SUCCESS", resource_type="workflow",
                              resource_id=workflow_id, detail={"snapshot_id": snap_id, "sha256": sha, "source": source, "label": label or None})
        return {**self._snapshot_view(row), "created": created}

    def list_snapshots(self, ctx: AuthContext, workflow_id: str) -> dict:
        ctx.require("brain.automation.read")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM studio_workflow_snapshots WHERE tenant_id=? AND workflow_id=? ORDER BY created_at DESC, id DESC",
                               (self._tenant(ctx), workflow_id)).fetchall()
        return {"items": [self._snapshot_view(r) for r in rows]}

    def get_snapshot(self, ctx: AuthContext, workflow_id: str, snapshot_id: str) -> dict:
        ctx.require("brain.automation.read")
        row = self._snapshot_row(ctx, workflow_id, snapshot_id)
        return {**self._snapshot_view(row), "document": json.loads(row["document_json"])}

    def label_snapshot(self, ctx: AuthContext, workflow_id: str, snapshot_id: str, name_label: str) -> dict:
        ctx.require("automation.manage")
        label = (name_label or "").strip()
        if not label or len(label) > 120:
            raise ValidationFailure("Snapshot label is required and must be at most 120 characters")
        self._snapshot_row(ctx, workflow_id, snapshot_id)
        with self.db.tx() as conn:
            conn.execute("UPDATE studio_workflow_snapshots SET name_label=? WHERE tenant_id=? AND workflow_id=? AND id=?",
                         (label, self._tenant(ctx), workflow_id, snapshot_id))
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.workflow.snapshot.labeled", "SUCCESS", resource_type="workflow",
                          resource_id=workflow_id, detail={"snapshot_id": snapshot_id, "label": label})
        return self._snapshot_view(self._snapshot_row(ctx, workflow_id, snapshot_id))

    def diff(self, ctx: AuthContext, workflow_id: str, from_snapshot_id: str, to_snapshot_id: str) -> dict:
        ctx.require("brain.automation.read")
        left = self._snapshot_row(ctx, workflow_id, from_snapshot_id)
        right = self._snapshot_row(ctx, workflow_id, to_snapshot_id)
        a = json.dumps(json.loads(left["document_json"]), ensure_ascii=False, indent=2, sort_keys=True).splitlines()
        b = json.dumps(json.loads(right["document_json"]), ensure_ascii=False, indent=2, sort_keys=True).splitlines()
        lines = list(difflib.unified_diff(a, b, fromfile=f"{left['sha256'][:12]} ({left['name_label'] or 'snapshot'})",
                                          tofile=f"{right['sha256'][:12]} ({right['name_label'] or 'snapshot'})", lineterm=""))
        return {"workflow_id": workflow_id, "from": self._snapshot_view(left), "to": self._snapshot_view(right),
                "changed": left["sha256"] != right["sha256"], "diff": "\n".join(lines[:1200]), "truncated": len(lines) > 1200}

    def list_reviews(self, ctx: AuthContext, workflow_id: str) -> dict:
        ctx.require("brain.automation.read")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM studio_workflow_reviews WHERE tenant_id=? AND workflow_id=? ORDER BY created_at DESC, id DESC",
                               (self._tenant(ctx), workflow_id)).fetchall()
        return {"items": [self._review_view(r) for r in rows]}

    def request_review(self, ctx: AuthContext, workflow_id: str, *, base_snapshot_id: str | None = None,
                       proposed_snapshot_id: str | None = None, comment: str = "") -> dict:
        ctx.require("automation.manage")
        text = (comment or "").strip()
        if len(text) > 2000:
            raise ValidationFailure("Review comment is too long")
        if proposed_snapshot_id is None:
            proposed = self.capture(ctx, workflow_id, source="review")
            proposed_snapshot_id = proposed["id"]
        else:
            self._snapshot_row(ctx, workflow_id, proposed_snapshot_id)
        if base_snapshot_id is not None:
            self._snapshot_row(ctx, workflow_id, base_snapshot_id)
        with self.db.read() as conn:
            pending = conn.execute("SELECT id FROM studio_workflow_reviews WHERE tenant_id=? AND workflow_id=? AND status='PENDING' LIMIT 1",
                                   (self._tenant(ctx), workflow_id)).fetchone()
        if pending is not None:
            raise Conflict("Workflow already has a pending review", details={"review_id": pending["id"]})
        review_id, now = new_id("wfr"), to_iso(self.clock())
        with self.db.tx() as conn:
            conn.execute("INSERT INTO studio_workflow_reviews (id,tenant_id,workflow_id,base_snapshot_id,proposed_snapshot_id,status,requested_by,decided_by,comment,decision_comment,created_at,decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                         (review_id, self._tenant(ctx), workflow_id, base_snapshot_id, proposed_snapshot_id, "PENDING", ctx.principal.id, None, text, "", now, None))
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.workflow.review.requested", "SUCCESS", resource_type="workflow",
                          resource_id=workflow_id, detail={"review_id": review_id, "proposed_snapshot_id": proposed_snapshot_id})
        return self._review_view(self._review_row(ctx, workflow_id, review_id))

    def decide_review(self, ctx: AuthContext, workflow_id: str, review_id: str, *, approve: bool, comment: str = "") -> dict:
        ctx.require("automation.manage")
        row = self._review_row(ctx, workflow_id, review_id)
        if row["status"] != "PENDING":
            raise Conflict("Review is already decided")
        if row["requested_by"] == ctx.principal.id:
            raise Conflict("The author of a review request cannot approve or reject it")
        text = (comment or "").strip()
        if len(text) > 2000:
            raise ValidationFailure("Decision comment is too long")
        status, now = ("APPROVED" if approve else "REJECTED"), to_iso(self.clock())
        with self.db.tx() as conn:
            conn.execute("UPDATE studio_workflow_reviews SET status=?, decided_by=?, decision_comment=?, decided_at=? WHERE tenant_id=? AND workflow_id=? AND id=? AND status='PENDING'",
                         (status, ctx.principal.id, text, now, self._tenant(ctx), workflow_id, review_id))
        self.audit.append(self._tenant(ctx), ctx.principal.id, f"studio.workflow.review.{status.lower()}", "SUCCESS", resource_type="workflow",
                          resource_id=workflow_id, detail={"review_id": review_id, "proposed_snapshot_id": row["proposed_snapshot_id"]})
        return self._review_view(self._review_row(ctx, workflow_id, review_id))

    def restore(self, ctx: AuthContext, workflow_id: str, snapshot_id: str, *, review_id: str) -> dict:
        ctx.require("automation.manage")
        ctx.require_step_up("automation.manage")
        snapshot = self._snapshot_row(ctx, workflow_id, snapshot_id)
        review = self._review_row(ctx, workflow_id, review_id)
        if review["status"] != "APPROVED" or review["proposed_snapshot_id"] != snapshot_id:
            raise Conflict("Restore requires an approved review for this snapshot")
        document = json.loads(snapshot["document_json"])
        engine = self.workflows._engine(ctx)
        current = self.workflows._fetch(ctx, workflow_id)
        prior = self.capture(ctx, workflow_id, name_label="before restore", source="restore")
        engine.call("PUT", f"/workflows/{workflow_id}", json_body=document)
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.workflow.restored", "SUCCESS", resource_type="workflow",
                          resource_id=workflow_id, detail={"snapshot_id": snapshot_id, "review_id": review_id, "sha256": snapshot["sha256"]})
        return {"workflow_id": workflow_id, "restored_snapshot": self._snapshot_view(snapshot), "previous_snapshot": prior,
                "approve_review_id": review_id, "previous_name": current.get("name")}
