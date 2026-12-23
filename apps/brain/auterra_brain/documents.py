"""Durable document vault with content-addressed storage, extraction and ACL search."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
import hashlib
import json
import os
from pathlib import Path
import tempfile
from typing import Callable, Protocol, runtime_checkable

from .db import Database
from .errors import BrainError, Conflict, Forbidden, NotFound, Unavailable, ValidationFailure
from .pagination import clamp_limit, decode_cursor, encode_cursor
from .security import AuthContext
from .util import new_id, now_utc, sha256_text, to_iso, from_iso, tokens_for_search

ALLOWED_MIME = {
    "application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/markdown", "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
MAX_EXTRACT_CHARS = 2_000_000


class ExtractionUnavailable(Unavailable):
    code = "DOCUMENT_EXTRACTION_UNAVAILABLE"


class DocumentIntegrityError(BrainError):
    code = "DOCUMENT_INTEGRITY_FAILED"
    http_status = 500


@dataclass(frozen=True)
class ExtractionResult:
    text: str
    meta: dict = field(default_factory=dict)


@runtime_checkable
class DocumentExtractor(Protocol):
    def extract(self, content: bytes, mime: str, filename: str) -> ExtractionResult: ...


class PlainTextExtractor:
    """Built-in deterministic extractor for text-like documents; no OCR pretence."""
    supported = {"text/plain", "text/markdown", "application/json"}

    def extract(self, content: bytes, mime: str, filename: str) -> ExtractionResult:
        if mime not in self.supported:
            raise ExtractionUnavailable("OCR/parser provider is not configured for this MIME type")
        try:
            text = content.decode("utf-8", errors="strict")
        except UnicodeDecodeError:
            raise ExtractionUnavailable("Text document is not valid UTF-8")
        return ExtractionResult(text=text[:MAX_EXTRACT_CHARS], meta={"provider": "plain-text", "truncated": len(text) > MAX_EXTRACT_CHARS})


def _doc(row) -> dict:
    data = dict(row)
    raw = data.pop("extraction_meta_json", None)
    data["extraction_meta"] = json.loads(raw) if raw else None
    return data


class DocumentService:
    def __init__(self, db: Database, storage_dir: str | Path, *, extractor: DocumentExtractor | None = None,
                 clock: Callable[[], datetime] = now_utc, max_bytes: int = 25 * 1024 * 1024):
        self.db = db
        self.root = Path(storage_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self.extractor = extractor or PlainTextExtractor()
        self.clock = clock
        self.max_bytes = max_bytes

    def _event(self, conn, doc_id: str, actor_id: str, kind: str, detail: dict, now: datetime) -> None:
        conn.execute("INSERT INTO document_events (document_id,actor_id,kind,detail_json,created_at) VALUES (?,?,?,?,?)", (doc_id, actor_id, kind, json.dumps(detail, ensure_ascii=False, sort_keys=True), to_iso(now)))

    def _path(self, storage_key: str) -> Path:
        return self.root / storage_key

    def _store_bytes(self, digest: str, content: bytes) -> str:
        key = f"{digest[:2]}/{digest}"
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            if hashlib.sha256(target.read_bytes()).hexdigest() == digest:
                return key
            raise DocumentIntegrityError("Stored blob does not match content hash")
        fd, temp_name = tempfile.mkstemp(prefix=".tmp-", dir=str(target.parent))
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(content)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(temp_name, target)
        finally:
            try:
                os.unlink(temp_name)
            except FileNotFoundError:
                pass
        return key

    def _visible(self, ctx: AuthContext, d: dict, now: datetime) -> bool:
        p = ctx.principal
        if not p.active or d["tenant_id"] != p.tenant_id:
            return False
        if d["retention_until"] and from_iso(d["retention_until"]) <= now:
            return False
        if d["status"] in {"DRAFT", "QUARANTINED", "REJECTED", "RETIRED"}:
            return p.id == d["owner_id"] or p.has("documents.review") or p.has("brain.admin")
        if d["status"] != "PUBLISHED":
            return False
        from .security import CLASSIFICATION_ORDER
        if CLASSIFICATION_ORDER.get(d["classification"], 999) > CLASSIFICATION_ORDER.get(p.clearance, -1):
            return False
        if d["scope"] == "personal":
            return p.id == d["owner_id"] or p.has("brain.admin")
        if d["scope"] == "department":
            return d["department_id"] in p.department_ids
        return d["scope"] == "corporate"

    def create_document(self, ctx: AuthContext, *, filename: str, mime: str, content: bytes, scope: str = "personal",
                        classification: str = "internal", source_ref: str = "", trust_state: str = "trusted",
                        department_id: str | None = None, retention_days: int | None = None) -> dict:
        ctx.require("documents.write")
        if not isinstance(content, (bytes, bytearray)) or len(content) == 0:
            raise ValidationFailure("document content must be non-empty bytes")
        if len(content) > self.max_bytes:
            raise ValidationFailure("document is too large")
        clean_name = Path(str(filename).replace("\\", "/")).name
        if not clean_name or clean_name in {".", ".."} or len(clean_name) > 255 or "\x00" in clean_name:
            raise ValidationFailure("invalid filename")
        if mime not in ALLOWED_MIME:
            raise ValidationFailure("unsupported MIME type")
        if scope not in {"personal", "department", "corporate"}:
            raise ValidationFailure("unsupported document scope")
        from .security import CLASSIFICATION_ORDER
        if classification not in CLASSIFICATION_ORDER:
            raise ValidationFailure("invalid classification")
        if not ctx.can_read_classification(classification):
            raise Forbidden("Classification exceeds principal clearance")
        if scope == "department":
            if not department_id:
                raise ValidationFailure("department_id is required for department scope")
            if department_id not in ctx.principal.department_ids and not ctx.principal.has("brain.admin"):
                raise Forbidden("Cannot write to another department")
        elif department_id is not None:
            raise ValidationFailure("department_id only valid for department scope")
        if trust_state not in {"trusted", "untrusted"}:
            raise ValidationFailure("invalid trust_state")
        if retention_days is not None and (not isinstance(retention_days, int) or not 1 <= retention_days <= 3650):
            raise ValidationFailure("retention_days must be 1..3650")
        digest = hashlib.sha256(content).hexdigest()
        key = self._store_bytes(digest, bytes(content))
        now = self.clock()
        retention = to_iso(now + timedelta(days=retention_days)) if retention_days is not None else None
        doc_id = new_id("doc")
        status = "DRAFT" if trust_state == "trusted" else "QUARANTINED"
        with self.db.tx() as conn:
            conn.execute("INSERT INTO documents (id,tenant_id,owner_id,department_id,scope,classification,filename,mime,size_bytes,content_hash,storage_key,trust_state,status,current_version,extraction_status,retention_until,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (doc_id, ctx.principal.tenant_id, ctx.principal.id, department_id, scope, classification, clean_name, mime, len(content), digest, key, trust_state, status, 1, "PENDING", retention, to_iso(now), to_iso(now)))
            conn.execute("INSERT INTO document_versions (id,document_id,version,content_hash,size_bytes,mime,created_at) VALUES (?,?,?,?,?,?,?)", (new_id("dv"), doc_id, 1, digest, len(content), mime, to_iso(now)))
            self._event(conn, doc_id, ctx.principal.id, "created", {"filename": clean_name, "mime": mime, "scope": scope, "classification": classification, "source_ref": source_ref[:500]}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def get_document(self, ctx: AuthContext, doc_id: str) -> dict:
        ctx.require("documents.read")
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None:
            raise NotFound("Document not found")
        d = _doc(row)
        if not self._visible(ctx, d, self.clock()):
            raise NotFound("Document not found")
        return d

    def update_document(self, ctx: AuthContext, doc_id: str, *, content: bytes, mime: str | None = None, filename: str | None = None) -> dict:
        """Add a new immutable version; published/draft doc returns to DRAFT for re-extract/re-publish."""
        ctx.require("documents.write")
        current = self.get_document(ctx, doc_id)
        p = ctx.principal
        if current["owner_id"] != p.id and not p.has("brain.admin"):
            raise Forbidden("Only owner or brain.admin can add a document version")
        if current["status"] in {"REJECTED", "RETIRED", "QUARANTINED"}:
            raise Conflict("Cannot update REJECTED/RETIRED/QUARANTINED document")
        if not isinstance(content, (bytes, bytearray)) or len(content) == 0 or len(content) > self.max_bytes:
            raise ValidationFailure("document content must be non-empty and within size limit")
        new_mime = mime or current["mime"]
        if new_mime not in ALLOWED_MIME:
            raise ValidationFailure("unsupported MIME type")
        clean_name = Path(str(filename).replace("\\", "/")).name if filename is not None else current["filename"]
        if not clean_name or clean_name in {".", ".."} or len(clean_name) > 255 or "\x00" in clean_name:
            raise ValidationFailure("invalid filename")
        digest = hashlib.sha256(bytes(content)).hexdigest()
        key = self._store_bytes(digest, bytes(content))
        now = self.clock()
        version = int(current["current_version"]) + 1
        with self.db.tx() as conn:
            conn.execute("UPDATE documents SET filename=?,mime=?,size_bytes=?,content_hash=?,storage_key=?,trust_state='trusted',status='DRAFT',current_version=?,extraction_status='PENDING',extracted_text=NULL,extraction_meta_json=NULL,updated_at=? WHERE id=?",
                         (clean_name, new_mime, len(content), digest, key, version, to_iso(now), doc_id))
            conn.execute("INSERT INTO document_versions (id,document_id,version,content_hash,size_bytes,mime,created_at) VALUES (?,?,?,?,?,?,?)", (new_id("dv"), doc_id, version, digest, len(content), new_mime, to_iso(now)))
            self._event(conn, doc_id, p.id, "new_version", {"version": version, "content_hash": digest, "mime": new_mime}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def list_versions(self, ctx: AuthContext, doc_id: str) -> list[dict]:
        self.get_document(ctx, doc_id)
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM document_versions WHERE document_id=? ORDER BY version DESC", (doc_id,)).fetchall()
        return [dict(r) for r in rows]

    def get_version_content(self, ctx: AuthContext, doc_id: str, version: int) -> tuple[dict, bytes]:
        """Read an immutable historical version blob after the same ACL visibility check as the document."""
        self.get_document(ctx, doc_id)
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM document_versions WHERE document_id=? AND version=?", (doc_id, int(version))).fetchone()
        if row is None:
            raise NotFound("Document version not found")
        entry = dict(row)
        try:
            content = self._path(f"{entry['content_hash'][:2]}/{entry['content_hash']}").read_bytes()
        except OSError:
            raise DocumentIntegrityError("Stored document version blob is missing")
        if hashlib.sha256(content).hexdigest() != entry["content_hash"]:
            raise DocumentIntegrityError("Stored document version hash mismatch")
        return entry, content

    def list_documents(self, ctx: AuthContext, *, limit: int = 100) -> list[dict]:
        ctx.require("documents.read")
        limit = max(1, min(int(limit), 500))
        now = self.clock()
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM documents WHERE tenant_id=? ORDER BY updated_at DESC LIMIT ?", (ctx.principal.tenant_id, limit)).fetchall()
        return [_doc(r) for r in rows if self._visible(ctx, _doc(r), now)]

    def page_documents(self, ctx: AuthContext, *, limit: int | None = None, cursor: str | None = None, max_scan: int = 1000) -> dict:
        """Visibility is evaluated per row, so scan bounded batches until the page is full."""
        ctx.require("documents.read")
        size = clamp_limit(limit)
        after = decode_cursor(cursor, 2, (str, str))
        now = self.clock()
        items: list[dict] = []
        scanned = 0
        last_key = after
        exhausted = False
        with self.db.read() as conn:
            while len(items) <= size and scanned < max_scan:
                sql, params = "SELECT * FROM documents WHERE tenant_id=?", [ctx.principal.tenant_id]
                if last_key:
                    sql += " AND (updated_at<? OR (updated_at=? AND id<?))"
                    params += [last_key[0], last_key[0], last_key[1]]
                rows = conn.execute(sql + " ORDER BY updated_at DESC, id DESC LIMIT ?", (*params, size * 2)).fetchall()
                if not rows:
                    exhausted = True
                    break
                for row in rows:
                    scanned += 1
                    d = _doc(row)
                    last_key = (d["updated_at"], d["id"])
                    if self._visible(ctx, d, now):
                        items.append(d)
                        if len(items) > size:
                            break
                if len(rows) < size * 2 and len(items) <= size:
                    exhausted = True
                    break
        if len(items) > size:
            items = items[:size]
            return {"items": items, "next_cursor": encode_cursor(items[-1]["updated_at"], items[-1]["id"])}
        return {"items": items, "next_cursor": None if exhausted or last_key is None else encode_cursor(*last_key)}

    def get_content(self, ctx: AuthContext, doc_id: str) -> bytes:
        d = self.get_document(ctx, doc_id)
        try:
            content = self._path(d["storage_key"]).read_bytes()
        except OSError:
            raise DocumentIntegrityError("Stored document blob is missing")
        if hashlib.sha256(content).hexdigest() != d["content_hash"]:
            raise DocumentIntegrityError("Stored document hash mismatch")
        return content

    def extract(self, ctx: AuthContext, doc_id: str, extractor: DocumentExtractor | None = None) -> dict:
        ctx.require("documents.write")
        d = self.get_document(ctx, doc_id)
        if d["status"] not in {"DRAFT", "QUARANTINED"}:
            raise Conflict("Only DRAFT/QUARANTINED documents can be extracted")
        content = self.get_content(ctx, doc_id)
        now = self.clock()
        try:
            result = (extractor or self.extractor).extract(content, d["mime"], d["filename"])
            if not isinstance(result, ExtractionResult) or not isinstance(result.text, str):
                raise ValueError("invalid extraction result")
            text = result.text[:MAX_EXTRACT_CHARS]
            meta = dict(result.meta)
            status = "READY"
        except ExtractionUnavailable as exc:
            text, meta, status = None, {"error": exc.code}, "UNAVAILABLE"
        except Exception:
            text, meta, status = None, {"error": "EXTRACTION_FAILED"}, "FAILED"
        with self.db.tx() as conn:
            conn.execute("UPDATE documents SET extraction_status=?, extracted_text=?, extraction_meta_json=?, updated_at=? WHERE id=?", (status, text, json.dumps(meta, ensure_ascii=False, sort_keys=True), to_iso(now), doc_id))
            self._event(conn, doc_id, ctx.principal.id, "extracted", {"status": status}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def review(self, ctx: AuthContext, doc_id: str, approve: bool, reason: str) -> dict:
        ctx.require("documents.review")
        if not reason or not reason.strip():
            raise ValidationFailure("review reason is required")
        now = self.clock()
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id:
                raise NotFound("Document not found")
            d = _doc(row)
            if d["status"] != "QUARANTINED":
                raise Conflict("Only QUARANTINED documents can be reviewed")
            status = "DRAFT" if approve else "REJECTED"
            trust = "trusted" if approve else d["trust_state"]
            conn.execute("UPDATE documents SET status=?, trust_state=?, updated_at=? WHERE id=?", (status, trust, to_iso(now), doc_id))
            self._event(conn, doc_id, ctx.principal.id, "reviewed", {"approve": approve, "reason": reason[:2000]}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def publish(self, ctx: AuthContext, doc_id: str) -> dict:
        ctx.require("documents.publish")
        d = self.get_document(ctx, doc_id)
        if d["status"] != "DRAFT" or d["trust_state"] != "trusted":
            raise Conflict("Only trusted DRAFT document can be published")
        if d["extraction_status"] != "READY":
            raise Conflict("Document extraction must be READY before publish")
        now = self.clock()
        with self.db.tx() as conn:
            conn.execute("UPDATE documents SET status='PUBLISHED', updated_at=? WHERE id=? AND status='DRAFT'", (to_iso(now), doc_id))
            self._event(conn, doc_id, ctx.principal.id, "published", {}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def retire(self, ctx: AuthContext, doc_id: str) -> dict:
        ctx.require("documents.write")
        now = self.clock()
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id:
                raise NotFound("Document not found")
            d = _doc(row)
            if d["owner_id"] != ctx.principal.id and not ctx.principal.has("brain.admin"):
                raise Forbidden("Only owner or brain.admin can retire document")
            conn.execute("UPDATE documents SET status='RETIRED', updated_at=? WHERE id=?", (to_iso(now), doc_id))
            self._event(conn, doc_id, ctx.principal.id, "retired", {}, now)
            return _doc(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())

    def search(self, ctx: AuthContext, query: str, limit: int = 8) -> list[dict]:
        ctx.require("documents.read")
        if not query or not query.strip():
            raise ValidationFailure("query is required")
        limit = max(1, min(int(limit), 50))
        tokens = tokens_for_search(query)
        now = self.clock()
        if self.db.backend == "postgresql":
            with self.db.read() as conn:
                rows = conn.execute(
                    "SELECT *, ts_rank(to_tsvector('simple', coalesce(filename,'') || ' ' || coalesce(extracted_text,'')), plainto_tsquery('simple', ?)) AS rank, "
                    "ts_headline('simple', coalesce(extracted_text, filename), plainto_tsquery('simple', ?), 'MaxFragments=1,MaxWords=24,MinWords=3') AS snippet "
                    "FROM documents WHERE tenant_id=? AND status='PUBLISHED' AND to_tsvector('simple', coalesce(filename,'') || ' ' || coalesce(extracted_text,'')) @@ plainto_tsquery('simple', ?) "
                    "ORDER BY rank DESC, id LIMIT 500",
                    (query, query, ctx.principal.tenant_id, query),
                ).fetchall()
            hits = []
            for row in rows:
                d = _doc(row)
                if not self._visible(ctx, d, now):
                    continue
                hits.append({"id": d["id"], "filename": d["filename"], "mime": d["mime"], "classification": d["classification"], "scope": d["scope"], "score": round(float(d.get("rank") or 0), 6), "snippet": str(d.get("snippet") or "").replace("<b>", "").replace("</b>", "")})
            return hits[:limit]
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM documents WHERE tenant_id=? AND status='PUBLISHED'", (ctx.principal.tenant_id,)).fetchall()
        hits = []
        for row in rows:
            d = _doc(row)
            if not self._visible(ctx, d, now):
                continue
            text = (d["filename"] + " " + (d.get("extracted_text") or ""))
            hay = tokens_for_search(text)
            overlap = len(tokens & hay)
            if overlap == 0:
                continue
            score = round(overlap / max(1, len(tokens)), 6)
            idx = text.casefold().find(next(iter(tokens & hay), query).casefold())
            snippet = text[max(0, idx - 80): idx + 240].strip()
            hits.append({"id": d["id"], "filename": d["filename"], "mime": d["mime"], "classification": d["classification"], "scope": d["scope"], "score": score, "snippet": snippet})
        hits.sort(key=lambda h: (-h["score"], h["id"]))
        return hits[:limit]
