"""Allowlisted tools with JSON Schema validation, approvals, 4-eyes and idempotency.

The model may only name a registered tool; it never provides URLs, SQL, shell
commands, approver IDs or actor scopes. All authority is resolved server-side.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import json
from typing import Callable

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as JsonSchemaValidationError

from .db import Database
from .errors import BrainError, Conflict, Forbidden, NotFound, Unavailable, ValidationFailure
from .memory import MemoryService
from .pagination import clamp_limit, decode_cursor, page
from .person_memory import PersonMemoryService
from .registry import AgentRegistry
from .runs import RunService
from .security import AuthContext
from .util import canonical_json, from_iso, new_id, now_utc, sha256_json, to_iso

Handler = Callable[[AuthContext, dict], dict]


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    risk_class: str
    required_scopes: tuple[str, ...]
    input_schema: dict
    handler: Handler
    baseline_allowlisted: bool = False
    approval_ttl_seconds: int = 600

    @property
    def required_approvals(self) -> int:
        return {"A2": 1, "A3": 2}.get(self.risk_class, 0)

    @property
    def requires_step_up(self) -> bool:
        return self.risk_class == "A3"


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}

    def register(self, definition: ToolDefinition) -> None:
        if definition.name in self._tools:
            raise ValueError("tool already registered")
        if definition.risk_class not in {"A0", "A1", "A2", "A3"}:
            raise ValueError("invalid risk class")
        if not isinstance(definition.input_schema, dict) or definition.input_schema.get("type") != "object" or definition.input_schema.get("additionalProperties") is not False:
            raise ValueError("tool input schema must be a closed object schema")
        Draft202012Validator.check_schema(definition.input_schema)
        self._tools[definition.name] = definition

    def get(self, name: str) -> ToolDefinition | None:
        return self._tools.get(name)

    def list(self) -> list[ToolDefinition]:
        return [self._tools[k] for k in sorted(self._tools)]


def build_default_tools(memory: MemoryService, person_memory: PersonMemoryService | None = None) -> ToolRegistry:
    registry = ToolRegistry()

    def memory_search(ctx: AuthContext, args: dict) -> dict:
        rows = memory.search(ctx, args["query"], int(args.get("limit", 8)))
        return {"items": [
            {"id": item.id, "title": item.title, "source_ref": item.source_ref, "content_hash": item.content_hash,
             "classification": item.classification, "score": score}
            for item, score in rows
        ]}

    def memory_create_draft(ctx: AuthContext, args: dict) -> dict:
        item = memory.create_item(
            ctx, title=args["title"], content=args["content"], scope=args["scope"],
            classification=args["classification"], source_ref=args["source_ref"],
            source_hash=args.get("source_hash"), department_id=args.get("department_id"),
            trust_state=args.get("trust_state", "trusted"), retention_days=args.get("retention_days"),
        )
        return {"memory_id": item.id, "status": item.status, "version": item.version, "content_hash": item.content_hash}

    def memory_publish(ctx: AuthContext, args: dict) -> dict:
        item = memory.publish(ctx, args["item_id"])
        return {"memory_id": item.id, "status": item.status, "version": item.version}

    def person_memory_read(ctx: AuthContext, args: dict) -> dict:
        note = person_memory.get_note(ctx, args.get("subject_id") or ctx.principal.id)
        return {k: note[k] for k in (
            "subject_id", "subject_name", "subject_kind", "department_id", "content", "content_hash",
            "revision", "version", "updated_at", "updated_by", "updated_by_kind", "relative_path", "external_edit",
        )}

    def person_memory_write(ctx: AuthContext, args: dict) -> dict:
        note = person_memory.write_note(
            ctx, args.get("subject_id") or ctx.principal.id, content=args["content"],
            subject_name=args.get("subject_name"), subject_kind=args.get("subject_kind"),
            department_id=args.get("department_id"), expected_revision=args.get("expected_revision"),
            mode=args.get("mode", "append"), actor_kind="agent", actor_id="AI-агент",
        )
        return {k: note[k] for k in (
            "subject_id", "subject_name", "subject_kind", "department_id", "revision", "version",
            "content_hash", "updated_at", "updated_by", "updated_by_kind", "relative_path", "external_edit",
        )}

    def erp_reserve(ctx: AuthContext, args: dict) -> dict:
        # No real ERP/1C adapter is wired to Brain in this code slice; never fake a reservation.
        raise Unavailable("ERP adapter is not configured")

    registry.register(ToolDefinition(
        "memory.search", "Search authorized published memory; returns citations only.", "A0",
        ("memory.read",), {"type": "object", "additionalProperties": False, "required": ["query"],
                            "properties": {"query": {"type": "string", "minLength": 1, "maxLength": 2000}, "limit": {"type": "integer", "minimum": 1, "maximum": 20}}},
        memory_search, baseline_allowlisted=True,
    ))
    registry.register(ToolDefinition(
        "memory.create_draft", "Create a DRAFT internal memory item; never publishes.", "A1",
        ("memory.write",), {"type": "object", "additionalProperties": False, "required": ["title", "content", "scope", "classification", "source_ref"],
                             "properties": {"title": {"type": "string", "minLength": 1, "maxLength": 200}, "content": {"type": "string", "minLength": 1, "maxLength": 200000},
                                            "scope": {"type": "string", "enum": ["personal", "department", "corporate"]}, "classification": {"type": "string", "enum": ["public", "internal", "confidential"]},
                                            "source_ref": {"type": "string", "minLength": 1, "maxLength": 500}, "source_hash": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
                                            "department_id": {"type": "string"}, "trust_state": {"type": "string", "enum": ["trusted", "untrusted"]}, "retention_days": {"type": "integer", "minimum": 1, "maximum": 3650}}},
        memory_create_draft, baseline_allowlisted=True,
    ))
    registry.register(ToolDefinition(
        "memory.publish", "Publish a trusted DRAFT memory item. Requires human approval.", "A2",
        ("memory.publish",), {"type": "object", "additionalProperties": False, "required": ["item_id"],
                              "properties": {"item_id": {"type": "string", "minLength": 3, "maxLength": 64}}},
        memory_publish, baseline_allowlisted=False,
    ))
    if person_memory is not None:
        registry.register(ToolDefinition(
            "memory.person_read", "Read the Obsidian person-memory note for yourself or (for managers/admins) an employee/user in scope.", "A0",
            ("memory.read",), {"type": "object", "additionalProperties": False,
                                "properties": {"subject_id": {"type": "string", "pattern": r"^[A-Za-z0-9_.:@-]{1,128}$"}}},
            person_memory_read, baseline_allowlisted=True,
        ))
        registry.register(ToolDefinition(
            "memory.person_write", "Create or append an Obsidian person-memory note for yourself or (for a department head/admin) a person in scope. Use mode=replace only with the current revision.", "A1",
            ("memory.write",), {"type": "object", "additionalProperties": False, "required": ["content"],
                                 "properties": {
                                     "subject_id": {"type": "string", "pattern": r"^[A-Za-z0-9_.:@-]{1,128}$"},
                                     "subject_name": {"type": "string", "minLength": 1, "maxLength": 120},
                                     "subject_kind": {"type": "string", "enum": ["employee", "user"]},
                                     "department_id": {"type": "string", "minLength": 1, "maxLength": 128},
                                     "content": {"type": "string", "minLength": 1, "maxLength": 180000},
                                     "mode": {"type": "string", "enum": ["append", "replace"]},
                                     "expected_revision": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
                                 }},
            person_memory_write, baseline_allowlisted=True,
        ))
    registry.register(ToolDefinition(
        "erp.reserve", "Propose an ERP/1C reservation. High-risk: 2 independent approvals + fresh step-up; no adapter configured here.", "A3",
        ("erp.reserve",), {"type": "object", "additionalProperties": False, "required": ["order_id", "sku_id", "quantity", "unit"],
                            "properties": {"order_id": {"type": "string", "format": "uuid"}, "sku_id": {"type": "string", "minLength": 1, "maxLength": 128},
                                           "quantity": {"type": "integer", "minimum": 1, "maximum": 100000}, "unit": {"type": "string", "minLength": 1, "maxLength": 32}}},
        erp_reserve, baseline_allowlisted=False,
    ))
    return registry


def _invocation(row) -> dict:
    result = dict(row)
    result["args"] = json.loads(result.pop("args_json"))
    raw = result.pop("result_json")
    result["result"] = json.loads(raw) if raw else None
    return result


def _approval(row, conn) -> dict:
    result = dict(row)
    result["votes"] = [dict(v) for v in conn.execute("SELECT approver_id,decision,created_at FROM approval_votes WHERE approval_id=? ORDER BY created_at", (result["id"],)).fetchall()]
    return result


class ToolService:
    def __init__(self, db: Database, tools: ToolRegistry, runs: RunService, agents: AgentRegistry, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.tools = tools
        self.runs = runs
        self.agents = agents
        self.clock = clock

    def _validate_args(self, tool: ToolDefinition, args: dict) -> None:
        validator = Draft202012Validator(tool.input_schema, format_checker=None)
        errors = sorted(validator.iter_errors(args), key=lambda e: list(e.absolute_path))
        if errors:
            err = errors[0]
            path = ".".join(str(x) for x in err.absolute_path) or "$"
            raise ValidationFailure("Tool arguments failed schema validation", details={"path": path, "reason": err.message[:240]})

    def _expire(self, conn, approval_row, now: datetime) -> None:
        ts = to_iso(now)
        conn.execute("UPDATE approvals SET state='EXPIRED', updated_at=? WHERE id=? AND state='PENDING'", (ts, approval_row["id"]))
        conn.execute("UPDATE tool_invocations SET state='EXPIRED', error_code='APPROVAL_EXPIRED', updated_at=? WHERE id=? AND state='WAITING_APPROVAL'", (ts, approval_row["invocation_id"]))
        run_id = conn.execute("SELECT run_id FROM tool_invocations WHERE id=?", (approval_row["invocation_id"],)).fetchone()["run_id"]
        run = conn.execute("SELECT state FROM runs WHERE id=?", (run_id,)).fetchone()
        if run and run["state"] == "WAITING_APPROVAL":
            self.runs._transition(conn, run_id, {"WAITING_APPROVAL"}, "FAILED", error_code="TOOL_APPROVAL_EXPIRED", now=now)

    def invoke(self, ctx: AuthContext, run_id: str, tool_name: str, args: dict, idempotency_key: str) -> dict:
        ctx.require("brain.run")
        ctx.require("brain.tools.invoke")
        tool = self.tools.get(tool_name)
        if tool is None:
            raise ValidationFailure("Unknown or unregistered tool")
        for scope in tool.required_scopes:
            ctx.require(scope)
        if not isinstance(idempotency_key, str) or not 1 <= len(idempotency_key) <= 128:
            raise ValidationFailure("idempotency_key is required (1..128 chars)")
        run = self.runs.get(ctx, run_id)
        if run.owner_id != ctx.principal.id and not ctx.principal.has("brain.admin"):
            raise Forbidden("Only run owner or brain.admin may invoke tools")
        agent = self.agents.get(run.agent_id)
        if agent is None or tool_name not in agent.allowed_tools:
            raise Forbidden("Tool is not allowed for this agent")
        if not isinstance(args, dict):
            raise ValidationFailure("args must be an object")
        self._validate_args(tool, args)
        # The key is scoped by principal+tool in the DB; include run_id in the hash so
        # reusing the same key in another run is an explicit conflict, not a replay.
        request_hash = sha256_json({"run_id": run_id, "tool": tool_name, "args": args})
        now = self.clock()
        execution_token: dict | None = None
        with self.db.tx() as conn:
            existing = conn.execute("SELECT * FROM tool_invocations WHERE principal_id=? AND tool_name=? AND idempotency_key=?",
                                    (ctx.principal.id, tool_name, idempotency_key)).fetchone()
            if existing is not None:
                if existing["request_hash"] != request_hash:
                    raise Conflict("Idempotency key was used with a different request", details={"reason": "IDEMPOTENCY_CONFLICT"})
                state = existing["state"]
                if state == "WAITING_APPROVAL":
                    approval = conn.execute("SELECT * FROM approvals WHERE invocation_id=?", (existing["id"],)).fetchone()
                    if approval and approval["state"] == "PENDING" and from_iso(approval["expires_at"]) <= now:
                        self._expire(conn, approval, now)
                        existing = conn.execute("SELECT * FROM tool_invocations WHERE id=?", (existing["id"],)).fetchone()
                    return _invocation(existing)
                if state == "APPROVED_READY":
                    if tool.requires_step_up:
                        ctx.require_step_up("brain.tools.invoke")
                    cur = conn.execute("UPDATE tool_invocations SET state='EXECUTING', updated_at=? WHERE id=? AND state='APPROVED_READY'", (to_iso(now), existing["id"]))
                    if cur.rowcount != 1:
                        raise Conflict("Invocation state changed concurrently")
                    execution_token = dict(existing)
                elif state == "EXECUTING":
                    raise Conflict("Idempotent invocation is already in progress", details={"reason": "IDEMPOTENCY_IN_PROGRESS"})
                else:
                    return _invocation(existing)
            else:
                if run.state == "WAITING_APPROVAL":
                    raise Conflict("Run is waiting for another approval")
                if run.state != "RUNNING":
                    raise Conflict("Run must be RUNNING before tool invocation")
                inv_id = new_id("inv")
                ts = to_iso(now)
                if tool.required_approvals > 0:
                    expires = now + timedelta(seconds=tool.approval_ttl_seconds)
                    approval_id = new_id("apr")
                    conn.execute(
                        "INSERT INTO tool_invocations (id,tenant_id,principal_id,agent_id,run_id,tool_name,idempotency_key,request_hash,risk_class,state,args_json,approval_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (inv_id, ctx.principal.tenant_id, ctx.principal.id, run.agent_id, run_id, tool_name, idempotency_key, request_hash, tool.risk_class, "WAITING_APPROVAL", canonical_json(args), approval_id, ts, ts),
                    )
                    conn.execute("INSERT INTO approvals (id,tenant_id,invocation_id,requested_by,risk_class,required_count,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                                 (approval_id, ctx.principal.tenant_id, inv_id, ctx.principal.id, tool.risk_class, tool.required_approvals, "PENDING", to_iso(expires), ts, ts))
                    self.runs._transition(conn, run_id, {"RUNNING"}, "WAITING_APPROVAL", now=now)
                    return _invocation(conn.execute("SELECT * FROM tool_invocations WHERE id=?", (inv_id,)).fetchone())
                if tool.risk_class == "A1" and not tool.baseline_allowlisted:
                    raise Forbidden("A1 action is not allowlisted in the fail-closed baseline")
                conn.execute(
                    "INSERT INTO tool_invocations (id,tenant_id,principal_id,agent_id,run_id,tool_name,idempotency_key,request_hash,risk_class,state,args_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (inv_id, ctx.principal.tenant_id, ctx.principal.id, run.agent_id, run_id, tool_name, idempotency_key, request_hash, tool.risk_class, "EXECUTING", canonical_json(args), ts, ts),
                )
                execution_token = dict(conn.execute("SELECT * FROM tool_invocations WHERE id=?", (inv_id,)).fetchone())
        if execution_token is not None:
            return self._execute(ctx, tool, execution_token)
        raise Conflict("Invocation did not reach an executable state")

    def _execute(self, ctx: AuthContext, tool: ToolDefinition, token: dict) -> dict:
        status, result, code = "EXECUTED", None, None
        try:
            result = tool.handler(ctx, json.loads(token["args_json"]))
            json.dumps(result)  # result must be JSON-safe
            if not isinstance(result, dict):
                raise TypeError("tool handler must return an object")
        except Unavailable as exc:
            status, code, result = "UNAVAILABLE", exc.code, None
        except BrainError as exc:
            status, code, result = "FAILED", exc.code, None
        except Exception:
            status, code, result = "FAILED", "TOOL_EXECUTION_FAILED", None
        with self.db.tx() as conn:
            conn.execute("UPDATE tool_invocations SET state=?, result_json=?, error_code=?, updated_at=? WHERE id=? AND state='EXECUTING'",
                         (status, canonical_json(result) if result is not None else None, code, to_iso(self.clock()), token["id"]))
            return _invocation(conn.execute("SELECT * FROM tool_invocations WHERE id=?", (token["id"],)).fetchone())

    def decide_approval(self, ctx: AuthContext, approval_id: str, decision: str, reason: str = "") -> dict:
        ctx.require("brain.approve")
        if decision not in {"APPROVE", "REJECT"}:
            raise ValidationFailure("decision must be APPROVE or REJECT")
        now = self.clock()
        with self.db.tx() as conn:
            approval = conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone()
            if approval is None or approval["tenant_id"] != ctx.principal.tenant_id:
                raise NotFound("Approval not found")
            if approval["state"] != "PENDING":
                raise Conflict("Approval is already resolved")
            if from_iso(approval["expires_at"]) <= now:
                self._expire(conn, approval, now)
                return _approval(conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone(), conn)
            if ctx.principal.id == approval["requested_by"]:
                raise Forbidden("Self-approval is forbidden")
            if approval["risk_class"] == "A3":
                ctx.require("brain.approve.high")
            existing_vote = conn.execute("SELECT 1 FROM approval_votes WHERE approval_id=? AND approver_id=?", (approval_id, ctx.principal.id)).fetchone()
            if existing_vote:
                raise Conflict("Approver already voted")
            ts = to_iso(now)
            conn.execute("INSERT INTO approval_votes (approval_id,approver_id,decision,created_at) VALUES (?,?,?,?)", (approval_id, ctx.principal.id, decision, ts))
            if decision == "REJECT":
                conn.execute("UPDATE approvals SET state='REJECTED', updated_at=? WHERE id=?", (ts, approval_id))
                conn.execute("UPDATE tool_invocations SET state='REJECTED', error_code='TOOL_REJECTED', updated_at=? WHERE id=? AND state='WAITING_APPROVAL'", (ts, approval["invocation_id"]))
                inv = conn.execute("SELECT run_id FROM tool_invocations WHERE id=?", (approval["invocation_id"],)).fetchone()
                run = conn.execute("SELECT state FROM runs WHERE id=?", (inv["run_id"],)).fetchone()
                if run and run["state"] == "WAITING_APPROVAL":
                    self.runs._transition(conn, inv["run_id"], {"WAITING_APPROVAL"}, "FAILED", error_code="TOOL_REJECTED", now=now)
            else:
                count = conn.execute("SELECT COUNT(*) FROM approval_votes WHERE approval_id=? AND decision='APPROVE'", (approval_id,)).fetchone()[0]
                if count >= approval["required_count"]:
                    conn.execute("UPDATE approvals SET state='APPROVED', updated_at=? WHERE id=?", (ts, approval_id))
                    conn.execute("UPDATE tool_invocations SET state='APPROVED_READY', updated_at=? WHERE id=? AND state='WAITING_APPROVAL'", (ts, approval["invocation_id"]))
                    inv = conn.execute("SELECT run_id FROM tool_invocations WHERE id=?", (approval["invocation_id"],)).fetchone()
                    run = conn.execute("SELECT state FROM runs WHERE id=?", (inv["run_id"],)).fetchone()
                    if run and run["state"] == "WAITING_APPROVAL":
                        self.runs._transition(conn, inv["run_id"], {"WAITING_APPROVAL"}, "RUNNING", now=now)
            return _approval(conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone(), conn)

    def page_approvals(self, ctx: AuthContext, *, state: str | None = "PENDING", limit: int | None = None, cursor: str | None = None) -> dict:
        """Approver inbox: tool name, agent and risk only; tool arguments stay behind the single-approval read."""
        ctx.require("brain.approve")
        if state is not None and state not in {"PENDING", "APPROVED", "REJECTED", "EXPIRED", "CANCELLED"}:
            raise ValidationFailure("Unknown approval state")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        sql = ("SELECT a.id, a.risk_class, a.required_count, a.state, a.requested_by, a.expires_at, a.created_at, i.tool_name, i.agent_id, i.run_id, "
               "(SELECT COUNT(*) FROM approval_votes v WHERE v.approval_id=a.id AND v.decision='APPROVE') AS approvals "
               "FROM approvals a JOIN tool_invocations i ON i.id=a.invocation_id WHERE a.tenant_id=?")
        params: list = [ctx.principal.tenant_id]
        if state:
            sql, params = sql + " AND a.state=?", params + [state]
        if after:
            sql, params = sql + " AND (a.created_at<? OR (a.created_at=? AND a.id<?))", params + [after[0], after[0], after[1]]
        with self.db.read() as conn:
            rows = [dict(r) for r in conn.execute(sql + " ORDER BY a.created_at DESC, a.id DESC LIMIT ?", (*params, size + 1)).fetchall()]
        return page(rows, size, lambda r: (r["created_at"], r["id"]))

    def get_approval(self, ctx: AuthContext, approval_id: str) -> dict:
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id:
                raise NotFound("Approval not found")
            if ctx.principal.id != row["requested_by"] and not ctx.principal.has("brain.approve") and not ctx.principal.has("brain.admin"):
                raise NotFound("Approval not found")
            return _approval(row, conn)
