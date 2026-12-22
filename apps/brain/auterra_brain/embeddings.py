"""Disabled-by-default embedding/pgvector adapter contract.

No embedding inference is called in this build. Callers must treat status
enabled=false as unavailable; no synthetic vectors are returned in production.
"""
from __future__ import annotations

from typing import Protocol, runtime_checkable

from .db import Database
from .errors import Unavailable

DEFAULT_DIMENSIONS = 0


class EmbeddingsUnavailable(Unavailable):
    code = "EMBEDDINGS_UNAVAILABLE"


@runtime_checkable
class EmbeddingProvider(Protocol):
    name: str
    dimensions: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


class EmbeddingService:
    def __init__(self, db: Database, *, provider: EmbeddingProvider | None = None, enabled: bool = False):
        self.db = db
        self.provider = provider
        self.requested_enabled = bool(enabled)

    def pgvector_available(self) -> bool:
        if self.db.backend != "postgresql":
            return False
        try:
            with self.db.read() as conn:
                return conn.execute("SELECT 1 FROM pg_available_extensions WHERE name='vector'").fetchone() is not None
        except Exception:
            return False

    def status(self) -> dict:
        active = self.requested_enabled and self.provider is not None
        return {"enabled": active, "provider": getattr(self.provider, "name", "disabled") if active else "disabled", "dimensions": getattr(self.provider, "dimensions", DEFAULT_DIMENSIONS) if active else 0, "pgvector_available": self.pgvector_available(), "notice": "Embeddings inference and vector retrieval are disabled in this build" if not active else "embedding provider configured"}

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not self.requested_enabled or self.provider is None:
            raise EmbeddingsUnavailable("Embeddings inference is disabled")
        return self.provider.embed(texts)
