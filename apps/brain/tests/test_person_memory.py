from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
import pytest
import yaml

from auterra_brain.api import build_runtime, create_app
from auterra_brain.errors import Conflict, Forbidden, NotFound, ValidationFailure
from auterra_brain.inference import InferenceResponse
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal


def _ctx(uid: str, roles: list[str], departments: tuple[str, ...] = (), *, tenant: str = "t1", name: str = "") -> AuthContext:
    return AuthContext(Principal(uid, tenant, departments, scopes_for_roles(roles), "confidential", roles=tuple(roles), display_name=name))


@pytest.fixture
def people_runtime(tmp_path, clock):
    tokens = {
        "emp": _ctx("u-emp", ["SALES"], ("sales",), name="Иван Петров"),
        "emp2": _ctx("u-emp2", ["SALES"], ("sales",), name="Мария Соколова"),
        "warehouse": _ctx("u-wh", ["WAREHOUSE"], ("warehouse",), name="Арман"),
        "head": _ctx("u-head", ["DEPARTMENT_HEAD"], ("sales",), name="Пётр Руководитель"),
        "warehouse_head": _ctx("u-wh-head", ["DEPARTMENT_HEAD"], ("warehouse",), name="Ольга Руководитель"),
        "ceo": _ctx("u-ceo", ["CEO"], (), name="Данияр CEO"),
        "other_head": _ctx("u-other", ["DEPARTMENT_HEAD"], ("sales",), tenant="t2", name="Чужой руководитель"),
    }
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock)
    return runtime, tokens


def _run(runtime, ctx, agent="sales_b2b"):
    run = runtime.runs.create(ctx, agent, {"query": "remember"})
    return runtime.runs.start(ctx, run.id)


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def test_obsidian_note_is_plain_markdown_editable_by_human_and_agent(people_runtime):
    runtime, tokens = people_runtime
    emp = tokens["emp"]
    with TestClient(create_app(runtime)) as client:
        listed = client.get("/v1/memory/people", headers=_headers("emp")).json()
        assert listed["items"] == [] and listed["can_manage"] is False
        assert listed["vault"] == "obsidian-vault"

        created = client.post(
            "/v1/memory/people/u-emp", headers=_headers("emp"),
            json={"content": "# Обо мне\n\nЛюблю краткие ответы и кофе."},
        )
        assert created.status_code == 200, created.text
        note = created.json()
        assert note["subject_name"] == "Иван Петров" and note["subject_kind"] == "employee"
        assert note["department_id"] == "sales" and note["updated_by_kind"] == "human"
        assert note["relative_path"].endswith(".md") and note["external_edit"] is False

        path = runtime.person_memory.root / note["relative_path"]
        source = path.read_text(encoding="utf-8")
        assert source.startswith("---\n") and "# Обо мне" in source
        metadata = yaml.safe_load(source.split("---", 2)[1])
        assert metadata["auterra_type"] == "person-memory"
        assert metadata["subject_id"] == "u-emp" and metadata["department_id"] == "sales"
        assert "auterra" in metadata["tags"] and metadata["auterra_body_hash"]

        # A human edits the Markdown file directly in Obsidian, outside AUTERRA.
        path.write_text(source.replace("кофе", "зелёный чай"), encoding="utf-8")
        changed = client.get("/v1/memory/people/u-emp", headers=_headers("emp")).json()
        assert "зелёный чай" in changed["content"]
        assert changed["external_edit"] is True and changed["updated_by_kind"] == "human"
        assert changed["updated_by"] == "Obsidian" and changed["revision"] != note["revision"]

        # The stale editor revision cannot overwrite the Obsidian edit.
        stale = client.post("/v1/memory/people/u-emp", headers=_headers("emp"),
                            json={"content": "old editor state", "expected_revision": note["revision"]})
        assert stale.status_code == 409
        saved = client.post("/v1/memory/people/u-emp", headers=_headers("emp"),
                            json={"content": "Люблю зелёный чай и краткие ответы.", "expected_revision": changed["revision"]})
        assert saved.status_code == 200
        assert saved.json()["external_edit"] is False and saved.json()["version"] == 2

        # The agent can append memory through an allowlisted tool.
        run = _run(runtime, emp)
        out = runtime.tool_service.invoke(
            emp, run.id, "memory.person_write",
            {"content": "Предпочитает отвечать по-русски.", "mode": "append"}, "k-person-append",
        )
        assert out["state"] == "EXECUTED"
        assert out["result"]["updated_by_kind"] == "agent"
        detail = client.get("/v1/memory/people/u-emp", headers=_headers("emp")).json()
        assert "Предпочитает отвечать по-русски." in detail["content"]
        assert "Люблю зелёный чай" in detail["content"]
        assert detail["updated_by_kind"] == "agent" and detail["version"] == 3

        read_back = runtime.tool_service.invoke(emp, run.id, "memory.person_read", {}, "k-person-read")
        assert read_back["state"] == "EXECUTED"
        assert read_back["result"]["content"] == detail["content"]
        assert read_back["result"]["relative_path"] == detail["relative_path"]

        # Writes are audited without storing the note body.
        with runtime.db.read() as conn:
            actions = [r["action"] for r in conn.execute(
                "SELECT action FROM audit_log WHERE resource_type='obsidian_note' ORDER BY id").fetchall()]
        assert actions == ["memory.person.created", "memory.person.updated", "memory.person.updated"]


def test_manager_sees_department_and_agents_can_write_for_team(people_runtime):
    runtime, tokens = people_runtime
    for key, content in (("emp", "Иван: ведёт B2B-тендеры."), ("emp2", "Мария: отвечает за розницу."),
                         ("warehouse", "Арман: склад, любит порядок.")):
        runtime.person_memory.write_note(
            tokens[key], tokens[key].principal.id, content=content, actor_kind="human", actor_id=tokens[key].principal.id,
        )

    # A manager sees department notes, but not another department's or another tenant's.
    head = tokens["head"]
    listed = runtime.person_memory.list_notes(head)
    assert {n["subject_id"] for n in listed["items"]} == {"u-emp", "u-emp2"}
    assert all(n["access"] == "team" and n["can_edit"] for n in listed["items"])
    assert listed["can_manage"] is True
    assert runtime.person_memory.get_note(head, "u-emp2")["subject_id"] == "u-emp2"
    with pytest.raises(NotFound):
        runtime.person_memory.get_note(head, "u-wh")
    with pytest.raises(NotFound):
        runtime.person_memory.get_note(tokens["emp"], "u-emp2")
    assert runtime.person_memory.list_notes(tokens["other_head"])["items"] == []

    # A department head can ask an agent to add a note for a subordinate in the same department.
    run = _run(runtime, head)
    ok = runtime.tool_service.invoke(
        head, run.id, "memory.person_write",
        {"subject_id": "u-emp2", "department_id": "sales", "content": "Сильный переговорщик.", "mode": "append"},
        "k-head-write",
    )
    assert ok["state"] == "EXECUTED" and ok["result"]["updated_by_kind"] == "agent"
    assert "Сильный переговорщик." in runtime.person_memory.get_note(head, "u-emp2")["content"]

    # The same head cannot create or edit memory in a different department.
    run2 = _run(runtime, head)
    denied = runtime.tool_service.invoke(
        head, run2.id, "memory.person_write",
        {"subject_id": "u-wh", "subject_name": "Арман", "department_id": "warehouse", "content": "чужое"},
        "k-head-denied",
    )
    assert denied["state"] == "FAILED" and denied["error_code"] == "NOT_FOUND"
    assert runtime.person_memory.get_note(tokens["warehouse"], "u-wh")["content"].startswith("Арман")

    # Admin/CEO sees the whole organization and may create a note about an external user.
    ceo = tokens["ceo"]
    assert {n["subject_id"] for n in runtime.person_memory.list_notes(ceo)["items"]} == {"u-emp", "u-emp2", "u-wh"}
    user_note = runtime.person_memory.write_note(
        ceo, "crm-user-42", content="Клиент интересуется зимней резиной.", subject_name="Клиент 42",
        subject_kind="user", actor_kind="agent", actor_id="AI-агент",
    )
    assert user_note["subject_kind"] == "user" and user_note["department_id"] is None
    assert runtime.person_memory.get_note(ceo, "crm-user-42")["content"].startswith("Клиент")
    with pytest.raises(NotFound):
        runtime.person_memory.get_note(tokens["emp"], "crm-user-42")

    with pytest.raises(ValidationFailure):
        runtime.person_memory.get_note(emp := tokens["emp"], "../secret")
    with pytest.raises(NotFound):
        runtime.person_memory.write_note(emp, "u-emp2", content="нельзя", subject_name="Мария", department_id="sales")
    own = runtime.person_memory.get_note(emp, "u-emp")
    with pytest.raises(Forbidden):
        runtime.person_memory.write_note(
            emp, "u-emp", content="нельзя", department_id="warehouse", expected_revision=own["revision"],
        )


def test_agent_context_gets_own_and_matching_team_memory_without_other_people_leak(people_runtime):
    runtime, tokens = people_runtime
    runtime.person_memory.write_note(tokens["emp"], "u-emp", content="Иван любит кофе и короткие письма.", actor_kind="human")
    runtime.person_memory.write_note(tokens["emp2"], "u-emp2", content="Мария отвечает за розничные продажи и кофе.", actor_kind="human")
    runtime.person_memory.write_note(tokens["warehouse"], "u-wh", content="Арман отвечает за склад.", actor_kind="human")

    own = runtime.person_memory.compile_context(tokens["emp"], "кофе")
    own_ids = [c["memory_id"] for c in own["citations"]]
    assert own_ids[0] == "obsidian:u-emp"
    assert "obsidian:u-emp2" not in own_ids
    assert own["citations"][0]["source_ref"].startswith("obsidian://")

    team = runtime.person_memory.compile_context(tokens["head"], "кофе розничные")
    team_ids = [c["memory_id"] for c in team["citations"]]
    assert "obsidian:u-emp2" in team_ids and "obsidian:u-emp" in team_ids
    assert "obsidian:u-wh" not in team_ids
    warehouse_ids = [c["memory_id"] for c in runtime.person_memory.compile_context(tokens["warehouse"], "кофе")["citations"]]
    assert warehouse_ids == ["obsidian:u-wh"]

    captured = {}

    class CaptureInference:
        def complete(self, request):
            captured["context"] = request.context
            return InferenceResponse(text="Принято", model="test")

    run = runtime.runs.create(tokens["emp"], "sales_b2b", {"query": "Что я люблю?"})
    result = runtime.runs.execute(tokens["emp"], run.id, CaptureInference())
    assert result.state == "SUCCEEDED"
    assert "obsidian:u-emp" in [c["memory_id"] for c in captured["context"]]
    assert "obsidian:u-emp" in result.result["context_memory_ids"]


def test_append_never_overwrites_a_concurrent_obsidian_edit(people_runtime):
    runtime, tokens = people_runtime
    emp = tokens["emp"]
    first = runtime.person_memory.write_note(emp, "u-emp", content="Первая строка.", actor_kind="human")
    path = runtime.person_memory.root / first["relative_path"]
    path.write_text(path.read_text(encoding="utf-8").replace("Первая строка.", "Строка из Obsidian."), encoding="utf-8")
    with pytest.raises(Conflict):
        runtime.person_memory.write_note(
            emp, "u-emp", content="добавка", mode="append", expected_revision=first["revision"],
            actor_kind="agent", actor_id="AI-агент",
        )
    appended = runtime.person_memory.write_note(
        emp, "u-emp", content="Добавка агента.", mode="append", actor_kind="agent", actor_id="AI-агент",
    )
    assert "Строка из Obsidian." in appended["content"] and "Добавка агента." in appended["content"]
    assert appended["external_edit"] is False and appended["updated_by_kind"] == "agent"
