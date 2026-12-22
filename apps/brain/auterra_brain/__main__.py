"""Local entrypoint for the Brain service.

Configuration is explicit environment configuration; with no token map every
authenticated endpoint fails closed. Example token map (dev only, never commit
real secrets): AUTERRA_BRAIN_AUTH_TOKENS='{"dev-token":{"id":"u1","tenant_id":"default","department_ids":["sales"],"scopes":["brain.run","brain.execute","memory.read","memory.write"],"clearance":"internal"}}'
"""
from __future__ import annotations

import json
import os

import uvicorn

from .api import build_runtime, create_app
from .archive import PaperlessArchiveClient
from .extractors import build_extractor_from_env
from .inference import LocalInferenceClient
from .keycloak import OidcJwtAuthenticator
from .roles import scopes_for_roles
from .security import AuthContext, Principal


def runtime_from_env():
    raw = os.environ.get("AUTERRA_BRAIN_AUTH_TOKENS", "")
    tokens: dict[str, AuthContext] = {}
    if raw:
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise RuntimeError("AUTERRA_BRAIN_AUTH_TOKENS must be a JSON object")
        for token, cfg in parsed.items():
            if not isinstance(token, str) or not token or not isinstance(cfg, dict):
                raise RuntimeError("invalid token configuration")
            granted_scopes = set(str(x) for x in cfg.get("scopes", []))
            if cfg.get("roles"):
                from .roles import ROLE_CATALOG
                unknown = [r for r in cfg["roles"] if r not in ROLE_CATALOG]
                if unknown:
                    raise RuntimeError("unknown corporate roles in token configuration")
                granted_scopes.update(scopes_for_roles(tuple(str(r) for r in cfg["roles"])))
            principal = Principal(
                id=str(cfg["id"]),
                tenant_id=str(cfg.get("tenant_id", "default")),
                department_ids=tuple(str(x) for x in cfg.get("department_ids", [])),
                scopes=frozenset(granted_scopes),
                clearance=str(cfg.get("clearance", "internal")),
                active=bool(cfg.get("active", True)),
            )
            tokens[token] = AuthContext(principal, frozenset(str(x) for x in cfg.get("step_up_scopes", [])))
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


def main() -> None:
    app = create_app(
        runtime_from_env(),
        rate_limit_per_minute=int(os.environ.get("AUTERRA_BRAIN_RATE_LIMIT_PER_MINUTE", "600")),
        max_body_bytes=int(os.environ.get("AUTERRA_BRAIN_MAX_BODY_BYTES", str(40 * 1024 * 1024))),
    )
    uvicorn.run(app, host=os.environ.get("AUTERRA_BRAIN_HOST", "127.0.0.1"), port=int(os.environ.get("AUTERRA_BRAIN_PORT", "8090")), log_level="info")


if __name__ == "__main__":
    main()
