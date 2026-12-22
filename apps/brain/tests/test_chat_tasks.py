from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Conflict, Forbidden, NotFound, ValidationFailure
from auterra_brain.inference import InferenceRequest, InferenceResponse


class CitationInference:
    def complete(self, request: InferenceRequest) -> InferenceResponse:
        citations = tuple({"memory_id": c["memory_id"]} for c in request.context)
        return InferenceResponse(text="grounded answer", model="test/citation", citations=citations)


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_chat_unavailable_persists_user_and_never_fakes_assistant(runtime, ctx):
    conv = runtime.chat.create_conversation(ctx, "executive", "Planning")
    assert conv["state"] == "OPEN" and conv["owner_id"] == "u1"
    assert [c["id"] for c in runtime.chat.list_conversations(ctx)] == [conv["id"]]
    result = runtime.chat.send_message(ctx, conv["id"], "What is our plan?", runtime.inference)
    assert result["run"].state == "FAILED" and result["run"].error_code == "INFERENCE_UNAVAILABLE"
    assert result["assistant_message"] is None
    messages = runtime.chat.list_messages(ctx, conv["id"])
    assert len(messages) == 1 and messages[0]["sender_type"] == "USER" and messages[0]["seq"] == 1


def test_chat_grounded_answer_citations_and_archive(runtime, ctx):
    item = runtime.memory.publish(ctx, runtime.memory.create_item(ctx, title="Revenue plan", content="Enterprise renewals drive revenue plan", scope="personal", classification="internal", source_ref="doc://rev").id)
    conv = runtime.chat.create_conversation(ctx, "sales_b2b", "Revenue")
    result = runtime.chat.send_message(ctx, conv["id"], "What is the revenue plan?", CitationInference())
    assert result["run"].state == "SUCCEEDED"
    assert result["assistant_message"]["sender_type"] == "AGENT"
    assert result["assistant_message"]["citations"] == [{"memory_id": item.id}]
    messages = runtime.chat.list_messages(ctx, conv["id"])
    assert [m["sender_type"] for m in messages] == ["USER", "AGENT"] and [m["seq"] for m in messages] == [1, 2]
    archived = runtime.chat.archive(ctx, conv["id"])
    assert archived["state"] == "ARCHIVED"
    with pytest.raises(Conflict):
        runtime.chat.send_message(ctx, conv["id"], "again", CitationInference())
    with pytest.raises(ValidationFailure):
        runtime.chat.create_conversation(ctx, "executive", "")


def test_chat_is_owner_and_tenant_isolated(runtime, tokens, ctx):
    conv = runtime.chat.create_conversation(ctx, "executive", "Private")
    with pytest.raises(Forbidden):
        runtime.chat.list_conversations(tokens["tok-sales2"])
    with pytest.raises(Exception) as exc:
        runtime.chat.get_conversation(tokens["tok-t2"], conv["id"])
    assert exc.value.code == "NOT_FOUND"


def test_task_lifecycle_optimistic_version_and_assignment(runtime, tokens, ctx):
    task = runtime.tasks.create_task(ctx, title="Prepare KPI", description="Board reporting", priority="HIGH")
    assert task["status"] == "TODO" and task["version"] == 1
    assigned = runtime.tasks.assign(ctx, task["id"], "u5", expected_version=1)
    assert assigned["assignee_id"] == "u5" and assigned["version"] == 2
    with pytest.raises(Conflict):
        runtime.tasks.assign(ctx, task["id"], "u4", expected_version=1)
    # Assignee u5 can read and move assigned task.
    assert runtime.tasks.get_task(tokens["tok-worker"], task["id"])["id"] == task["id"]
    running = runtime.tasks.update_status(tokens["tok-worker"], task["id"], "IN_PROGRESS", expected_version=2, note="started")
    assert running["status"] == "IN_PROGRESS" and running["version"] == 3
    with pytest.raises(Conflict):
        runtime.tasks.update_status(tokens["tok-worker"], task["id"], "DONE", expected_version=2)
    with pytest.raises(Conflict):
        runtime.tasks.update_status(tokens["tok-worker"], task["id"], "TODO", expected_version=3)
    done = runtime.tasks.update_status(tokens["tok-worker"], task["id"], "DONE", expected_version=3, note="finished")
    assert done["status"] == "DONE"
    events = runtime.tasks.events(ctx, task["id"])
    assert [e["kind"] for e in events] == ["created", "assigned", "status_changed", "status_changed"]
    assert events[-1]["detail"]["to"] == "DONE"


def test_task_visibility_and_permissions(runtime, tokens, ctx):
    task = runtime.tasks.create_task(ctx, title="Private task")
    with pytest.raises(Forbidden):
        runtime.tasks.get_task(tokens["tok-sales2"], task["id"])
    with pytest.raises(NotFound):
        runtime.tasks.get_task(tokens["tok-t2"], task["id"])
    with pytest.raises(Forbidden):
        runtime.tasks.assign(tokens["tok-worker"], task["id"], "u4", 1)
    with pytest.raises(Forbidden):
        runtime.tasks.update_status(tokens["tok-sales2"], task["id"], "IN_PROGRESS", 1)


def test_chat_and_task_api_end_to_end(runtime):
    with TestClient(create_app(runtime), raise_server_exceptions=False) as c:
        conv = c.post("/v1/conversations", headers=auth("tok-owner"), json={"agent_id": "executive", "title": "Board chat"})
        assert conv.status_code == 201
        cid = conv.json()["id"]
        sent = c.post(f"/v1/conversations/{cid}/messages", headers=auth("tok-owner"), json={"content": "Status?"})
        assert sent.status_code == 200 and sent.json()["run"]["state"] == "FAILED"
        assert len(c.get(f"/v1/conversations/{cid}/messages", headers=auth("tok-owner")).json()["items"]) == 1
        assert c.get(f"/v1/conversations/{cid}", headers=auth("tok-u2")).status_code == 403
        task = c.post("/v1/tasks", headers=auth("tok-owner"), json={"title": "Review report", "priority": "HIGH"})
        assert task.status_code == 201 and task.json()["version"] == 1
        tid = task.json()["id"]
        moved = c.post(f"/v1/tasks/{tid}/status", headers=auth("tok-owner"), json={"target": "IN_PROGRESS", "expected_version": 1, "note": "go"})
        assert moved.status_code == 200 and moved.json()["status"] == "IN_PROGRESS"
        events = c.get(f"/v1/tasks/{tid}/events", headers=auth("tok-owner"))
        assert [e["kind"] for e in events.json()["items"]] == ["created", "status_changed"]
