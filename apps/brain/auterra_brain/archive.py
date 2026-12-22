"""Optional Paperless-ngx archive export adapter with idempotent submission record."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Callable, Protocol, Any

import httpx

from .db import Database
from .documents import DocumentService
from .errors import BrainError, Conflict, NotFound, Unavailable, ValidationFailure
from .security import AuthContext
from .util import new_id, now_utc, to_iso


class ArchiveUnavailable(Unavailable):
    code = "ARCHIVE_UNAVAILABLE"


class PaperlessArchiveClient:
    """Paperless-ngx REST API: POST /api/documents/post_document/ (multipart)."""

    archive_name = "paperless"

    def __init__(self, base_url: str, token: str, *, transport: httpx.BaseTransport | None = None, timeout: float = 30.0):
        if not base_url or not token:
            raise ValueError("Paperless base_url and token are required")
        self.base_url = base_url.rstrip("/")
        self._token = token
        self._client = httpx.Client(base_url=self.base_url, timeout=timeout, transport=transport)

    def submit(self, *, filename: str, mime: str, content: bytes, title: str) -> str:
        try:
            response = self._client.post("/api/documents/post_document/", headers={"Authorization": f"Token {self._token}"}, files={"document": (filename, content, mime)}, data={"title": title})
        except httpx.HTTPError:
            raise ArchiveUnavailable("Paperless archive is unavailable")
        if response.status_code >= 400:
            raise ArchiveUnavailable("Paperless archive rejected document")
        try:
            data = response.json()
        except Exception:
            raise ArchiveUnavailable("Paperless archive returned invalid response")
        if isinstance(data, dict):
            ref = data.get("task_id") or data.get("result") or data.get("id")
        elif isinstance(data, str):
            ref = data
        else:
            ref = None
        return str(ref)[:500] if ref is not None else "submitted"


class ArchiveService:
    def __init__(self, db: Database, documents: DocumentService, archive: Any | None = None, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.documents = documents
        self.archive = archive
        self.clock = clock

    def export(self, ctx: AuthContext, doc_id: str) -> dict:
        ctx.require("documents.publish")
        if self.archive is None:
            raise ArchiveUnavailable("Document archive is not configured")
        doc = self.documents.get_document(ctx, doc_id)
        if doc["status"] != "PUBLISHED":
            raise Conflict("Only PUBLISHED documents can be exported to archive")
        archive_name = str(getattr(self.archive, "archive_name", "paperless"))
        with self.db.read() as conn:
            existing = conn.execute("SELECT * FROM document_archive_exports WHERE document_id=? AND archive_name=?", (doc_id, archive_name)).fetchone()
        if existing is not None:
            item = dict(existing); item["duplicate"] = True
            return item
        content = self.documents.get_content(ctx, doc_id)
        try:
            reference = self.archive.submit(filename=doc["filename"], mime=doc["mime"], content=content, title=doc["filename"])
        except BrainError:
            raise
        except Exception:
            raise ArchiveUnavailable("Paperless archive is unavailable")
        now = self.clock()
        record_id = new_id("arc")
        with self.db.tx() as conn:
            existing = conn.execute("SELECT * FROM document_archive_exports WHERE document_id=? AND archive_name=?", (doc_id, archive_name)).fetchone()
            if existing is not None:
                item = dict(existing); item["duplicate"] = True
                return item
            conn.execute("INSERT INTO document_archive_exports (id,tenant_id,document_id,archive_name,external_ref,status,requested_by,created_at) VALUES (?,?,?,?,?,?,?,?)",
                         (record_id, ctx.principal.tenant_id, doc_id, archive_name, str(reference)[:500], "SUBMITTED", ctx.principal.id, to_iso(now)))
            item = dict(conn.execute("SELECT * FROM document_archive_exports WHERE id=?", (record_id,)).fetchone())
            item["duplicate"] = False
            return item

    def list(self, ctx: AuthContext, doc_id: str) -> list[dict]:
        ctx.require("documents.read")
        # Visibility / tenant check via document service (also handles retention).
        self.documents.get_document(ctx, doc_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM document_archive_exports WHERE document_id=? AND tenant_id=? ORDER BY created_at DESC", (doc_id, ctx.principal.tenant_id)).fetchall()
        return [dict(r) for r in rows]
