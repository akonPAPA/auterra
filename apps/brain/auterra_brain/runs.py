"""Durable Brain runs and strict state machine."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import json
from typing import Callable

from .db import Database
from .errors import CitationError, Conflict, Forbidden, NotFound, ValidationFailure
from .inference import InferenceProvider, InferenceRequest, InferenceResponse, UnavailableInference
from .pagination import MAX_LIMIT, clamp_limit, decode_cursor, page
from .registry import AgentRegistry
from .security import AuthContext
from .util import canonical_json, from_iso, new_id, now_utc, to_iso

TERMINAL = {"SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"}
ALLOWED = {
    "QUEUED": {"RUNNING", "CANCELLED", "TIMED_OUT"},
    "RUNNING": {"WAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT"},
    "WAITING_APPROVAL": {"RUNNING", "FAILED", "CANCELLED", "TIMED_OUT"},
}


@dataclass(frozen=True)
class Run:
    id: str
    tenant_id: str
    owner_id: str
    agent_id: str
    input: dict
    state: str
    version: int
    correlation_id: str
    deadline_at: str
    result: dict | None
    error_code: str | None
    created_at: str
    updated_at: str


def _row(row) -> Run:
    return Run(
        id=row["id"], tenant_id=row["tenant_id"], owner_id=row["owner_id"], agent_id=row["agent_id"],
        input=json.loads(row["input_json"]), state=row["state"], version=row["version"],
        correlation_id=row["correlation_id"], deadline_at=row["deadline_at"],
        result=json.loads(row["result_json"]) if row["result_json"] else None,
        error_code=row["error_code"], created_at=row["created_at"], updated_at=row["updated_at"],
    )


class RunService:
    def __init__(self, db: Database, agents: AgentRegistry, *, clock: Callable[[], datetime] = now_utc,
                 context_compiler: Callable[[AuthContext, str], dict] | None = None):
        self.db = db
        self.agents = agents
        self.clock = clock
        self.context_compiler = context_compiler

    def _principal_or_admin(self, ctx: AuthContext, run: Run) -> None:
        p = ctx.principal
        if p.tenant_id != run.tenant_id:
            raise NotFound("Run not found")
        if p.id != run.owner_id and not p.has("brain.admin"):
            raise Forbidden("Run belongs to another principal")

    def create(self, ctx: AuthContext, agent_id: str, input_data: dict) -> Run:
        ctx.require("brain.run")
        agent = self.agents.get(agent_id)
        if agent is None:
            raise ValidationFailure("Unknown agent")
        for scope in agent.required_scopes:
            ctx.require(scope)
        if not isinstance(input_data, dict) or not input_data:
            raise ValidationFailure("input must be a non-empty object")
        encoded = canonical_json(input_data)
        if len(encoded.encode("utf-8")) > 64_000:
            raise ValidationFailure("input is too large")
        now = self.clock()
        run_id = new_id("run")
        deadline = now + timedelta(seconds=120)
        with self.db.tx() as conn:
            conn.execute(
                "INSERT INTO runs (id,tenant_id,owner_id,agent_id,input_json,state,version,correlation_id,deadline_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (run_id, ctx.principal.tenant_id, ctx.principal.id, agent_id, encoded, "QUEUED", 1, new_id("cor"), to_iso(deadline), to_iso(now), to_iso(now)),
            )
            self._step(conn, run_id, "created", {"agent_id": agent_id}, now)
            return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())

    def get(self, ctx: AuthContext, run_id: str) -> Run:
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            raise NotFound("Run not found")
        run = _row(row)
        if ctx.principal.tenant_id != run.tenant_id:
            raise NotFound("Run not found")
        self._principal_or_admin(ctx, run)
        return run

    def list_for_owner(self, ctx: AuthContext) -> list[Run]:
        return self.page_for_owner(ctx, limit=MAX_LIMIT)["items"]

    def page_for_owner(self, ctx: AuthContext, *, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("brain.run")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        sql = "SELECT * FROM runs WHERE tenant_id=? AND owner_id=?"
        params: list = [ctx.principal.tenant_id, ctx.principal.id]
        if after:
            sql += " AND (created_at<? OR (created_at=? AND id<?))"
            params += [after[0], after[0], after[1]]
        with self.db.read() as conn:
            rows = conn.execute(sql + " ORDER BY created_at DESC, id DESC LIMIT ?", (*params, size + 1)).fetchall()
        return page([_row(r) for r in rows], size, lambda r: (r.created_at, r.id))

    def _step(self, conn, run_id: str, kind: str, detail: dict, now: datetime) -> None:
        seq = conn.execute("SELECT COALESCE(MAX(seq),0)+1 FROM run_steps WHERE run_id=?", (run_id,)).fetchone()[0]
        conn.execute("INSERT INTO run_steps (run_id,seq,kind,detail_json,created_at) VALUES (?,?,?,?,?)", (run_id, seq, kind, canonical_json(detail), to_iso(now)))

    def _transition(self, conn, run_id: str, expected: set[str], target: str, *, result: dict | None = None, error_code: str | None = None, now: datetime) -> None:
        row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            raise NotFound("Run not found")
        current = row["state"]
        if current not in expected or target not in ALLOWED.get(current, set()):
            raise Conflict(f"Invalid run transition {current} -> {target}")
        cur = conn.execute(
            "UPDATE runs SET state=?, version=version+1, result_json=?, error_code=?, updated_at=? WHERE id=? AND version=?",
            (target, canonical_json(result) if result is not None else row["result_json"], error_code, to_iso(now), run_id, row["version"]),
        )
        if cur.rowcount != 1:
            raise Conflict("Concurrent run mutation")
        self._step(conn, run_id, "transition", {"from": current, "to": target, **({"error_code": error_code} if error_code else {})}, now)

    def _expire_if_needed(self, conn, run_id: str, now: datetime) -> bool:
        row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
        if row and row["state"] not in TERMINAL and from_iso(row["deadline_at"]) <= now:
            self._transition(conn, run_id, {"QUEUED", "RUNNING", "WAITING_APPROVAL"}, "TIMED_OUT", error_code="RUN_TIMEOUT", now=now)
            return True
        return False

    def cancel(self, ctx: AuthContext, run_id: str) -> Run:
        now = self.clock()
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id:
                raise NotFound("Run not found")
            run = _row(row)
            self._principal_or_admin(ctx, run)
            if run.state in TERMINAL:
                raise Conflict("Run is already terminal")
            if self._expire_if_needed(conn, run_id, now):
                return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            self._transition(conn, run_id, {"QUEUED", "RUNNING", "WAITING_APPROVAL"}, "CANCELLED", now=now)
            conn.execute("UPDATE tool_invocations SET state='CANCELLED', updated_at=? WHERE run_id=? AND state IN ('WAITING_APPROVAL','APPROVED_READY')", (to_iso(now), run_id))
            conn.execute("UPDATE approvals SET state='CANCELLED', updated_at=? WHERE state='PENDING' AND invocation_id IN (SELECT id FROM tool_invocations WHERE run_id=?)", (to_iso(now), run_id))
            return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())

    def start(self, ctx: AuthContext, run_id: str) -> Run:
        """Claim a queued run for execution without completing it (tools may follow)."""
        ctx.require("brain.execute")
        self.get(ctx, run_id)
        now = self.clock()
        with self.db.tx() as conn:
            if self._expire_if_needed(conn, run_id, now):
                return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if row["state"] != "QUEUED":
                raise Conflict("Run is not queued")
            self._transition(conn, run_id, {"QUEUED"}, "RUNNING", now=now)
            return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())

    def execute(self, ctx: AuthContext, run_id: str, provider: InferenceProvider | None = None) -> Run:
        ctx.require("brain.execute")
        provider = provider or UnavailableInference()
        run = self.get(ctx, run_id)
        now = self.clock()
        with self.db.tx() as conn:
            if self._expire_if_needed(conn, run_id, now):
                return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            row = conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if row["state"] != "QUEUED":
                raise Conflict("Run is not queued for execution")
            self._transition(conn, run_id, {"QUEUED"}, "RUNNING", now=now)
            current = _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
        try:
            context: tuple[dict, ...] = ()
            allowed_memory_ids: set[str] = set()
            if self.context_compiler is not None and isinstance(current.input.get("query"), str):
                compiled = self.context_compiler(ctx, current.input["query"])
                context = tuple(compiled.get("citations", ()))
                allowed_memory_ids = {c["memory_id"] for c in context if isinstance(c, dict) and "memory_id" in c}
            result = provider.complete(InferenceRequest(
                run_id=run_id, agent_id=current.agent_id, principal_id=current.owner_id,
                prompt=str(current.input.get("query") or canonical_json(current.input)), context=context,
            ))
            if not isinstance(result, InferenceResponse) or not result.text.strip():
                raise ValueError("invalid or empty inference response")
            # Citations must point to context provided to this call; invented references fail closed.
            for citation in result.citations:
                if not isinstance(citation, dict) or citation.get("memory_id") not in allowed_memory_ids:
                    raise CitationError("Unverified citation returned by inference provider")
        except Exception as exc:  # fail closed; never persist raw exception text
            code = getattr(exc, "code", "INFERENCE_FAILED")
            if isinstance(exc, ValueError):
                code = "INFERENCE_INVALID_RESPONSE"
            with self.db.tx() as conn:
                self._transition(conn, run_id, {"RUNNING"}, "FAILED", error_code=code, now=self.clock())
                return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
        with self.db.tx() as conn:
            # A run can be cancelled while provider call is in flight; never resurrect terminal state.
            row = conn.execute("SELECT state FROM runs WHERE id=?", (run_id,)).fetchone()
            if row["state"] != "RUNNING":
                return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            self._transition(conn, run_id, {"RUNNING"}, "SUCCEEDED", result={"text": result.text, "model": result.model, "citations": list(result.citations), "context_memory_ids": sorted(allowed_memory_ids)}, now=self.clock())
            return _row(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
