from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from auterra_brain.api import create_app
from auterra_brain.errors import ValidationFailure
from auterra_brain.pagination import decode_cursor, encode_cursor


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _walk(c, path: str, token: str, limit: int) -> list[list[dict]]:
    pages, cursor = [], None
    while True:
        sep = "&" if "?" in path else "?"
        url = f"{path}{sep}limit={limit}" + (f"&cursor={cursor}" if cursor else "")
        r = c.get(url, headers=auth(token))
        assert r.status_code == 200, r.text
        body = r.json()
        pages.append(body["items"])
        cursor = body["next_cursor"]
        if not cursor:
            return pages


def test_tasks_keyset_pages_have_no_gaps_dupes_and_respect_acl_and_tenant(runtime, clock, tokens):
    owner, worker, other = tokens["tok-owner"], tokens["tok-worker"], tokens["tok-t2"]
    created = []
    for i in range(23):
        clock.advance(seconds=1 if i % 3 else 0)  # equal timestamps exercise the id tiebreaker
        created.append(runtime.tasks.create_task(owner, title=f"T{i}", assignee_id="u5" if i % 2 else None)["id"])
    runtime.tasks.create_task(other, title="foreign")
    with TestClient(create_app(runtime)) as c:
        pages = _walk(c, "/v1/tasks", "tok-owner", 5)
        ids = [t["id"] for p in pages for t in p]
        assert len(pages) == 5 and [len(p) for p in pages] == [5, 5, 5, 5, 3]
        assert sorted(ids) == sorted(created) and len(set(ids)) == 23
        # Worker without read_all sees only assigned tasks; page sizes stay full despite ACL.
        worker_pages = _walk(c, "/v1/tasks", "tok-worker", 4)
        worker_ids = [t["id"] for p in worker_pages for t in p]
        assert len(worker_ids) == 11 and all(len(p) == 4 for p in worker_pages[:-1])
        assert all(t["assignee_id"] == "u5" for p in worker_pages for t in p)
        # Other tenant never sees t1 rows, even when replaying a t1 cursor.
        first = c.get("/v1/tasks?limit=5", headers=auth("tok-owner")).json()
        foreign = c.get(f"/v1/tasks?limit=5&cursor={first['next_cursor']}", headers=auth("tok-t2")).json()
        assert all(t["tenant_id"] == "t2" for t in foreign["items"])
        assert c.get("/v1/tasks?limit=0", headers=auth("tok-owner")).status_code == 422
        assert len(c.get("/v1/tasks?limit=5000", headers=auth("tok-owner")).json()["items"]) == 23
        assert c.get("/v1/tasks?cursor=not-base64!!", headers=auth("tok-owner")).status_code == 422
    assert worker is not None


def test_messages_page_upward_chronologically(runtime, clock, tokens):
    ctx = tokens["tok-owner"]
    conv = runtime.chat.create_conversation(ctx, "executive", "Scroll")
    with runtime.db.tx() as conn:
        for i in range(12):
            runtime.chat._append(conn, conv, "USER", "u1", f"m{i}", now=clock())
    newest = runtime.chat.page_messages(ctx, conv["id"], limit=5)
    assert [m["content"] for m in newest["items"]] == ["m7", "m8", "m9", "m10", "m11"]
    older = runtime.chat.page_messages(ctx, conv["id"], limit=5, cursor=newest["next_cursor"])
    assert [m["content"] for m in older["items"]] == ["m2", "m3", "m4", "m5", "m6"]
    oldest = runtime.chat.page_messages(ctx, conv["id"], limit=5, cursor=older["next_cursor"])
    assert [m["content"] for m in oldest["items"]] == ["m0", "m1"] and oldest["next_cursor"] is None


def test_conversations_runs_audit_and_documents_are_bounded(runtime, clock, tokens):
    ctx = tokens["tok-owner"]
    for i in range(7):
        clock.advance(seconds=1)
        runtime.chat.create_conversation(ctx, "executive", f"C{i}")
        runtime.runs.create(ctx, "executive", {"query": f"q{i}"})
        runtime.documents.create_document(ctx, filename=f"d{i}.txt", mime="text/plain", content=f"body {i}".encode(), scope="personal", classification="internal")
    with TestClient(create_app(runtime)) as c:
        assert sum(len(p) for p in _walk(c, "/v1/conversations", "tok-owner", 3)) == 7
        assert sum(len(p) for p in _walk(c, "/v1/runs", "tok-owner", 3)) == 7
        docs = [d["id"] for p in _walk(c, "/v1/documents", "tok-owner", 3) for d in p]
        assert len(docs) == 7 and len(set(docs)) == 7
        audit_pages = _walk(c, "/v1/audit/events", "tok-owner", 2)
        audit_ids = [a["id"] for p in audit_pages for a in p]
        assert audit_ids == sorted(audit_ids, reverse=True) and len(set(audit_ids)) == len(audit_ids)
        # Another principal in the same tenant sees no foreign personal documents.
        assert c.get("/v1/documents", headers=auth("tok-worker")).status_code == 403


def test_cursor_codec_rejects_tampering():
    token = encode_cursor("2026-12-22T09:00:00Z", "task_1")
    assert decode_cursor(token, 2, (str, str)) == ("2026-12-22T09:00:00Z", "task_1")
    for bad in ["@@@", base64.urlsafe_b64encode(b'{"a":1}').decode(), encode_cursor(1, 2), encode_cursor(True), "x" * 600]:
        with pytest.raises(ValidationFailure):
            decode_cursor(bad, 2, (str, str))
    assert decode_cursor(None, 1, (int,)) is None
