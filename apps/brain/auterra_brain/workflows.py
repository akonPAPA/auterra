"""Automation center over the internal n8n Public API (Freeze §23, ADR-0001).

Brain is the only holder of the n8n API key. A workflow becomes runnable from AUTERRA only after an
admin registers its reviewed SHA-256 fingerprint (dry-run, then approve). Any later edit changes the
fingerprint: the workflow is QUARANTINED, cannot be activated or run, and reconcile() deactivates it.
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Callable

import httpx

from .audit import AuditService
from .db import Database
from .errors import Conflict, NotFound, Unavailable, ValidationFailure
from .pagination import clamp_limit, decode_cursor, encode_cursor
from .security import AuthContext
from .util import from_iso, new_id, now_utc, sha256_json, to_iso

OUTBOUND_EVENTS = ("task.created", "task.overdue", "document.uploaded", "integration.failed", "integration.received")
FORBIDDEN_NODE_TYPES = frozenset({
    "n8n-nodes-base.code", "n8n-nodes-base.function", "n8n-nodes-base.functionItem", "n8n-nodes-base.executeCommand",
    "n8n-nodes-base.ssh", "n8n-nodes-base.ftp", "n8n-nodes-base.postgres", "n8n-nodes-base.mySql",
    "n8n-nodes-base.microsoftSql", "n8n-nodes-base.mongoDb", "n8n-nodes-base.redis", "n8n-nodes-base.readWriteFile",
    "n8n-nodes-base.localFileTrigger", "n8n-nodes-base.git",
})
HTTP_NODE = "n8n-nodes-base.httpRequest"
WEBHOOK_NODE = "n8n-nodes-base.webhook"
_EXECUTION_STATUSES = {"success", "error", "running", "waiting", "canceled", "crashed", "new"}


def workflow_fingerprint(workflow: dict) -> str:
    """Semantic hash: node types, versions, parameters and wiring. Canvas positions and ids are ignored."""
    nodes = sorted(({"name": n.get("name"), "type": n.get("type"), "typeVersion": n.get("typeVersion"), "parameters": n.get("parameters") or {}}
                    for n in workflow.get("nodes") or [] if isinstance(n, dict)), key=lambda n: str(n["name"]))
    return sha256_json({"nodes": nodes, "connections": workflow.get("connections") or {}})


def lint_workflow(workflow: dict, brain_facade_url: str) -> list[dict]:
    violations: list[dict] = []
    for node in workflow.get("nodes") or []:
        node_type, name = str(node.get("type") or ""), str(node.get("name") or "")
        if node_type in FORBIDDEN_NODE_TYPES or node_type.endswith((".code", ".toolCode")):
            violations.append({"node": name, "type": node_type, "rule": "FORBIDDEN_NODE"})
        elif not node_type.startswith(("n8n-nodes-base.", "@n8n/")):
            violations.append({"node": name, "type": node_type, "rule": "COMMUNITY_NODE"})
        elif node_type == HTTP_NODE:
            url = str((node.get("parameters") or {}).get("url") or "")
            if url != brain_facade_url:
                violations.append({"node": name, "type": node_type, "rule": "HTTP_ONLY_TO_BRAIN_FACADE"})
    return violations


def _webhook_path(workflow: dict) -> str | None:
    for node in workflow.get("nodes") or []:
        if node.get("type") == WEBHOOK_NODE and not node.get("disabled"):
            path = str((node.get("parameters") or {}).get("path") or "").strip("/")
            return path or None
    return None


class N8nApiClient:
    """Server-side n8n Public API client; upstream error bodies are never surfaced."""

    def __init__(self, origin: str, api_key: str, *, run_token: str = "", transport: httpx.BaseTransport | None = None, timeout: float = 10.0):
        if not api_key:
            raise ValueError("n8n api_key is required")
        self.api = origin.rstrip("/") + "/api/v1"
        self.webhooks = origin.rstrip("/") + "/webhook/"
        self.api_key, self.run_token, self.transport, self.timeout = api_key, run_token, transport, timeout

    def _send(self, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                return client.request(method, url, **kwargs)
        except httpx.HTTPError:
            raise Unavailable("Automation engine is unavailable") from None

    def call(self, method: str, path: str, *, params: dict | None = None, json_body: dict | None = None) -> dict:
        request_kwargs: dict[str, Any] = {"params": {k: v for k, v in (params or {}).items() if v is not None},
                                          "headers": {"X-N8N-API-KEY": self.api_key, "Accept": "application/json"}}
        if json_body is not None:
            request_kwargs["json"] = json_body
        response = self._send(method, self.api + path, **request_kwargs)
        if response.status_code == 404:
            raise NotFound("Workflow not found")
        if response.status_code >= 400:
            raise Unavailable("Automation engine rejected the request", details={"upstream_status": response.status_code})
        try:
            body = response.json()
        except ValueError:
            raise Unavailable("Automation engine returned an invalid response") from None
        if not isinstance(body, dict):
            raise Unavailable("Automation engine returned an invalid response")
        return body

    def trigger(self, webhook_path: str, payload: dict) -> int:
        response = self._send("POST", self.webhooks + webhook_path, json=payload, headers={"X-Auterra-Run-Token": self.run_token})
        return response.status_code


class WorkflowService:
    def __init__(self, db: Database, audit: AuditService, client: N8nApiClient | None, *, tenant_id: str, brain_facade_url: str,
                 clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.client, self.tenant_id, self.facade, self.clock = db, audit, client, tenant_id, brain_facade_url, clock

    def _engine(self, ctx: AuthContext) -> N8nApiClient:
        if self.client is None or ctx.principal.tenant_id != self.tenant_id:
            raise Unavailable("Automation engine is not configured for this organization")
        return self.client

    def _registry(self, ctx: AuthContext) -> dict[str, dict]:
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM automation_templates WHERE tenant_id=?", (ctx.principal.tenant_id,)).fetchall()
        return {r["workflow_id"]: dict(r) for r in rows}

    @staticmethod
    def _view(wf: dict, reg: dict | None) -> dict:
        actual = workflow_fingerprint(wf) if "nodes" in wf else None
        if reg is None:
            state = "UNREGISTERED"
        elif reg["status"] == "QUARANTINED" or (actual is not None and actual != reg["sha256"]):
            state = "QUARANTINED"
        else:
            state = "ACTIVE" if wf.get("active") else "INACTIVE"
        return {"id": str(wf.get("id")), "name": str(wf.get("name") or "")[:200], "active": bool(wf.get("active")), "state": state,
                "template_key": reg["template_key"] if reg else None, "template_version": reg["version"] if reg else None,
                "expected_sha256": reg["sha256"] if reg else None, "actual_sha256": actual, "updated_at": wf.get("updatedAt"),
                "tags": [str(t.get("name")) for t in wf.get("tags") or [] if isinstance(t, dict)]}

    def _fetch(self, ctx: AuthContext, workflow_id: str) -> dict:
        if not workflow_id.replace("-", "").replace("_", "").isalnum() or len(workflow_id) > 64:
            raise NotFound("Workflow not found")
        return self._engine(ctx).call("GET", f"/workflows/{workflow_id}")

    def list_workflows(self, ctx: AuthContext, *, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("brain.automation.read")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 1, (str,))
        body = self._engine(ctx).call("GET", "/workflows", params={"limit": size, "cursor": after[0] if after else None})
        registry = self._registry(ctx)
        items = [self._view(wf, registry.get(str(wf.get("id")))) for wf in body.get("data") or [] if isinstance(wf, dict)]
        nxt = body.get("nextCursor")
        return {"items": items, "next_cursor": encode_cursor(str(nxt)) if nxt else None}

    def get_workflow(self, ctx: AuthContext, workflow_id: str) -> dict:
        ctx.require("brain.automation.read")
        return self._view(self._fetch(ctx, workflow_id), self._registry(ctx).get(workflow_id))

    def register(self, ctx: AuthContext, workflow_id: str, *, template_key: str, version: str, dry_run: bool, approve_sha256: str | None) -> dict:
        ctx.require("automation.manage")
        wf = self._fetch(ctx, workflow_id)
        sha, violations, current = workflow_fingerprint(wf), lint_workflow(wf, self.facade), self._registry(ctx).get(workflow_id)
        plan = {"workflow_id": workflow_id, "name": str(wf.get("name") or "")[:200], "template_key": template_key, "version": version, "sha256": sha,
                "webhook_path": _webhook_path(wf), "violations": violations,
                "action": "REGISTER" if current is None else ("UNCHANGED" if current["sha256"] == sha and current["status"] == "REGISTERED" else "UPDATE")}
        if dry_run:
            return {"dry_run": True, "plan": plan}
        ctx.require_step_up("automation.manage")
        if violations:
            raise Conflict("Workflow violates automation policy", details={"violations": violations})
        if approve_sha256 != sha:
            raise Conflict("Workflow changed after review; run dry-run again", details={"expected": approve_sha256, "actual": sha})
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            clash = conn.execute("SELECT workflow_id FROM automation_templates WHERE tenant_id=? AND template_key=?", (ctx.principal.tenant_id, template_key)).fetchone()
            if clash is not None and clash["workflow_id"] != workflow_id:
                raise Conflict("Template key is already bound to another workflow")
            conn.execute("DELETE FROM automation_templates WHERE tenant_id=? AND workflow_id=?", (ctx.principal.tenant_id, workflow_id))
            conn.execute("INSERT INTO automation_templates (tenant_id,template_key,version,sha256,workflow_id,webhook_path,status,installed_by,installed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                         (ctx.principal.tenant_id, template_key, version, sha, workflow_id, plan["webhook_path"], "REGISTERED", ctx.principal.id, now, now))
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "automation.workflow.registered", "SUCCESS", resource_type="workflow", resource_id=workflow_id,
                          detail={"template_key": template_key, "version": version, "sha256": sha})
        return {"dry_run": False, "plan": plan, "workflow": self._view(wf, self._registry(ctx).get(workflow_id))}

    def set_active(self, ctx: AuthContext, workflow_id: str, active: bool) -> dict:
        if active:
            ctx.require_step_up("automation.manage")
        else:
            ctx.require("automation.manage")
        view = self._view(self._fetch(ctx, workflow_id), self._registry(ctx).get(workflow_id))
        if active and view["state"] == "QUARANTINED":
            raise Conflict("Workflow is quarantined: its definition differs from the registered fingerprint")
        if active and view["state"] == "UNREGISTERED":
            raise Conflict("Workflow must be registered (reviewed) before activation")
        if view["active"] != active:
            self._engine(ctx).call("POST", f"/workflows/{workflow_id}/{'activate' if active else 'deactivate'}")
        return {**view, "active": active, "state": view["state"] if view["state"] in ("QUARANTINED", "UNREGISTERED") else ("ACTIVE" if active else "INACTIVE")}

    def run(self, ctx: AuthContext, workflow_id: str, payload: dict) -> dict:
        ctx.require("automation.manage")
        reg = self._registry(ctx).get(workflow_id)
        view = self._view(self._fetch(ctx, workflow_id), reg)
        if view["state"] != "ACTIVE":
            raise Conflict("Only an active registered workflow can be run", details={"state": view["state"]})
        if not reg or not reg["webhook_path"]:
            raise Conflict("Workflow has no AUTERRA run trigger")
        run_ref = new_id("wfrun")
        status = self._engine(ctx).trigger(reg["webhook_path"], {"run_ref": run_ref, "requested_by": ctx.principal.id, "input": payload})
        if status >= 400:
            raise Unavailable("Automation engine did not accept the run", details={"upstream_status": status})
        return {"status": "ACCEPTED", "run_ref": run_ref, "workflow_id": workflow_id}

    def reconcile(self, ctx: AuthContext) -> dict:
        ctx.require("automation.manage")
        engine, quarantined = self._engine(ctx), []
        for workflow_id, reg in self._registry(ctx).items():
            try:
                wf = engine.call("GET", f"/workflows/{workflow_id}")
            except NotFound:
                wf = None
            if wf is not None and reg["status"] == "REGISTERED" and workflow_fingerprint(wf) == reg["sha256"]:
                continue
            if wf is not None and wf.get("active"):
                engine.call("POST", f"/workflows/{workflow_id}/deactivate")
            if reg["status"] != "QUARANTINED":
                with self.db.tx() as conn:
                    conn.execute("UPDATE automation_templates SET status='QUARANTINED', updated_at=? WHERE tenant_id=? AND workflow_id=?", (to_iso(self.clock()), ctx.principal.tenant_id, workflow_id))
                self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "automation.workflow.quarantined", "SUCCESS", resource_type="workflow", resource_id=workflow_id,
                                  detail={"reason": "MISSING" if wf is None else "FINGERPRINT_MISMATCH", "expected": reg["sha256"]})
            quarantined.append(workflow_id)
        return {"quarantined": sorted(quarantined)}

    def page_executions(self, ctx: AuthContext, *, workflow_id: str | None = None, status: str | None = None, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("brain.automation.read")
        if status is not None and status not in _EXECUTION_STATUSES:
            raise ValidationFailure("Unknown execution status")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 1, (str,))
        body = self._engine(ctx).call("GET", "/executions", params={"limit": size, "cursor": after[0] if after else None, "status": status,
                                                                    "workflowId": workflow_id, "includeData": "false"})
        items = [{"id": str(e.get("id")), "workflow_id": str(e.get("workflowId")), "status": e.get("status") if e.get("status") in _EXECUTION_STATUSES else "unknown",
                  "mode": str(e.get("mode") or ""), "started_at": e.get("startedAt"), "stopped_at": e.get("stoppedAt"), "error": None}
                 for e in body.get("data") or [] if isinstance(e, dict)]
        nxt = body.get("nextCursor")
        return {"items": items, "next_cursor": encode_cursor(str(nxt)) if nxt else None}

    def health(self, ctx: AuthContext) -> dict:
        ctx.require("brain.automation.read")
        checked = self.clock()
        base: dict[str, Any] = {"detail": None, "failed_24h": None, "checked_at": to_iso(checked)}
        if self.client is None or ctx.principal.tenant_id != self.tenant_id:
            return {**base, "status": "NOT_CONFIGURED"}
        try:
            failed = self.client.call("GET", "/executions", params={"status": "error", "limit": 100, "includeData": "false"}).get("data") or []
        except (Unavailable, NotFound):
            return {**base, "status": "DOWN", "detail": "Automation engine is unavailable"}
        since = checked - timedelta(hours=24)
        recent = sum(1 for e in failed if isinstance(e, dict) and e.get("startedAt") and _parse(e["startedAt"]) >= since)
        quarantined = sum(1 for r in self._registry(ctx).values() if r["status"] == "QUARANTINED")
        detail = f"quarantined workflows: {quarantined}" if quarantined else None
        return {**base, "status": "DEGRADED" if recent or quarantined else "UP", "failed_24h": recent, "detail": detail}

    def list_bindings(self, ctx: AuthContext) -> list[dict]:
        ctx.require("brain.automation.read")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM automation_bindings WHERE tenant_id=? ORDER BY event, created_at", (ctx.principal.tenant_id,)).fetchall()
        return [{"id": r["id"], "event": r["event"], "workflow_id": r["workflow_id"], "enabled": bool(r["enabled"]), "created_at": r["created_at"], "created_by": r["created_by"]} for r in rows]

    def bind(self, ctx: AuthContext, event: str, workflow_id: str, enabled: bool) -> dict:
        ctx.require("automation.manage")
        if event not in OUTBOUND_EVENTS:
            raise ValidationFailure("Unknown automation event", details={"allowed": list(OUTBOUND_EVENTS)})
        reg = self._registry(ctx).get(workflow_id)
        if reg is None or reg["status"] != "REGISTERED" or not reg["webhook_path"]:
            raise Conflict("Only a registered workflow with an AUTERRA trigger can be bound")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT id FROM automation_bindings WHERE tenant_id=? AND event=? AND workflow_id=?", (ctx.principal.tenant_id, event, workflow_id)).fetchone()
            if row is None:
                binding_id = new_id("bind")
                conn.execute("INSERT INTO automation_bindings (id,tenant_id,event,workflow_id,enabled,created_by,created_at) VALUES (?,?,?,?,?,?,?)",
                             (binding_id, ctx.principal.tenant_id, event, workflow_id, 1 if enabled else 0, ctx.principal.id, now))
            else:
                binding_id = row["id"]
                conn.execute("UPDATE automation_bindings SET enabled=? WHERE id=?", (1 if enabled else 0, binding_id))
        return next(b for b in self.list_bindings(ctx) if b["id"] == binding_id)

    def bound_hooks(self, tenant_id: str, event: str) -> list[str]:
        """Webhook paths of enabled bindings whose workflow is still registered (used by outbound dispatch)."""
        with self.db.read() as conn:
            rows = conn.execute("SELECT t.webhook_path FROM automation_bindings b JOIN automation_templates t ON t.tenant_id=b.tenant_id AND t.workflow_id=b.workflow_id "
                                "WHERE b.tenant_id=? AND b.event=? AND b.enabled=1 AND t.status='REGISTERED' AND t.webhook_path IS NOT NULL ORDER BY b.id", (tenant_id, event)).fetchall()
        return [r["webhook_path"] for r in rows]


def _parse(value: str) -> datetime:
    try:
        return from_iso(str(value))
    except ValueError:
        return datetime.min.replace(tzinfo=UTC)
