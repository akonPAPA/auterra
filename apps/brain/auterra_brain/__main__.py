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
            principal = Principal(
                id=str(cfg["id"]),
                tenant_id=str(cfg.get("tenant_id", "default")),
                department_ids=tuple(str(x) for x in cfg.get("department_ids", [])),
                scopes=frozenset(str(x) for x in cfg.get("scopes", [])),
                clearance=str(cfg.get("clearance", "internal")),
                active=bool(cfg.get("active", True)),
            )
            tokens[token] = AuthContext(principal, frozenset(str(x) for x in cfg.get("step_up_scopes", [])))
    db_target = os.environ.get("AUTERRA_BRAIN_DATABASE_URL") or os.environ.get("AUTERRA_BRAIN_DB", "data/brain/brain.sqlite3")
    return build_runtime(db_target, tokens=tokens)


def main() -> None:
    app = create_app(runtime_from_env())
    uvicorn.run(app, host=os.environ.get("AUTERRA_BRAIN_HOST", "127.0.0.1"), port=int(os.environ.get("AUTERRA_BRAIN_PORT", "8090")), log_level="info")


if __name__ == "__main__":
    main()
