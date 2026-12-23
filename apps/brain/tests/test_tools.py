from __future__ import annotations

from dataclasses import replace
import uuid

import pytest

from auterra_brain.errors import Conflict, Forbidden, ValidationFailure
from auterra_brain.registry import AgentDefinition
from auterra_brain.tools import ToolDefinition


def start_run(runtime, ctx, agent_id="executive"):
    run = runtime.runs.create(ctx, agent_id, {"query": "work"})
    return runtime.runs.start(ctx, run.id)


def test_tool_schema_allowlist_and_idempotency(runtime, tokens, ctx):
    run = start_run(runtime, ctx)
    bad = runtime.tool_service.invoke
    with pytest.raises(ValidationFailure):
        bad(ctx, run.id, "no.such.tool", {}, "k0")
    with pytest.raises(ValidationFailure):
        bad(ctx, run.id, "memory.search", {"query": "x", "extra": 1}, "k1")
    with pytest.raises(ValidationFailure):
        bad(ctx, run.id, "memory.search", {"query": 4}, "k2")
    with pytest.raises(Forbidden):
        bad(tokens["tok-u2"], run.id, "memory.search", {"query": "x"}, "k3")
    first = bad(ctx, run.id, "memory.search", {"query": "anything"}, "k-search")
    assert first["state"] == "EXECUTED" and first["result"] == {"items": []}
    replay = bad(ctx, run.id, "memory.search", {"query": "anything"}, "k-search")
    assert replay["id"] == first["id"] and replay["result"] == first["result"]
    with pytest.raises(Conflict):
        bad(ctx, run.id, "memory.search", {"query": "different"}, "k-search")
    other_run = start_run(runtime, ctx)
    with pytest.raises(Conflict):
        bad(ctx, other_run.id, "memory.search", {"query": "anything"}, "k-search")


def test_a1_draft_only_never_publishes(runtime, ctx):
    run = start_run(runtime, ctx)
    out = runtime.tool_service.invoke(ctx, run.id, "memory.create_draft", {"title": "Draft", "content": "hello world", "scope": "personal", "classification": "internal", "source_ref": "chat://1"}, "k-draft")
    assert out["state"] == "EXECUTED"
    item = runtime.memory.get_item(ctx, out["result"]["memory_id"])
    assert item.status == "DRAFT"


def test_a2_publish_requires_independent_approval_then_executes(runtime, tokens, ctx):
    item = runtime.memory.create_item(ctx, title="Draft", content="approved content", scope="personal", classification="internal", source_ref="doc")
    run = start_run(runtime, ctx)
    inv = runtime.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "k-publish")
    assert inv["state"] == "WAITING_APPROVAL" and inv["approval_id"]
    assert runtime.runs.get(ctx, run.id).state == "WAITING_APPROVAL"
    approval = runtime.tool_service.get_approval(ctx, inv["approval_id"])
    assert approval["state"] == "PENDING" and approval["required_count"] == 1
    inbox = runtime.tool_service.page_approvals(tokens["tok-u2"])["items"]
    assert [(a["id"], a["tool_name"], a["approvals"]) for a in inbox] == [(approval["id"], "memory.publish", 0)] and "args_json" not in inbox[0]
    assert runtime.tool_service.page_approvals(tokens["tok-t2"])["items"] == []
    with pytest.raises(Forbidden):
        runtime.tool_service.page_approvals(tokens["tok-sales2"])
    with pytest.raises(Forbidden):
        runtime.tool_service.decide_approval(ctx, approval["id"], "APPROVE")
    decided = runtime.tool_service.decide_approval(tokens["tok-u2"], approval["id"], "APPROVE")
    assert decided["state"] == "APPROVED"
    assert runtime.tool_service.page_approvals(tokens["tok-u2"])["items"] == []
    assert runtime.tool_service.page_approvals(tokens["tok-u2"], state="APPROVED")["items"][0]["approvals"] == 1
    # Replaying the same key now executes the approved tool.
    executed = runtime.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "k-publish")
    assert executed["state"] == "EXECUTED" and executed["result"]["status"] == "PUBLISHED"
    assert runtime.runs.get(ctx, run.id).state == "RUNNING"
    assert runtime.memory.get_item(ctx, item.id).status == "PUBLISHED"
    replay = runtime.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "k-publish")
    assert replay["id"] == executed["id"] and replay["result"] == executed["result"]


def test_a3_requires_two_distinct_approvers_and_fresh_step_up(runtime, tokens, ctx):
    run = start_run(runtime, ctx)
    args = {"order_id": str(uuid.uuid4()), "sku_id": "SKU-1", "quantity": 2, "unit": "pcs"}
    inv = runtime.tool_service.invoke(ctx, run.id, "erp.reserve", args, "k-erp")
    assert inv["state"] == "WAITING_APPROVAL"
    approval = runtime.tool_service.get_approval(ctx, inv["approval_id"])
    assert approval["required_count"] == 2
    with pytest.raises(Forbidden):
        runtime.tool_service.decide_approval(ctx, approval["id"], "APPROVE")
    first = runtime.tool_service.decide_approval(tokens["tok-u2"], approval["id"], "APPROVE")
    assert first["state"] == "PENDING" and len(first["votes"]) == 1
    with pytest.raises(Conflict):
        runtime.tool_service.decide_approval(tokens["tok-u2"], approval["id"], "APPROVE")
    second = runtime.tool_service.decide_approval(tokens["tok-u3"], approval["id"], "APPROVE")
    assert second["state"] == "APPROVED" and len(second["votes"]) == 2
    with pytest.raises(Forbidden):
        runtime.tool_service.invoke(ctx, run.id, "erp.reserve", args, "k-erp")
    unavailable = runtime.tool_service.invoke(tokens["tok-owner-stepup"], run.id, "erp.reserve", args, "k-erp")
    assert unavailable["state"] == "UNAVAILABLE" and unavailable["error_code"] == "UNAVAILABLE"


def test_rejection_and_expiry_terminalize_invocation(runtime, tokens, ctx, clock):
    run = start_run(runtime, ctx)
    args = {"order_id": str(uuid.uuid4()), "sku_id": "SKU-2", "quantity": 1, "unit": "pcs"}
    inv = runtime.tool_service.invoke(ctx, run.id, "erp.reserve", args, "k-reject")
    approval = runtime.tool_service.decide_approval(tokens["tok-u2"], inv["approval_id"], "REJECT")
    assert approval["state"] == "REJECTED"
    stored = runtime.tool_service.invoke(ctx, run.id, "erp.reserve", args, "k-reject")
    assert stored["state"] == "REJECTED"
    assert runtime.runs.get(ctx, run.id).state == "FAILED"
    # New run for expiry
    run2 = start_run(runtime, ctx)
    inv2 = runtime.tool_service.invoke(ctx, run2.id, "erp.reserve", args, "k-expire")
    clock.advance(seconds=601)
    expired = runtime.tool_service.decide_approval(tokens["tok-u2"], inv2["approval_id"], "APPROVE")
    assert expired["state"] == "EXPIRED"
    assert runtime.tool_service.invoke(ctx, run2.id, "erp.reserve", args, "k-expire")["state"] == "EXPIRED"
    assert runtime.runs.get(ctx, run2.id).state == "FAILED"


def test_cancel_run_cancels_pending_approval_and_prevents_execution(runtime, tokens, ctx):
    run = start_run(runtime, ctx)
    item = runtime.memory.create_item(ctx, title="Draft", content="cancel content", scope="personal", classification="internal", source_ref="doc")
    inv = runtime.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "k-cancel")
    cancelled = runtime.runs.cancel(ctx, run.id)
    assert cancelled.state == "CANCELLED"
    approval = runtime.tool_service.get_approval(ctx, inv["approval_id"])
    assert approval["state"] == "CANCELLED"
    with pytest.raises(Conflict):
        runtime.tool_service.decide_approval(tokens["tok-u2"], approval["id"], "APPROVE")
    assert runtime.tool_service.invoke(ctx, run.id, "memory.publish", {"item_id": item.id}, "k-cancel")["state"] == "CANCELLED"


def test_a1_not_allowlisted_is_forbidden(runtime, tokens, ctx, tmp_path, clock):
    # Register an A1 action explicitly NOT allowlisted in baseline; service must refuse it even for owner.
    called = {"n": 0}
    def handler(ctx, args):
        called["n"] += 1
        return {"ok": True}
    runtime.tools.register(ToolDefinition("test.a1", "non allowlisted A1", "A1", (), {"type": "object", "additionalProperties": False, "properties": {}}, handler, baseline_allowlisted=False))
    # Agent must allow the tool name.
    agent = runtime.agents.get("executive")
    runtime.agents._agents["executive"] = replace(agent, allowed_tools=agent.allowed_tools + ("test.a1",))
    run = start_run(runtime, ctx)
    with pytest.raises(Forbidden):
        runtime.tool_service.invoke(ctx, run.id, "test.a1", {}, "k-a1")
    assert called["n"] == 0
