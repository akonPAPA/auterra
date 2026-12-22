"""FastAPI adapter for AUTERRA Corporate Brain baseline."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Any

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import __version__
from .db import Database
from .errors import BrainError, ValidationFailure
from .inference import InferenceProvider, UnavailableInference
from .memory import MemoryService
from .registry import AgentRegistry
from .runs import RunService
from .scheduler import Scheduler
from .security import Authenticator, AuthContext
from .tools import ToolRegistry, ToolService, build_default_tools
from .util import now_utc


@dataclass
class BrainRuntime:
    db: Database
    agents: AgentRegistry
    authenticator: Authenticator
    runs: RunService
    memory: MemoryService
    tools: ToolRegistry
    tool_service: ToolService
    scheduler: Scheduler
    inference: InferenceProvider


def build_runtime(db_path: str | Path, *, tokens: dict[str, AuthContext] | None = None,
                  clock: Callable[[], datetime] = now_utc, inference: InferenceProvider | None = None,
                  agents: AgentRegistry | None = None, tools: ToolRegistry | None = None) -> BrainRuntime:
    db = Database(db_path)
    db.migrate()
    agents = agents or AgentRegistry()
    auth = Authenticator(tokens)
    memory = MemoryService(db, clock=clock)
    runs = RunService(db, agents, clock=clock, context_compiler=lambda c, q: memory.compile_context(c, q, budget_chars=4000, max_items=6))
    tools = tools or build_default_tools(memory)
    tool_service = ToolService(db, tools, runs, agents, clock=clock)
    scheduler = Scheduler(db, clock=clock)
    inference = inference or UnavailableInference()
    return BrainRuntime(db=db, agents=agents, authenticator=auth, runs=runs, memory=memory, tools=tools,
                        tool_service=tool_service, scheduler=scheduler, inference=inference)


class RunCreateRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=64)
    input: dict[str, Any]


class MemoryCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=200_000)
    scope: str
    classification: str
    source_ref: str = Field(min_length=1, max_length=500)
    source_hash: str | None = None
    trust_state: str = "trusted"
    department_id: str | None = None
    retention_days: int | None = Field(default=None, ge=1, le=3650)


class MemoryReviewRequest(BaseModel):
    approve: bool
    reason: str = Field(min_length=1, max_length=2000)


class ContextCompileRequest(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    budget_chars: int = Field(default=4000, ge=200, le=100_000)
    max_items: int = Field(default=6, ge=1, le=20)


class ToolInvokeRequest(BaseModel):
    run_id: str = Field(min_length=3, max_length=128)
    tool_name: str = Field(min_length=1, max_length=128)
    args: dict[str, Any]
    idempotency_key: str = Field(min_length=1, max_length=128)


class ApprovalDecisionRequest(BaseModel):
    decision: str = Field(pattern="^(APPROVE|REJECT)$")


def _run_json(run) -> dict:
    return asdict(run)


def _memory_json(item) -> dict:
    return asdict(item)


def _materialize_tokens(tokens: dict[str, AuthContext] | None) -> dict[str, AuthContext]:
    return dict(tokens or {})


def create_app(runtime: BrainRuntime) -> FastAPI:
    app = FastAPI(title="AUTERRA Corporate Brain", version=__version__, docs_url="/docs", redoc_url=None)
    app.state.runtime = runtime

    @app.exception_handler(BrainError)
    async def brain_error_handler(request: Request, exc: BrainError):
        return JSONResponse(status_code=exc.http_status, content={"error": exc.payload()})

    @app.exception_handler(RequestValidationError)
    async def request_validation_handler(request: Request, exc: RequestValidationError):
        return JSONResponse(status_code=422, content={"error": {"code": "REQUEST_VALIDATION_FAILED", "message": "Request validation failed", "details": {}}})

    @app.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception):
        # Never expose exception text / stack / secrets.
        return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Internal error", "details": {}}})

    def auth(authorization: str | None = Header(default=None)) -> AuthContext:
        token = None
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
        return runtime.authenticator.resolve(token)

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok", "service": "auterra-brain", "version": __version__}

    @app.get("/readyz")
    def readyz() -> dict:
        return {"status": "ready" if runtime.db.ready() else "not-ready"}

    @app.get("/v1/agents")
    def list_agents(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.run")
        return {"items": [{"id": a.id, "title": a.title, "department": a.department, "allowed_tools": list(a.allowed_tools)} for a in runtime.agents.list() if all(ctx.principal.has(s) for s in a.required_scopes)]}

    @app.post("/v1/runs", status_code=201)
    def create_run(body: RunCreateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return _run_json(runtime.runs.create(ctx, body.agent_id, body.input))

    @app.get("/v1/runs")
    def list_runs(ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": [_run_json(r) for r in runtime.runs.list_for_owner(ctx)]}

    @app.get("/v1/runs/{run_id}")
    def get_run(run_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _run_json(runtime.runs.get(ctx, run_id))

    @app.post("/v1/runs/{run_id}/cancel")
    def cancel_run(run_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _run_json(runtime.runs.cancel(ctx, run_id))

    @app.post("/v1/runs/{run_id}/start")
    def start_run(run_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _run_json(runtime.runs.start(ctx, run_id))

    @app.post("/v1/runs/{run_id}/execute")
    def execute_run(run_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _run_json(runtime.runs.execute(ctx, run_id, runtime.inference))

    @app.post("/v1/memory/items", status_code=201)
    def create_memory(body: MemoryCreateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        item = runtime.memory.create_item(ctx, **body.model_dump())
        return _memory_json(item)

    @app.get("/v1/memory/items/{item_id}")
    def get_memory(item_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _memory_json(runtime.memory.get_item(ctx, item_id))

    @app.post("/v1/memory/items/{item_id}/publish")
    def publish_memory(item_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _memory_json(runtime.memory.publish(ctx, item_id))

    @app.post("/v1/memory/items/{item_id}/review")
    def review_memory(item_id: str, body: MemoryReviewRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return _memory_json(runtime.memory.review(ctx, item_id, body.approve, body.reason))

    @app.post("/v1/memory/items/{item_id}/retire")
    def retire_memory(item_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _memory_json(runtime.memory.retire(ctx, item_id))

    @app.post("/v1/context/compile")
    def compile_context(body: ContextCompileRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.memory.compile_context(ctx, body.query, budget_chars=body.budget_chars, max_items=body.max_items)

    @app.post("/v1/tools/invoke")
    def invoke_tool(body: ToolInvokeRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tool_service.invoke(ctx, body.run_id, body.tool_name, body.args, body.idempotency_key)

    @app.get("/v1/approvals/{approval_id}")
    def get_approval(approval_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tool_service.get_approval(ctx, approval_id)

    @app.post("/v1/approvals/{approval_id}/decide")
    def decide_approval(approval_id: str, body: ApprovalDecisionRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tool_service.decide_approval(ctx, approval_id, body.decision)

    return app
