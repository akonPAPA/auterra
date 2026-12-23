"""Local entrypoint for the Brain service.

Configuration is explicit environment configuration; with no token map every
authenticated endpoint fails closed. Example token map (dev only, never commit
real secrets): AUTERRA_BRAIN_AUTH_TOKENS='{"dev-token":{"id":"u1","tenant_id":"default","department_ids":["sales"],"scopes":["brain.run","brain.execute","memory.read","memory.write"],"clearance":"internal"}}'

Automation (all optional, fail closed when absent):
  AUTERRA_TENANT_ID              organization served by the internal automation engine
  AUTERRA_N8N_URL                n8n origin (served under /studio/)
  AUTERRA_N8N_API_KEY            n8n Public API key, held only by Brain
  AUTERRA_N8N_WEBHOOK_SECRET     shared HMAC secret for inbound facade calls and outbound event signatures
  AUTERRA_N8N_RUN_TOKEN          header token n8n webhook triggers require (X-Auterra-Run-Token)
  AUTERRA_BRAIN_FACADE_URL       the only URL template HTTP nodes may call
  AUTERRA_KEYCLOAK_URL / AUTERRA_KEYCLOAK_REALM / AUTERRA_KEYCLOAK_ADMIN_CLIENT_ID / AUTERRA_KEYCLOAK_ADMIN_CLIENT_SECRET
                                 service account (view-users, manage-users) for role assignments
  AUTERRA_TELEGRAM_BOT_TOKEN / AUTERRA_TELEGRAM_WEBHOOK_SECRET / AUTERRA_TELEGRAM_CHAT_AGENTS / AUTERRA_TELEGRAM_USERS
  AUTERRA_INT_<PROVIDER>_<SECRET> adapter secrets, e.g. AUTERRA_INT_KASPI_API_TOKEN, AUTERRA_INT_1C_USERNAME;
                                 adapters stay DISABLED until an admin runs a successful check and enables them
"""
from __future__ import annotations

import json
import os
import threading
from typing import Mapping

import uvicorn

from .access import KeycloakAdminClient
from .api import BrainRuntime, build_runtime, create_app
from .archive import PaperlessArchiveClient
from .extractors import build_extractor_from_env
from .inference import LocalInferenceClient
from .keycloak import OidcJwtAuthenticator
from .n8n_gateway import N8nGateway
from .outbound import AutomationOutbox
from .roles import ROLE_CATALOG, scopes_for_roles
from .security import AuthContext, Principal
from .telegram import TelegramService, TelegramTransport
from .workflows import N8nApiClient

# The n8n service identity may only create/move tasks it owns and read KPI overview (ADR-0001).
N8N_SERVICE_SCOPES = frozenset({"brain.tasks.read", "brain.tasks.write", "brain.tasks.assign", "analytics.read"})


def context_from_config(cfg: dict) -> AuthContext:
    if not isinstance(cfg, dict) or not cfg.get("id"):
        raise RuntimeError("invalid principal configuration")
    granted_scopes = set(str(x) for x in cfg.get("scopes", []))
    if cfg.get("roles"):
        unknown = [r for r in cfg["roles"] if r not in ROLE_CATALOG]
        if unknown:
            raise RuntimeError("unknown corporate roles in principal configuration")
        granted_scopes.update(scopes_for_roles(tuple(str(r) for r in cfg["roles"])))
    principal = Principal(
        id=str(cfg["id"]),
        tenant_id=str(cfg.get("tenant_id", "default")),
        department_ids=tuple(str(x) for x in cfg.get("department_ids", [])),
        scopes=frozenset(granted_scopes),
        clearance=str(cfg.get("clearance", "internal")),
        active=bool(cfg.get("active", True)),
        roles=tuple(sorted({str(r) for r in cfg.get("roles") or ()})),
        display_name=str(cfg.get("name") or cfg.get("display_name") or ""),
    )
    return AuthContext(principal, frozenset(str(x) for x in cfg.get("step_up_scopes", [])))


def runtime_from_env():
    raw = os.environ.get("AUTERRA_BRAIN_AUTH_TOKENS", "")
    tokens: dict[str, AuthContext] = {}
    if raw:
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise RuntimeError("AUTERRA_BRAIN_AUTH_TOKENS must be a JSON object")
        for token, cfg in parsed.items():
            if not isinstance(token, str) or not token:
                raise RuntimeError("invalid token configuration")
            tokens[token] = context_from_config(cfg)
    db_target = os.environ.get("AUTERRA_BRAIN_DATABASE_URL") or os.environ.get("AUTERRA_BRAIN_DB", "data/brain/brain.sqlite3")
    local_url = os.environ.get("AUTERRA_BRAIN_LOCAL_INFERENCE_URL")
    local_model = os.environ.get("AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL")
    inference_enabled = os.environ.get("AUTERRA_BRAIN_INFERENCE_ENABLED", "false").strip().lower() == "true"
    local_inference = None
    if inference_enabled and local_url and local_model:
        local_inference = LocalInferenceClient(
            local_url, local_model, api_key=os.environ.get("AUTERRA_BRAIN_LOCAL_INFERENCE_API_KEY") or None,
            timeout_seconds=float(os.environ.get("AUTERRA_BRAIN_LOCAL_INFERENCE_TIMEOUT", "30")),
            max_tokens=int(os.environ.get("AUTERRA_BRAIN_LOCAL_INFERENCE_MAX_TOKENS", "512")),
        )
    issuer = os.environ.get("AUTERRA_BRAIN_OIDC_ISSUER")
    audience = os.environ.get("AUTERRA_BRAIN_OIDC_AUDIENCE")
    document_extractor = build_extractor_from_env()
    document_storage_dir = os.environ.get("AUTERRA_BRAIN_DOCUMENTS_DIR") or None
    document_archive = None
    if os.environ.get("AUTERRA_BRAIN_PAPERLESS_URL") and os.environ.get("AUTERRA_BRAIN_PAPERLESS_TOKEN"):
        document_archive = PaperlessArchiveClient(os.environ["AUTERRA_BRAIN_PAPERLESS_URL"], os.environ["AUTERRA_BRAIN_PAPERLESS_TOKEN"])
    if issuer and audience:
        # Production/local corporate mode: bearer tokens are Keycloak access tokens.
        authenticator = OidcJwtAuthenticator(issuer=issuer, audience=audience)
        return build_runtime(db_target, authenticator=authenticator, inference=local_inference, document_extractor=document_extractor, document_storage_dir=document_storage_dir, document_archive=document_archive)
    return build_runtime(db_target, tokens=tokens, inference=local_inference, document_extractor=document_extractor, document_storage_dir=document_storage_dir, document_archive=document_archive)


def wire_integrations(runtime: BrainRuntime, env: Mapping[str, str]) -> AutomationOutbox | None:
    """Attach configured integrations to the runtime; returns the outbox when outbound delivery is configured."""
    tenant = env.get("AUTERRA_TENANT_ID", "default")
    n8n_url, secret, run_token = env.get("AUTERRA_N8N_URL", ""), env.get("AUTERRA_N8N_WEBHOOK_SECRET", ""), env.get("AUTERRA_N8N_RUN_TOKEN", "")
    if secret:
        service = AuthContext(Principal("svc-n8n", tenant, (), N8N_SERVICE_SCOPES, "internal"))
        runtime.n8n_gateway = N8nGateway(runtime.db, runtime.tasks, runtime.analytics, service, secret)
    if n8n_url and env.get("AUTERRA_N8N_API_KEY"):
        runtime.workflows.client = N8nApiClient(n8n_url, env["AUTERRA_N8N_API_KEY"], run_token=run_token)
        runtime.workflows.tenant_id = tenant
        runtime.workflows.facade = env.get("AUTERRA_BRAIN_FACADE_URL") or runtime.workflows.facade
    admin_keys = ("AUTERRA_KEYCLOAK_URL", "AUTERRA_KEYCLOAK_REALM", "AUTERRA_KEYCLOAK_ADMIN_CLIENT_ID", "AUTERRA_KEYCLOAK_ADMIN_CLIENT_SECRET")
    if all(env.get(k) for k in admin_keys):
        runtime.access.client = KeycloakAdminClient(*(env[k] for k in admin_keys))
        runtime.access.tenant_id = tenant
    if env.get("AUTERRA_TELEGRAM_BOT_TOKEN") and env.get("AUTERRA_TELEGRAM_WEBHOOK_SECRET"):
        chat_agents = {str(k): str(v) for k, v in json.loads(env.get("AUTERRA_TELEGRAM_CHAT_AGENTS", "{}")).items()}
        unknown = sorted(a for a in chat_agents.values() if runtime.agents.get(a) is None)
        if unknown:
            raise RuntimeError("AUTERRA_TELEGRAM_CHAT_AGENTS references unknown agents")
        users = {str(k): context_from_config(v) for k, v in json.loads(env.get("AUTERRA_TELEGRAM_USERS", "{}")).items()}
        runtime.telegram = TelegramService(runtime.db, runtime.chat, TelegramTransport(env["AUTERRA_TELEGRAM_BOT_TOKEN"]), env["AUTERRA_TELEGRAM_WEBHOOK_SECRET"],
                                           chat_agents, users, runtime.inference, documents=runtime.documents)
    hub = runtime.integrations
    hub.tenant_id = tenant
    hub.secrets = {a.id: {s: env.get(f"AUTERRA_INT_{a.id.upper()}_{s.upper()}", "") for s in a.secrets} for a in hub.adapters.values()}
    if n8n_url and secret and run_token:
        outbox = AutomationOutbox(runtime.db, runtime.scheduler, runtime.workflows, origin=n8n_url, run_token=run_token, signing_secret=secret)
        hub.emit = outbox.emit
        return outbox
    return None


def main() -> None:
    runtime = runtime_from_env()
    outbox = wire_integrations(runtime, os.environ)
    app = create_app(
        runtime,
        rate_limit_per_minute=int(os.environ.get("AUTERRA_BRAIN_RATE_LIMIT_PER_MINUTE", "600")),
        max_body_bytes=int(os.environ.get("AUTERRA_BRAIN_MAX_BODY_BYTES", str(40 * 1024 * 1024))),
    )
    stop = threading.Event()
    if outbox is not None:
        threading.Thread(target=outbox.run_forever, args=(stop,), kwargs={"interval_seconds": float(os.environ.get("AUTERRA_AUTOMATION_OUTBOX_INTERVAL", "15"))},
                         name="automation-outbox", daemon=True).start()
    threading.Thread(target=runtime.integrations.run_forever, args=(stop,), kwargs={"interval_seconds": float(os.environ.get("AUTERRA_INTEGRATIONS_INTERVAL", "15"))},
                     name="integration-hub", daemon=True).start()
    uvicorn.run(app, host=os.environ.get("AUTERRA_BRAIN_HOST", "127.0.0.1"), port=int(os.environ.get("AUTERRA_BRAIN_PORT", "8090")), log_level="info")


if __name__ == "__main__":
    main()
