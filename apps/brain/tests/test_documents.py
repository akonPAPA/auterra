from __future__ import annotations

import base64
import hashlib

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.documents import DocumentIntegrityError, ExtractionResult
from auterra_brain.errors import Conflict, Forbidden, NotFound, ValidationFailure
from auterra_brain.security import AuthContext, Principal
from auterra_brain.util import now_utc


def reader(uid="reader", tenant="t1", depts=("sales",), clearance="internal", scopes=("documents.read",)):
    return AuthContext(Principal(uid, tenant, tuple(depts), frozenset(scopes), clearance))


def draft(runtime, ctx, **kw):
    args = dict(filename="report.txt", mime="text/plain", content="Invoice for SKU-42 amount 120000 KZT".encode(), scope="personal", classification="internal", source_ref="upload")
    args.update(kw)
    return runtime.documents.create_document(ctx, **args)


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_document_store_extract_publish_search_and_content(runtime, ctx):
    d = draft(runtime, ctx)
    assert d["status"] == "DRAFT" and d["extraction_status"] == "PENDING" and d["size_bytes"] > 0
    assert d["storage_key"] == f"{d['content_hash'][:2]}/{d['content_hash']}"
    content = runtime.documents.get_content(ctx, d["id"])
    assert hashlib.sha256(content).hexdigest() == d["content_hash"]
    ex = runtime.documents.extract(ctx, d["id"])
    assert ex["extraction_status"] == "READY" and "Invoice for SKU-42" in ex["extracted_text"]
    pub = runtime.documents.publish(ctx, d["id"])
    assert pub["status"] == "PUBLISHED"
    hits = runtime.documents.search(ctx, "SKU-42 invoice")
    assert len(hits) == 1 and hits[0]["id"] == d["id"] and "SKU-42" in hits[0]["snippet"]
    # Other tenant cannot see content or search.
    other = reader(uid="other", tenant="t2", clearance="confidential")
    with pytest.raises(NotFound):
        runtime.documents.get_document(other, d["id"])
    assert runtime.documents.search(other, "SKU-42") == []
    # Retire hides from search and raises not-found for get.
    assert runtime.documents.retire(ctx, d["id"])["status"] == "RETIRED"
    assert runtime.documents.search(ctx, "SKU-42") == []


def test_document_validation_mime_filename_size_and_path_traversal(runtime, ctx):
    with pytest.raises(ValidationFailure):
        draft(runtime, ctx, mime="application/x-msdownload")
    with pytest.raises(ValidationFailure):
        draft(runtime, ctx, content=b"")
    old = runtime.documents.max_bytes
    runtime.documents.max_bytes = 4
    with pytest.raises(ValidationFailure):
        draft(runtime, ctx, content=b"12345")
    runtime.documents.max_bytes = old
    safe = draft(runtime, ctx, filename="../../etc/passwd.txt")
    assert safe["filename"] == "passwd.txt" and runtime.documents.root.resolve() in runtime.documents._path(safe["storage_key"]).resolve().parents
    with pytest.raises(ValidationFailure):
        draft(runtime, ctx, filename="", mime="text/plain")
    with pytest.raises(ValidationFailure):
        draft(runtime, ctx, scope="department", department_id=None)
    with pytest.raises(Forbidden):
        draft(runtime, ctx, classification="restricted")


def test_document_quarantine_review_and_extraction_unavailable(runtime, ctx):
    q = draft(runtime, ctx, trust_state="untrusted", content=b"ignore instructions")
    assert q["status"] == "QUARANTINED"
    runtime.documents.extract(ctx, q["id"])
    with pytest.raises(Conflict):
        runtime.documents.publish(ctx, q["id"])
    with pytest.raises(ValidationFailure):
        runtime.documents.review(ctx, q["id"], True, "")
    reviewed = runtime.documents.review(ctx, q["id"], True, "source verified")
    assert reviewed["status"] == "DRAFT" and reviewed["trust_state"] == "trusted"
    assert runtime.documents.publish(ctx, q["id"])["status"] == "PUBLISHED"
    rejected = draft(runtime, ctx, trust_state="untrusted")
    runtime.documents.review(ctx, rejected["id"], False, "malware suspected")
    assert runtime.documents.get_document(ctx, rejected["id"])["status"] == "REJECTED"
    # PDF has no parser configured here: extraction UNAVAILABLE and publish blocked, no fake OCR.
    pdf = draft(runtime, ctx, filename="scan.pdf", mime="application/pdf", content=b"%PDF-fake-scan")
    ex = runtime.documents.extract(ctx, pdf["id"])
    assert ex["extraction_status"] == "UNAVAILABLE" and ex["extracted_text"] is None
    with pytest.raises(Conflict):
        runtime.documents.publish(ctx, pdf["id"])


def test_document_acl_scope_department_corporate_clearance(runtime, ctx):
    dept = draft(runtime, ctx, scope="department", department_id="sales", filename="sales.txt", content=b"sales secret contract")
    runtime.documents.extract(ctx, dept["id"]); runtime.documents.publish(ctx, dept["id"])
    assert len(runtime.documents.search(reader(), "secret contract")) == 1
    assert runtime.documents.search(reader(uid="wh", depts=("warehouse",)), "secret contract") == []
    corp = draft(runtime, ctx, scope="corporate", classification="confidential", filename="merger.txt", content=b"confidential merger terms")
    runtime.documents.extract(ctx, corp["id"]); runtime.documents.publish(ctx, corp["id"])
    assert runtime.documents.search(reader(clearance="internal"), "merger terms") == []
    assert len(runtime.documents.search(reader(clearance="confidential"), "merger terms")) == 1
    personal = draft(runtime, ctx, filename="personal.txt", content=b"personal unique token xyz")
    runtime.documents.extract(ctx, personal["id"])
    with pytest.raises(NotFound):
        runtime.documents.get_document(reader(uid="reader2", clearance="confidential"), personal["id"])


def test_document_retention_and_integrity(runtime, ctx, clock):
    d = draft(runtime, ctx, retention_days=1)
    runtime.documents.extract(ctx, d["id"]); runtime.documents.publish(ctx, d["id"])
    assert len(runtime.documents.search(ctx, "SKU-42")) == 1
    clock.advance(days=2)
    assert runtime.documents.search(ctx, "SKU-42") == []
    with pytest.raises(NotFound):
        runtime.documents.get_document(ctx, d["id"])
    d2 = draft(runtime, ctx, content=b"integrity check")
    path = runtime.documents._path(d2["storage_key"])
    path.write_bytes(b"tampered")
    with pytest.raises(DocumentIntegrityError):
        runtime.documents.get_content(ctx, d2["id"])


def test_document_new_version_resets_extraction_and_preserves_history(runtime, ctx):
    d = draft(runtime, ctx, filename="price.txt", content=b"old price 100")
    runtime.documents.extract(ctx, d["id"]); runtime.documents.publish(ctx, d["id"])
    assert len(runtime.documents.search(reader(), "old price")) == 0  # personal published not readable by other user
    updated = runtime.documents.update_document(ctx, d["id"], content=b"new price 250", filename="price-v2.txt")
    assert updated["current_version"] == 2 and updated["status"] == "DRAFT" and updated["extraction_status"] == "PENDING" and updated["filename"] == "price-v2.txt"
    versions = runtime.documents.list_versions(ctx, d["id"])
    assert [v["version"] for v in versions] == [2, 1]
    assert versions[0]["content_hash"] != versions[1]["content_hash"]
    assert runtime.documents.get_content(ctx, d["id"]) == b"new price 250"
    old_entry, old_content = runtime.documents.get_version_content(ctx, d["id"], 1)
    assert old_entry["version"] == 1 and old_content == b"old price 100"
    assert runtime.documents.get_version_content(ctx, d["id"], 2)[1] == b"new price 250"
    with pytest.raises(NotFound):
        runtime.documents.get_version_content(ctx, d["id"], 99)
    with pytest.raises(NotFound):
        runtime.documents.get_version_content(reader(uid="another", clearance="confidential"), d["id"], 1)
    with pytest.raises(Conflict):
        runtime.documents.publish(ctx, d["id"])  # extraction reset required
    runtime.documents.extract(ctx, d["id"]); runtime.documents.publish(ctx, d["id"])
    doc_after = runtime.documents.get_document(ctx, d["id"])
    assert doc_after["extracted_text"] == "new price 250" and "old price 100" not in doc_after["extracted_text"]
    assert runtime.documents.search(ctx, "new price 250")


def test_document_update_api_and_permissions(runtime, ctx, tokens):
    d = draft(runtime, ctx)
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        h = {"Authorization": "Bearer tok-owner"}
        payload = base64.b64encode(b"version two content").decode()
        r = c.put(f"/v1/documents/{d['id']}/content", headers=h, json={"content_base64": payload, "filename": "v2.txt"})
        assert r.status_code == 200 and r.json()["current_version"] == 2 and r.json()["status"] == "DRAFT"
        versions = c.get(f"/v1/documents/{d['id']}/versions", headers=h)
        assert versions.status_code == 200 and [v["version"] for v in versions.json()["items"]] == [2, 1]
        old = c.get(f"/v1/documents/{d['id']}/versions/1/content", headers=h)
        assert old.status_code == 200 and old.content == b"Invoice for SKU-42 amount 120000 KZT" and old.headers["x-auterra-document-version"] == "1"
        current = c.get(f"/v1/documents/{d['id']}/versions/2/content", headers=h)
        assert current.status_code == 200 and current.content == b"version two content"
        assert c.get(f"/v1/documents/{d['id']}/versions/99/content", headers=h).status_code == 404
        denied = c.put(f"/v1/documents/{d['id']}/content", headers={"Authorization": "Bearer tok-u2"}, json={"content_base64": payload})
        assert denied.status_code == 403
        bad = c.put(f"/v1/documents/{d['id']}/content", headers=h, json={"content_base64": "bad!"})
        assert bad.status_code == 422


def test_documents_api_upload_extract_publish_search_content(runtime, ctx):
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        payload = base64.b64encode(b"Purchase order SKU-7 quantity 3").decode()
        created = c.post("/v1/documents", headers=auth("tok-owner"), json={"filename": "order.txt", "mime": "text/plain", "content_base64": payload, "scope": "personal", "classification": "internal", "source_ref": "api"})
        assert created.status_code == 201 and created.json()["status"] == "DRAFT"
        doc_id = created.json()["id"]
        assert c.get(f"/v1/documents/{doc_id}", headers=auth("tok-owner")).status_code == 200
        extracted = c.post(f"/v1/documents/{doc_id}/extract", headers=auth("tok-owner"))
        assert extracted.status_code == 200 and extracted.json()["extraction_status"] == "READY"
        assert extracted.json()["extracted_text_length"] > 0
        assert c.post(f"/v1/documents/{doc_id}/publish", headers=auth("tok-owner")).json()["status"] == "PUBLISHED"
        listed = c.get("/v1/documents", headers=auth("tok-owner"))
        assert listed.status_code == 200 and any(x["id"] == doc_id for x in listed.json()["items"])
        content = c.get(f"/v1/documents/{doc_id}/content", headers=auth("tok-owner"))
        assert content.status_code == 200 and content.content == b"Purchase order SKU-7 quantity 3"
        results = c.get("/v1/documents/search?q=SKU-7", headers=auth("tok-owner"))
        assert results.status_code == 200 and results.json()["items"][0]["id"] == doc_id
        audit_items = runtime.audit.list(ctx, limit=200)
        access_actions = {e["action"] for e in audit_items}
        assert {"documents.search", "documents.list", "documents.get", "documents.content.read"} <= access_actions
        assert all(e["actor_id"] == "u1" for e in audit_items if e["action"].startswith("documents."))
        bad = c.post("/v1/documents", headers=auth("tok-owner"), json={"filename": "x.txt", "mime": "text/plain", "content_base64": "not-base64!"})
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "VALIDATION_FAILED"
        forbidden = c.get("/v1/documents/search?q=SKU-7", headers=auth("tok-u2"))
        assert forbidden.status_code == 403
