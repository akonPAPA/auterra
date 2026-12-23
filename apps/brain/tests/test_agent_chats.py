from __future__ import annotations

import sqlite3

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import build_runtime, create_app
from auterra_brain.db import Database
from auterra_brain.errors import Conflict, Forbidden, NotFound
from auterra_brain.inference import InferenceRequest, InferenceResponse
from auterra_brain.security import AuthContext, Principal

CHAT = frozenset({"brain.run", "brain.execute", "memory.read", "brain.chat.read", "brain.chat.write"})


class Echo:
    def complete(self, request: InferenceRequest) -> InferenceResponse:
        return InferenceResponse(text="Принято, " + request.prompt[:40], model="test/echo", citations=())


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_pause_resume_archive_and_roster_status(runtime, ctx, clock):
    conv = runtime.chat.create_conversation(ctx, "sales_b2b", "Сделка ТОО Альфа")
    runtime.chat.send_message(ctx, conv["id"], "Подготовь КП", Echo())
    clock.advance(minutes=1)
    roster = {r["agent_id"]: r for r in runtime.chat.roster(ctx)}
    me = roster["sales_b2b"]
    assert me["persona"] == "Данияр Ахметов" and me["position"] == "Менеджер B2B-продаж"
    assert me["status"] == "IDLE" and me["unread"] == 1 and me["last_message"]["sender_type"] == "AGENT"
    assert me["last_message"]["preview"].startswith("Принято") and me["conversation"]["id"] == conv["id"]
    assert list(roster)[0] == "sales_b2b" and roster["finance"]["conversation"] is None and roster["finance"]["status"] == "IDLE"

    paused = runtime.chat.set_paused(ctx, conv["id"], True)
    assert paused["state"] == "PAUSED" and paused["version"] == conv["version"] + 3
    with pytest.raises(Conflict):
        runtime.chat.send_message(ctx, conv["id"], "ещё", Echo())
    with pytest.raises(Conflict):
        runtime.chat.set_paused(ctx, conv["id"], True)
    assert {r["agent_id"]: r for r in runtime.chat.roster(ctx)}["sales_b2b"]["status"] == "PAUSED"
    assert runtime.chat.list_messages(ctx, conv["id"])[-1]["sender_type"] == "AGENT"  # denied send left no message

    assert runtime.chat.set_paused(ctx, conv["id"], False)["state"] == "OPEN"
    runtime.chat.send_message(ctx, conv["id"], "Продолжаем", Echo())
    read = runtime.chat.mark_read(ctx, conv["id"], 999)
    assert read["last_read_seq"] == 4
    assert runtime.chat.mark_read(ctx, conv["id"], 1)["last_read_seq"] == 4  # monotonic
    assert {r["agent_id"]: r for r in runtime.chat.roster(ctx)}["sales_b2b"]["unread"] == 0

    runtime.chat.archive(ctx, conv["id"])
    assert {r["agent_id"]: r for r in runtime.chat.roster(ctx)}["sales_b2b"]["status"] == "STOPPED"
    with pytest.raises(Conflict):
        runtime.chat.set_paused(ctx, conv["id"], False)
    with pytest.raises(Conflict):
        runtime.chat.set_paused(ctx, conv["id"], True)


def test_active_runs_isolation_and_admin_read_is_side_effect_free(tmp_path, clock):
    owner = Principal("u1", "t1", ("sales",), CHAT | {"brain.admin"}, "internal")
    peer = Principal("u7", "t1", ("sales",), CHAT, "internal")
    tokens = {"owner": AuthContext(owner), "peer": AuthContext(peer), "t2": AuthContext(Principal("u9", "t2", (), CHAT, "internal")),
              "reader": AuthContext(Principal("u8", "t1", (), frozenset({"memory.read"}), "internal"))}
    runtime = build_runtime(tmp_path / "b.sqlite3", tokens=tokens, clock=clock)
    conv = runtime.chat.create_conversation(tokens["peer"], "support", "Возврат")
    runtime.chat.send_message(tokens["peer"], conv["id"], "Клиент просит возврат", Echo())
    runtime.runs.create(tokens["peer"], "support", {"query": "длинная проверка"})
    peer_roster = {r["agent_id"]: r for r in runtime.chat.roster(tokens["peer"])}
    assert peer_roster["support"]["status"] == "ACTIVE" and peer_roster["support"]["active_runs"] == 1
    assert {r["agent_id"]: r for r in runtime.chat.roster(tokens["owner"])}["support"]["conversation"] is None  # roster is personal

    assert runtime.chat.mark_read(tokens["owner"], conv["id"], 99)["last_read_seq"] == 0  # admin view keeps owner's unread
    for who, exc in (("t2", NotFound), ("reader", Forbidden)):
        with pytest.raises(exc):
            runtime.chat.set_paused(tokens[who], conv["id"], True)
    with pytest.raises(Forbidden):
        runtime.chat.roster(tokens["reader"])
    assert runtime.chat.get_conversation(tokens["peer"], conv["id"])["state"] == "OPEN"


def test_existing_database_gains_columns_without_losing_rows(tmp_path):
    path = tmp_path / "old.sqlite3"
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE conversations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, agent_id TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('OPEN','ARCHIVED')), version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
        conn.execute("INSERT INTO conversations VALUES ('c1','t1','u1','hr','Old','OPEN',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")
    db = Database(path)
    db.migrate()
    db.migrate()  # idempotent
    with db.read() as conn:
        row = dict(conn.execute("SELECT * FROM conversations WHERE id='c1'").fetchone())
    assert row["paused_at"] is None and row["last_read_seq"] == 0 and row["title"] == "Old"


def test_http_roster_pause_resume_read_and_agent_filter(runtime):
    with TestClient(create_app(runtime)) as c:
        cid = c.post("/v1/conversations", headers=auth("tok-owner"), json={"agent_id": "hr", "title": "Отпуск"}).json()["id"]
        c.post("/v1/conversations", headers=auth("tok-owner"), json={"agent_id": "finance", "title": "Бюджет"})
        assert [x["id"] for x in c.get("/v1/conversations?agent_id=hr", headers=auth("tok-owner")).json()["items"]] == [cid]
        assert c.post(f"/v1/conversations/{cid}/pause", headers=auth("tok-owner")).json()["state"] == "PAUSED"
        assert c.post(f"/v1/conversations/{cid}/messages", headers=auth("tok-owner"), json={"content": "x"}).status_code == 409
        assert c.post(f"/v1/conversations/{cid}/resume", headers=auth("tok-owner")).json()["state"] == "OPEN"
        assert c.post(f"/v1/conversations/{cid}/read", headers=auth("tok-owner"), json={"seq": -1}).status_code == 422
        assert c.post(f"/v1/conversations/{cid}/pause", headers=auth("tok-t2")).status_code == 404
        roster = c.get("/v1/agents/roster", headers=auth("tok-owner")).json()["items"]
        assert {r["agent_id"] for r in roster} >= {"hr", "finance"} and all(r["persona"] for r in roster)
        assert c.get("/v1/agents", headers=auth("tok-owner")).json()["items"][0]["persona"]
