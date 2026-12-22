from __future__ import annotations

import pytest

from auterra_brain.errors import Conflict, Forbidden, ValidationFailure
from auterra_brain.inference import InferenceRequest, InferenceResponse


class FixedInference:
    def __init__(self, citations=()):
        self.citations = tuple(citations)
        self.requests = []

    def complete(self, request: InferenceRequest) -> InferenceResponse:
        self.requests.append(request)
        return InferenceResponse(text=f"answer for {request.agent_id}", model="test/fixed", citations=self.citations)


def test_create_get_list_and_queue_invariants(runtime, tokens, ctx):
    run = runtime.runs.create(ctx, "executive", {"query": "sales plan"})
    assert run.state == "QUEUED" and run.version == 1
    assert run.owner_id == "u1" and run.tenant_id == "t1"
    assert runtime.runs.get(ctx, run.id).id == run.id
    assert [r.id for r in runtime.runs.list_for_owner(ctx)] == [run.id]
    with pytest.raises(ValidationFailure):
        runtime.runs.create(ctx, "does-not-exist", {"query": "x"})
    with pytest.raises(ValidationFailure):
        runtime.runs.create(ctx, "executive", {})
    with pytest.raises(Forbidden):
        runtime.runs.create(tokens["tok-sales2"], "executive", {"query": "x"})


def test_other_principal_and_other_tenant_cannot_read_run(runtime, tokens, ctx):
    run = runtime.runs.create(ctx, "executive", {"query": "secret"})
    with pytest.raises(Forbidden):
        runtime.runs.get(tokens["tok-u2"], run.id)
    with pytest.raises(Exception) as exc:
        runtime.runs.get(tokens["tok-t2"], run.id)
    assert exc.value.code == "NOT_FOUND"


def test_unavailable_inference_fails_closed(runtime, ctx):
    run = runtime.runs.create(ctx, "executive", {"query": "hello"})
    result = runtime.runs.execute(ctx, run.id)
    assert result.state == "FAILED" and result.error_code == "INFERENCE_UNAVAILABLE"
    assert result.result is None and result.version == 3


def test_successful_execution_persists_answer_and_citation(runtime, ctx):
    run = runtime.runs.create(ctx, "sales_b2b", {"query": "pipeline"})
    result = runtime.runs.execute(ctx, run.id, FixedInference())
    assert result.state == "SUCCEEDED"
    assert result.result["text"] == "answer for sales_b2b"
    assert result.result["model"] == "test/fixed"
    with pytest.raises(Conflict):
        runtime.runs.execute(ctx, run.id, FixedInference())


def test_execution_compiles_authorized_context_and_rejects_invented_citations(runtime, ctx):
    item = runtime.memory.create_item(ctx, title="Pipeline", content="Revenue pipeline plan for enterprise accounts", scope="personal", classification="internal", source_ref="doc://pipeline")
    runtime.memory.publish(ctx, item.id)
    provider = FixedInference(citations=({"memory_id": item.id},))
    run = runtime.runs.create(ctx, "sales_b2b", {"query": "pipeline plan"})
    result = runtime.runs.execute(ctx, run.id, provider)
    assert result.state == "SUCCEEDED"
    assert result.result["context_memory_ids"] == [item.id]
    assert provider.requests[0].context[0]["memory_id"] == item.id
    assert provider.requests[0].context[0]["source_ref"] == "doc://pipeline"
    # Invented citation id is rejected closed; no fabricated answer is stored.
    bad = runtime.runs.create(ctx, "executive", {"query": "anything"})
    failed = runtime.runs.execute(ctx, bad.id, FixedInference(citations=({"memory_id": "mem_fake"},)))
    assert failed.state == "FAILED" and failed.error_code == "UNVERIFIED_CITATION" and failed.result is None


def test_cancel_rules_and_terminal_states(runtime, tokens, ctx):
    run = runtime.runs.create(ctx, "executive", {"query": "cancel me"})
    with pytest.raises(Forbidden):
        runtime.runs.cancel(tokens["tok-u2"], run.id)
    cancelled = runtime.runs.cancel(ctx, run.id)
    assert cancelled.state == "CANCELLED"
    with pytest.raises(Conflict):
        runtime.runs.cancel(ctx, run.id)
    with pytest.raises(Conflict):
        runtime.runs.execute(ctx, run.id, FixedInference())


def test_start_then_tool_workflow_and_timeouts(runtime, clock, ctx):
    run = runtime.runs.create(ctx, "executive", {"query": "do work"})
    running = runtime.runs.start(ctx, run.id)
    assert running.state == "RUNNING"
    with pytest.raises(Conflict):
        runtime.runs.start(ctx, run.id)
    timeout_run = runtime.runs.create(ctx, "executive", {"query": "slow"})
    clock.advance(seconds=121)
    expired = runtime.runs.start(ctx, timeout_run.id)
    assert expired.state == "TIMED_OUT" and expired.error_code == "RUN_TIMEOUT"
