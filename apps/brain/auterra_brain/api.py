"""FastAPI adapter for AUTERRA Corporate Brain baseline."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
import base64
from pathlib import Path
from typing import Callable, Any

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import __version__
from .analytics import AnalyticsService
from .archive import ArchiveService
from .audit import AuditService
from .automation import AutomationService
from .chat import ChatService
from .db import Database
from .documents import DocumentExtractor, DocumentService
from .embeddings import EmbeddingService
from .errors import BrainError, NotFound, ValidationFailure
from .hardening import RateLimiter, client_key, security_headers
from .inference import InferenceProvider, UnavailableInference
from .memory import MemoryService
from .n8n_gateway import N8nGateway
from .registry import AgentRegistry
from .runs import RunService
from .roles import roles_catalog
from .scheduler import Scheduler
from .security import Authenticator, AuthContext
from .tasks import TaskService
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
    chat: ChatService
    tasks: TaskService
    automation: AutomationService
    documents: DocumentService
    analytics: AnalyticsService
    audit: AuditService
    archive: ArchiveService
    embeddings: EmbeddingService
    telegram: Any | None = None
    n8n_gateway: Any | None = None


def build_runtime(db_path: str | Path, *, tokens: dict[str, AuthContext] | None = None,
                  clock: Callable[[], datetime] = now_utc, inference: InferenceProvider | None = None,
                  agents: AgentRegistry | None = None, tools: ToolRegistry | None = None,
                  authenticator: Any | None = None, telegram: Any | None = None,
                  document_storage_dir: str | Path | None = None, document_extractor: DocumentExtractor | None = None,
                  n8n_gateway: Any | None = None, document_archive: Any | None = None) -> BrainRuntime:
    db = Database(db_path)
    db.migrate()
    agents = agents or AgentRegistry()
    auth = authenticator or Authenticator(tokens)
    memory = MemoryService(db, clock=clock)
    runs = RunService(db, agents, clock=clock, context_compiler=lambda c, q: memory.compile_context(c, q, budget_chars=4000, max_items=6))
    tools = tools or build_default_tools(memory)
    tool_service = ToolService(db, tools, runs, agents, clock=clock)
    scheduler = Scheduler(db, clock=clock)
    chat = ChatService(db, runs, agents, clock=clock)
    tasks = TaskService(db, clock=clock)
    automation = AutomationService(db, clock=clock)
    if document_storage_dir is None:
        document_storage_dir = (Path("data/brain/documents") if db.dsn else Path(db.path).parent / "documents")
    documents = DocumentService(db, document_storage_dir, extractor=document_extractor, clock=clock)
    analytics = AnalyticsService(db, clock=clock)
    audit = AuditService(db, clock=clock)
    archive = ArchiveService(db, documents, document_archive, clock=clock)
    embeddings = EmbeddingService(db)
    inference = inference or UnavailableInference()
    return BrainRuntime(db=db, agents=agents, authenticator=auth, runs=runs, memory=memory, tools=tools,
                        tool_service=tool_service, scheduler=scheduler, inference=inference, chat=chat, tasks=tasks, automation=automation, documents=documents, analytics=analytics, audit=audit, archive=archive, embeddings=embeddings, telegram=telegram, n8n_gateway=n8n_gateway)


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


class ConversationCreateRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=200)


class MessageSendRequest(BaseModel):
    content: str = Field(min_length=1, max_length=50_000)


class TaskCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=20_000)
    assignee_id: str | None = Field(default=None, max_length=128)
    department_id: str | None = Field(default=None, max_length=128)
    priority: str = Field(default="MEDIUM", pattern="^(LOW|MEDIUM|HIGH|CRITICAL)$")
    due_at: str | None = None
    initial_status: str = Field(default="TODO", pattern="^(BACKLOG|TODO)$")
    source_run_id: str | None = Field(default=None, max_length=128)


class TaskStatusRequest(BaseModel):
    target: str = Field(pattern="^(BACKLOG|TODO|IN_PROGRESS|WAITING_APPROVAL|BLOCKED|DONE|CANCELLED)$")
    expected_version: int = Field(ge=1)
    note: str = Field(default="", max_length=2000)


class TaskAssignRequest(BaseModel):
    assignee_id: str = Field(min_length=1, max_length=128)
    expected_version: int = Field(ge=1)


class AutomationModeRequest(BaseModel):
    target: str = Field(pattern="^(REVIEW|AI_REVIEW|FULL_SECURITY)$")
    expected_version: int = Field(ge=0)
    acknowledgements: list[str] = Field(default_factory=list)
    reason: str = Field(min_length=1, max_length=2000)


class DocumentCreateRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    mime: str = Field(min_length=3, max_length=128)
    content_base64: str = Field(min_length=1)
    scope: str = "personal"
    classification: str = "internal"
    department_id: str | None = None
    trust_state: str = "trusted"
    retention_days: int | None = Field(default=None, ge=1, le=3650)
    source_ref: str = Field(default="", max_length=500)


class DocumentReviewRequest(BaseModel):
    approve: bool
    reason: str = Field(min_length=1, max_length=2000)


class DocumentUpdateRequest(BaseModel):
    content_base64: str = Field(min_length=1)
    filename: str | None = Field(default=None, max_length=255)
    mime: str | None = Field(default=None, max_length=128)


class MetricEventRequest(BaseModel):
    event_id: str = Field(min_length=1, max_length=128)
    event_type: str = Field(min_length=2, max_length=64)
    occurred_at: str
    amount_minor: int | None = None
    currency: str | None = None
    dimensions: dict[str, Any] = Field(default_factory=dict)
    source: str = Field(default="core", max_length=128)


def _doc_out(d: dict) -> dict:
    out = {k: v for k, v in d.items() if k != "extracted_text"}
    out["extracted_text_length"] = len(d.get("extracted_text") or "")
    return out


def _run_json(run) -> dict:
    return asdict(run)


def _memory_json(item) -> dict:
    return asdict(item)


def _materialize_tokens(tokens: dict[str, AuthContext] | None) -> dict[str, AuthContext]:
    return dict(tokens or {})


def create_app(runtime: BrainRuntime, *, rate_limit_per_minute: int = 600, max_body_bytes: int = 40 * 1024 * 1024) -> FastAPI:
    app = FastAPI(title="AUTERRA Corporate Brain", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.runtime = runtime
    limiter = RateLimiter(rate_limit_per_minute, 60.0)

    @app.middleware("http")
    async def abuse_and_headers(request: Request, call_next):
        https = request.url.scheme == "https" or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
        if request.url.path in {"/healthz", "/readyz"}:
            response = await call_next(request)
        else:
            key = client_key(request.headers.get("authorization"), request.client.host if request.client else "unknown")
            allowed, retry_after = limiter.allow(key)
            if not allowed:
                response = JSONResponse(status_code=429, content={"error": {"code": "RATE_LIMITED", "message": "Too many requests", "details": {"retry_after_seconds": retry_after}}}, headers={"Retry-After": str(retry_after)})
            else:
                try:
                    declared = int(request.headers.get("content-length") or "0")
                except ValueError:
                    declared = -1
                if declared > max_body_bytes:
                    response = JSONResponse(status_code=413, content={"error": {"code": "PAYLOAD_TOO_LARGE", "message": "Request body is too large", "details": {"max_body_bytes": max_body_bytes}}})
                else:
                    response = await call_next(request)
        for header, value in security_headers(https=https).items():
            response.headers[header] = value
        return response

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

    def auth(request: Request, authorization: str | None = Header(default=None)) -> AuthContext:
        token = None
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
        ctx = runtime.authenticator.resolve(token)
        request.state.auth_context = ctx
        return ctx

    @app.middleware("http")
    async def audit_authenticated_mutations(request: Request, call_next):
        response = await call_next(request)
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            ctx = getattr(request.state, "auth_context", None)
            if ctx is not None:
                route = request.scope.get("route")
                route_path = getattr(route, "path", request.url.path)
                resource_type = next((p for p in route_path.split("/") if p and p not in {"v1", "integrations"}), "api")
                resource_id = next((str(v) for v in getattr(request, "path_params", {}).values() if v), None)
                try:
                    runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, f"{request.method} {route_path}", "SUCCESS" if response.status_code < 400 else f"ERROR_{response.status_code}",
                                          resource_type=resource_type, resource_id=resource_id, detail={"status_code": response.status_code, "path": request.url.path})
                except Exception:
                    return JSONResponse(status_code=500, content={"error": {"code": "AUDIT_LOG_UNAVAILABLE", "message": "Audit sink failure", "details": {}}})
        return response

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

    @app.get("/v1/roles")
    def list_roles(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.run")
        return {"items": roles_catalog()}

    @app.get("/v1/automation/modes")
    def automation_modes(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.automation.read")
        return {"items": runtime.automation.modes()}

    @app.get("/v1/automation/settings/{scope_key}")
    def get_automation(scope_key: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.automation.get(ctx, scope_key)

    @app.post("/v1/automation/settings/{scope_key}")
    def set_automation(scope_key: str, body: AutomationModeRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.automation.set_mode(ctx, body.target, body.expected_version, body.acknowledgements, body.reason, scope_key=scope_key)

    @app.get("/v1/automation/settings/{scope_key}/events")
    def automation_events(scope_key: str, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.automation.events(ctx, scope_key)}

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

    @app.post("/v1/conversations", status_code=201)
    def create_conversation(body: ConversationCreateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.chat.create_conversation(ctx, body.agent_id, body.title)

    @app.get("/v1/conversations")
    def list_conversations(ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.chat.list_conversations(ctx)}

    @app.get("/v1/conversations/{conversation_id}")
    def get_conversation(conversation_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.chat.get_conversation(ctx, conversation_id)

    @app.get("/v1/conversations/{conversation_id}/messages")
    def list_messages(conversation_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.chat.list_messages(ctx, conversation_id)}

    @app.post("/v1/conversations/{conversation_id}/messages")
    def send_message(conversation_id: str, body: MessageSendRequest, ctx: AuthContext = Depends(auth)) -> dict:
        result = runtime.chat.send_message(ctx, conversation_id, body.content, runtime.inference)
        result["run"] = _run_json(result["run"])
        return result

    @app.post("/v1/conversations/{conversation_id}/archive")
    def archive_conversation(conversation_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.chat.archive(ctx, conversation_id)

    @app.post("/v1/tasks", status_code=201)
    def create_task(body: TaskCreateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tasks.create_task(ctx, **body.model_dump())

    @app.get("/v1/tasks")
    def list_tasks(status: str | None = None, assignee_id: str | None = None, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.tasks.list_tasks(ctx, status=status, assignee_id=assignee_id)}

    @app.get("/v1/tasks/{task_id}")
    def get_task(task_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tasks.get_task(ctx, task_id)

    @app.get("/v1/tasks/{task_id}/events")
    def task_events(task_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.tasks.events(ctx, task_id)}

    @app.post("/v1/tasks/{task_id}/status")
    def update_task_status(task_id: str, body: TaskStatusRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tasks.update_status(ctx, task_id, body.target, body.expected_version, note=body.note)

    @app.post("/v1/tasks/{task_id}/assign")
    def assign_task(task_id: str, body: TaskAssignRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.tasks.assign(ctx, task_id, body.assignee_id, body.expected_version)

    @app.post("/v1/integrations/telegram/webhook")
    async def telegram_webhook(request: Request, x_telegram_bot_api_secret_token: str | None = Header(default=None, alias="X-Telegram-Bot-Api-Secret-Token")) -> dict:
        if runtime.telegram is None:
            raise NotFound("Telegram integration is not configured")
        try:
            update = await request.json()
        except Exception:
            raise ValidationFailure("invalid Telegram JSON")
        return runtime.telegram.handle_update(update, x_telegram_bot_api_secret_token)

    @app.get("/v1/documents/search")
    def search_documents(q: str, limit: int = 8, ctx: AuthContext = Depends(auth)) -> dict:
        hits = runtime.documents.search(ctx, q, limit)
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.search", "SUCCESS", resource_type="documents", detail={"result_count": len(hits), "limit": limit})
        return {"items": hits}

    @app.get("/v1/documents")
    def list_documents(ctx: AuthContext = Depends(auth)) -> dict:
        items = [_doc_out(d) for d in runtime.documents.list_documents(ctx)]
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.list", "SUCCESS", resource_type="documents", detail={"result_count": len(items)})
        return {"items": items}

    @app.post("/v1/documents", status_code=201)
    def create_document(body: DocumentCreateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        try:
            content = base64.b64decode(body.content_base64, validate=True)
        except Exception:
            raise ValidationFailure("content_base64 is not valid base64")
        d = runtime.documents.create_document(ctx, filename=body.filename, mime=body.mime, content=content, scope=body.scope, classification=body.classification, department_id=body.department_id, trust_state=body.trust_state, retention_days=body.retention_days, source_ref=body.source_ref)
        return _doc_out(d)

    @app.get("/v1/documents/{doc_id}")
    def get_document(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        d = runtime.documents.get_document(ctx, doc_id)
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.get", "SUCCESS", resource_type="document", resource_id=doc_id)
        return _doc_out(d)

    @app.get("/v1/documents/{doc_id}/content")
    def get_document_content(doc_id: str, ctx: AuthContext = Depends(auth)) -> Response:
        d = runtime.documents.get_document(ctx, doc_id)
        content = runtime.documents.get_content(ctx, doc_id)
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.content.read", "SUCCESS", resource_type="document", resource_id=doc_id, detail={"version": d["current_version"], "size_bytes": len(content)})
        return Response(content=content, media_type=d["mime"], headers={"X-Auterra-Content-SHA256": d["content_hash"]})

    @app.put("/v1/documents/{doc_id}/content")
    def update_document_content(doc_id: str, body: DocumentUpdateRequest, ctx: AuthContext = Depends(auth)) -> dict:
        try:
            content = base64.b64decode(body.content_base64, validate=True)
        except Exception:
            raise ValidationFailure("content_base64 is not valid base64")
        return _doc_out(runtime.documents.update_document(ctx, doc_id, content=content, mime=body.mime, filename=body.filename))

    @app.get("/v1/documents/{doc_id}/versions")
    def get_document_versions(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        items = runtime.documents.list_versions(ctx, doc_id)
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.versions.list", "SUCCESS", resource_type="document", resource_id=doc_id, detail={"versions": len(items)})
        return {"items": items}

    @app.get("/v1/documents/{doc_id}/versions/{version}/content")
    def get_document_version_content(doc_id: str, version: int, ctx: AuthContext = Depends(auth)) -> Response:
        entry, content = runtime.documents.get_version_content(ctx, doc_id, version)
        runtime.audit.append(ctx.principal.tenant_id, ctx.principal.id, "documents.version.content.read", "SUCCESS", resource_type="document", resource_id=doc_id, detail={"version": entry["version"], "size_bytes": len(content)})
        return Response(content=content, media_type=entry["mime"], headers={"X-Auterra-Content-SHA256": entry["content_hash"], "X-Auterra-Document-Version": str(entry["version"])})

    @app.post("/v1/documents/{doc_id}/extract")
    def extract_document(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _doc_out(runtime.documents.extract(ctx, doc_id))

    @app.post("/v1/documents/{doc_id}/publish")
    def publish_document(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _doc_out(runtime.documents.publish(ctx, doc_id))

    @app.post("/v1/documents/{doc_id}/review")
    def review_document(doc_id: str, body: DocumentReviewRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return _doc_out(runtime.documents.review(ctx, doc_id, body.approve, body.reason))

    @app.post("/v1/documents/{doc_id}/retire")
    def retire_document(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return _doc_out(runtime.documents.retire(ctx, doc_id))

    @app.post("/v1/documents/{doc_id}/archive")
    def archive_document(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.archive.export(ctx, doc_id)

    @app.get("/v1/documents/{doc_id}/archive")
    def document_archive_status(doc_id: str, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.archive.list(ctx, doc_id)}

    @app.post("/v1/analytics/events", status_code=201)
    def ingest_metric_event(body: MetricEventRequest, ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.analytics.ingest_event(ctx, **body.model_dump())

    @app.get("/v1/analytics/overview")
    def analytics_overview(ctx: AuthContext = Depends(auth)) -> dict:
        return runtime.analytics.overview(ctx)

    @app.get("/v1/audit/events")
    def audit_events(limit: int = 100, ctx: AuthContext = Depends(auth)) -> dict:
        return {"items": runtime.audit.list(ctx, limit=limit), "chain_valid": runtime.audit.verify_chain(ctx.principal.tenant_id)}

    @app.get("/v1/inference/status")
    def inference_status(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.run")
        enabled = not isinstance(runtime.inference, UnavailableInference)
        return {
            "enabled": enabled,
            "mode": "local_openai_compatible" if enabled else "disabled",
            "capabilities": {"text": enabled, "vision": False, "embeddings": False},
            "notice": "Inference is enabled for text only" if enabled else "Inference is disabled (INFERENCE_ENABLED=false); manual mode only, no model calls are made",
        }

    @app.get("/v1/embeddings/status")
    def embeddings_status(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.run")
        return runtime.embeddings.status()

    @app.get("/v1/integrations/status")
    def integrations_status(ctx: AuthContext = Depends(auth)) -> dict:
        ctx.require("brain.run")
        inferred = not isinstance(runtime.inference, UnavailableInference)
        items = [
            {"id": "brain", "status": "CONNECTED", "detail": f"database backend: {runtime.db.backend}"},
            {"id": "inference", "status": "ENABLED" if inferred else "DISABLED", "detail": "manual mode; no model calls" if not inferred else "local text adapter configured"},
            {"id": "telegram", "status": "CONFIGURED" if runtime.telegram is not None else "NOT_CONFIGURED", "detail": "direct webhook adapter; real bot token not exposed"},
            {"id": "n8n", "status": "CONFIGURED" if runtime.n8n_gateway is not None else "NOT_CONFIGURED", "detail": "HMAC signed inbound webhook"},
            {"id": "paperless", "status": "CONFIGURED" if runtime.archive.archive is not None else "NOT_CONFIGURED", "detail": "archive export adapter; token not exposed"},
            {"id": "1c", "status": "NOT_CONFIGURED", "detail": "no authorized test OData endpoint; real calls not made"},
            {"id": "ozon", "status": "NOT_CONFIGURED", "detail": "no seller credentials"},
            {"id": "kaspi", "status": "NOT_CONFIGURED", "detail": "no seller credentials"},
            {"id": "wildberries", "status": "NOT_CONFIGURED", "detail": "no seller credentials"},
            {"id": "traccar", "status": "NOT_CONFIGURED", "detail": "GPS adapter not implemented"},
            {"id": "chatwoot", "status": "NOT_CONFIGURED", "detail": "no Chatwoot runtime/credentials"},
            {"id": "whatsapp", "status": "NOT_CONFIGURED", "detail": "no official Cloud API credentials"},
        ]
        return {"items": items, "vision_gateway": "separate_service_configured_by_portal_env"}

    @app.post("/v1/integrations/n8n/webhook")
    async def n8n_webhook(request: Request, x_auterra_timestamp: str | None = Header(default=None, alias="X-Auterra-Timestamp"), x_auterra_signature: str | None = Header(default=None, alias="X-Auterra-Signature")) -> dict:
        if runtime.n8n_gateway is None:
            raise NotFound("n8n integration is not configured")
        raw = await request.body()
        return runtime.n8n_gateway.receive(raw, x_auterra_timestamp, x_auterra_signature)

    return app
