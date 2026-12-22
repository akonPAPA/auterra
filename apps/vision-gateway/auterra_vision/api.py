"""Local Vision Gateway HTTP API (events + synthetic Frigate ingest for tests)."""
from __future__ import annotations

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import __version__
from .service import VisionService


class FrigateIngest(BaseModel):
    topic: str = "frigate/events"
    payload: dict


def create_app(service: VisionService, api_token: str) -> FastAPI:
    app = FastAPI(title="AUTERRA Vision Gateway", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)

    def auth(authorization: str | None = Header(default=None)) -> None:
        if not authorization or not authorization.lower().startswith("bearer ") or authorization[7:].strip() != api_token:
            raise HTTPException(status_code=401, detail={"error": {"code": "UNAUTHENTICATED", "message": "Invalid token"}})

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        detail = exc.detail if isinstance(exc.detail, dict) and "error" in exc.detail else {"error": {"code": "ERROR", "message": str(exc.detail), "details": {}}}
        return JSONResponse(status_code=exc.status_code, content=detail)

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok", "service": "auterra-vision-gateway", "version": __version__, "ai_enabled": False, **service.stats()}

    @app.get("/v1/events")
    def events(limit: int = 100, _: None = Depends(auth)) -> dict:
        return {"items": service.list_events(limit=limit), "ai_enabled": False}

    @app.get("/v1/events/{event_id}")
    def event(event_id: str, _: None = Depends(auth)) -> dict:
        found = service.get_event(event_id)
        if found is None:
            raise HTTPException(status_code=404, detail={"error": {"code": "NOT_FOUND", "message": "Event not found", "details": {}}})
        return found

    @app.post("/v1/ingest/frigate")
    def ingest(body: FrigateIngest, _: None = Depends(auth)) -> dict:
        return service.ingest(body.topic, body.payload)

    return app
