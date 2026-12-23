from __future__ import annotations

import sqlite3

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.db import Database
from auterra_brain.errors import ValidationFailure
from auterra_brain.tasks import TRANSITIONS

from test_n8n_gateway import gateway, signed


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_source_kind_is_server_derived(runtime, ctx, tokens, clock):
    t = runtime.tasks
    assert t.create_task(ctx, title="Ручная")["source_kind"] == "MANUAL"
    run = runtime.runs.create(ctx, "executive", {"query": "план"})
    assert t.create_task(ctx, title="От агента", source_run_id=run.id)["source_kind"] == "AGENT"
    with pytest.raises(ValidationFailure):
        t.create_task(ctx, title="Фейковый запуск", source_run_id="run_fake")
    foreign = runtime.runs.create(tokens["tok-t2"], "executive", {"query": "x"})
    with pytest.raises(ValidationFailure):
        t.create_task(ctx, title="Чужой запуск", source_run_id=foreign.id)
    raw, ts, sig = signed(clock, "n8n-k1", "task.create", {"title": "Из сценария"})
    assert gateway(runtime, clock).receive(raw, ts, sig)["result"]["task"]["source_kind"] == "AUTOMATION"
    raw, ts, sig = signed(clock, "n8n-k2", "task.create", {"title": "Подмена", "source_kind": "MANUAL"})
    with pytest.raises(ValidationFailure):
        gateway(runtime, clock).receive(raw, ts, sig)
    with TestClient(create_app(runtime)) as c:
        spoof = c.post("/v1/tasks", headers=auth("tok-owner"), json={"title": "Клиент подменяет", "source_kind": "AUTOMATION"})
        assert spoof.status_code == 201 and spoof.json()["source_kind"] == "MANUAL"


def test_filters_summary_acl_and_transitions(runtime, ctx, tokens, clock):
    t = runtime.tasks
    worker = tokens["tok-worker"]
    a = t.create_task(ctx, title="Счёт для Альфа", assignee_id="u5", priority="HIGH", due_at="2026-12-21T00:00:00Z")
    clock.advance(seconds=1)
    t.create_task(ctx, title="Отчёт за квартал", priority="LOW")
    clock.advance(seconds=1)
    t.create_task(worker, title="Позвонить Альфа", department_id="sales")
    assert [x["title"] for x in t.page_tasks(ctx, q="альфа")["items"]] == ["Позвонить Альфа", "Счёт для Альфа"]
    assert [x["id"] for x in t.page_tasks(ctx, view="overdue")["items"]] == [a["id"]]
    assert [x["title"] for x in t.page_tasks(worker, view="mine")["items"]] == ["Счёт для Альфа"]
    assert [x["title"] for x in t.page_tasks(worker, view="created")["items"]] == ["Позвонить Альфа"]
    assert [x["title"] for x in t.page_tasks(ctx, priority="LOW")["items"]] == ["Отчёт за квартал"]
    assert t.page_tasks(ctx, q="100%_")["items"] == []
    for bad in ({"view": "all"}, {"priority": "URGENT"}, {"source_kind": "BOT"}):
        with pytest.raises(ValidationFailure):
            t.page_tasks(ctx, **bad)

    assert t.summary(ctx)["by_status"]["TODO"] == 3 and t.summary(ctx)["transitions"]["DONE"] == []
    assert t.summary(worker)["total"] == 2  # assigned + created; the LOW report is invisible
    assert t.summary(tokens["tok-t2"])["total"] == 0

    assert t.get_task(ctx, a["id"])["allowed_transitions"] == sorted(TRANSITIONS["TODO"])
    assert t.get_task(worker, a["id"])["allowed_transitions"] == sorted(TRANSITIONS["TODO"])  # assignee may move it
    mine = t.create_task(worker, title="Только чтение для отдела", department_id="sales")
    t.update_status(worker, mine["id"], "IN_PROGRESS", 1)
    with TestClient(create_app(runtime)) as c:
        assert c.get("/v1/tasks/summary?view=mine", headers=auth("tok-worker")).json()["by_status"]["TODO"] == 1
        assert c.get("/v1/tasks?source_kind=MANUAL&limit=2", headers=auth("tok-owner")).json()["next_cursor"]
        assert c.get("/v1/tasks?view=nope", headers=auth("tok-owner")).status_code == 422
        events = c.get(f"/v1/tasks/{mine['id']}/events", headers=auth("tok-worker")).json()["items"]
        assert [e["kind"] for e in events] == ["created", "status_changed"] and events[0]["detail"]["source_kind"] == "MANUAL"


def test_existing_tasks_get_manual_source_kind(tmp_path):
    path = tmp_path / "old.sqlite3"
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE tasks (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', assignee_id TEXT, department_id TEXT, status TEXT NOT NULL, priority TEXT NOT NULL, due_at TEXT, created_by TEXT NOT NULL, source_run_id TEXT, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
        conn.execute("INSERT INTO tasks VALUES ('t1','t1','Old','',NULL,NULL,'TODO','LOW',NULL,'u1',NULL,1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")
    db = Database(path)
    db.migrate()
    with db.read() as conn:
        assert conn.execute("SELECT source_kind FROM tasks WHERE id='t1'").fetchone()[0] == "MANUAL"
