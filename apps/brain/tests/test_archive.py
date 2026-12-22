from __future__ import annotations

import httpx
import pytest

from auterra_brain.api import build_runtime, create_app
from auterra_brain.archive import ArchiveUnavailable, PaperlessArchiveClient
from auterra_brain.errors import Conflict, NotFound
from fastapi.testclient import TestClient


def publish_doc(runtime, ctx):
    d = runtime.documents.create_document(ctx, filename="contract.txt", mime="text/plain", content=b"Signed contract archive body", source_ref="upload")
    runtime.documents.extract(ctx, d["id"])
    return runtime.documents.publish(ctx, d["id"])


def test_paperless_archive_multipart_contract_and_idempotent_export(runtime, ctx, tokens):
    calls = {"n": 0, "seen": {}}

    def handler(request):
        calls["n"] += 1
        calls["seen"]["url"] = str(request.url)
        calls["seen"]["auth"] = request.headers.get("authorization")
        calls["seen"]["ctype"] = request.headers.get("content-type", "")
        calls["seen"]["body"] = request.read().decode("utf-8", errors="replace")
        return httpx.Response(200, json={"task_id": "paperless-task-1"})

    client = PaperlessArchiveClient("http://paperless.local", "token-test", transport=httpx.MockTransport(handler))
    rt = build_runtime(runtime.db.path, tokens=tokens, document_archive=client, document_storage_dir=runtime.documents.root)
    doc = publish_doc(rt, ctx)
    first = rt.archive.export(ctx, doc["id"])
    assert first["status"] == "SUBMITTED" and first["external_ref"] == "paperless-task-1" and first["duplicate"] is False
    assert calls["n"] == 1 and calls["seen"]["url"].endswith("/api/documents/post_document/") and calls["seen"]["auth"] == "Token token-test"
    assert calls["seen"]["ctype"].startswith("multipart/form-data") and "contract.txt" in calls["seen"]["body"] and "Signed contract archive body" in calls["seen"]["body"]
    again = rt.archive.export(ctx, doc["id"])
    assert again["duplicate"] is True and again["id"] == first["id"] and calls["n"] == 1
    listed = rt.archive.list(ctx, doc["id"])
    assert len(listed) == 1 and listed[0]["archive_name"] == "paperless"
    with pytest.raises(NotFound):
        rt.archive.list(tokens["tok-t2"], doc["id"])


def test_archive_requires_published_and_configured_and_handles_errors(runtime, ctx):
    draft = runtime.documents.create_document(ctx, filename="draft.txt", mime="text/plain", content=b"draft", source_ref="upload")
    with pytest.raises(ArchiveUnavailable):
        runtime.archive.export(ctx, draft["id"])  # no archive configured
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    client = PaperlessArchiveClient("http://paperless.local", "t", transport=transport)
    rt = build_runtime(runtime.db.path, tokens={"tok-owner": ctx}, document_archive=client, document_storage_dir=runtime.documents.root)
    with pytest.raises(Conflict):
        rt.archive.export(ctx, draft["id"])
    pub = publish_doc(rt, ctx)
    with pytest.raises(ArchiveUnavailable):
        rt.archive.export(ctx, pub["id"])
    assert rt.archive.list(ctx, pub["id"]) == []


def test_archive_api(runtime, ctx, tokens):
    def handler(request):
        return httpx.Response(200, json={"result": "task-api-1"})
    client = PaperlessArchiveClient("http://paperless.local", "t", transport=httpx.MockTransport(handler))
    rt = build_runtime(runtime.db.path, tokens=tokens, document_archive=client, document_storage_dir=runtime.documents.root)
    doc = publish_doc(rt, ctx)
    with TestClient(create_app(rt), raise_server_exceptions=False) as c:
        headers = {"Authorization": "Bearer tok-owner"}
        r = c.post(f"/v1/documents/{doc['id']}/archive", headers=headers)
        assert r.status_code == 200 and r.json()["external_ref"] == "task-api-1"
        assert c.post(f"/v1/documents/{doc['id']}/archive", headers=headers).json()["duplicate"] is True
        status = c.get(f"/v1/documents/{doc['id']}/archive", headers=headers)
        assert status.status_code == 200 and len(status.json()["items"]) == 1
        denied = c.post(f"/v1/documents/{doc['id']}/archive", headers={"Authorization": "Bearer tok-worker"})
        assert denied.status_code == 403
