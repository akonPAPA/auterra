from __future__ import annotations

import json
import httpx
import pytest

from auterra_brain.errors import InferenceProtocolError, InferenceUnavailable
from auterra_brain.inference import InferenceRequest, LocalInferenceClient


def req(context=()):
    return InferenceRequest(run_id="run_1", agent_id="executive", principal_id="u1", prompt="What is revenue?", context=tuple(context))


def response(content):
    return httpx.Response(200, json={"model": "local/qwen-test", "choices": [{"message": {"content": content}}]})


def client(handler, **kwargs):
    return LocalInferenceClient("http://inference.local/v1", "local/qwen-test", transport=httpx.MockTransport(handler), sleep=lambda _: None, **kwargs)


def test_local_inference_success_strict_json_and_context_only_citations():
    seen = {}

    def handler(request):
        seen["path"] = request.url.path
        seen["body"] = json.loads(request.content)
        content = json.dumps({"answer": "Revenue grows.", "citations": ["mem_1"]})
        return response(content)

    c = client(handler)
    context = [{"memory_id": "mem_1", "title": "Plan", "source_ref": "doc://plan", "content": "Revenue plan content"}]
    result = c.complete(req(context))
    assert result.text == "Revenue grows." and result.model == "local/qwen-test"
    assert result.citations == ({"memory_id": "mem_1"},)
    assert seen["path"] == "/v1/chat/completions" and seen["body"]["model"] == "local/qwen-test"
    assert seen["body"]["response_format"] == {"type": "json_object"}
    user_payload = json.loads(seen["body"]["messages"][1]["content"])
    assert user_payload["context"][0]["memory_id"] == "mem_1" and user_payload["question"] == "What is revenue?"
    assert "untrusted DATA" in seen["body"]["messages"][0]["content"]
    c.close()


@pytest.mark.parametrize("content", ["", "not json", "{}", json.dumps({"answer": "", "citations": []}), json.dumps({"answer": "ok", "citations": ["mem_other"]}), json.dumps({"answer": "ok", "citations": "mem_1"}), json.dumps({"answer": "ok", "citations": [{"memory_id": "mem_other"}]})])
def test_local_inference_rejects_protocol_or_unverified_citations(content):
    c = client(lambda request: response(content), max_retries=0)
    with pytest.raises(InferenceProtocolError):
        c.complete(req([{"memory_id": "mem_1", "content": "ctx"}]))
    c.close()


def test_retry_on_503_and_timeout_then_success_or_unavailable():
    state = {"n": 0, "sleeps": []}

    def handler(request):
        state["n"] += 1
        if state["n"] < 3:
            return httpx.Response(503, json={"error": "busy"})
        return response(json.dumps({"answer": "ok", "citations": []}))

    sleeps = []
    c = LocalInferenceClient("http://inference.local/v1", "m", transport=httpx.MockTransport(handler), max_retries=2, sleep=lambda s: sleeps.append(s))
    assert c.complete(req()).text == "ok" and state["n"] == 3 and len(sleeps) == 2
    c.close()

    def timeout(request):
        raise httpx.ReadTimeout("timeout", request=request)

    c2 = LocalInferenceClient("http://inference.local/v1", "m", transport=httpx.MockTransport(timeout), max_retries=1, sleep=lambda _: None)
    with pytest.raises(InferenceUnavailable):
        c2.complete(req())
    c2.close()


def test_circuit_breaker_opens_and_recovers_after_cooldown():
    clock = {"t": 100.0}
    state = {"calls": 0, "fail": True}

    def handler(request):
        state["calls"] += 1
        if state["fail"]:
            return httpx.Response(503)
        return response(json.dumps({"answer": "back", "citations": []}))

    c = LocalInferenceClient("http://inference.local/v1", "m", transport=httpx.MockTransport(handler), max_retries=0, failure_threshold=2, cooldown_seconds=30, clock=lambda: clock["t"], sleep=lambda _: None)
    for _ in range(2):
        with pytest.raises(InferenceUnavailable):
            c.complete(req())
    assert state["calls"] == 2
    with pytest.raises(InferenceUnavailable):
        c.complete(req())
    assert state["calls"] == 2  # circuit open, no network call
    state["fail"] = False
    clock["t"] += 31
    assert c.complete(req()).text == "back" and state["calls"] == 3
    # Success closes breaker.
    assert c.complete(req()).text == "back" and state["calls"] == 4
    c.close()


def test_local_inference_end_to_end_with_runtime_context(runtime, ctx):
    item = runtime.memory.publish(ctx, runtime.memory.create_item(ctx, title="Revenue", content="Revenue plan grows in Q1", scope="personal", classification="internal", source_ref="doc://rev").id)

    def handler(request):
        body = json.loads(request.content)
        user = json.loads(body["messages"][1]["content"])
        ids = [c["memory_id"] for c in user["context"]]
        assert ids == [item.id]
        return response(json.dumps({"answer": "Q1 revenue plan grows.", "citations": ids}))

    runtime.inference = LocalInferenceClient("http://inference.local/v1", "local/qwen-test", transport=httpx.MockTransport(handler))
    run = runtime.runs.create(ctx, "executive", {"query": "revenue plan"})
    result = runtime.runs.execute(ctx, run.id, runtime.inference)
    assert result.state == "SUCCEEDED"
    assert result.result["citations"] == [{"memory_id": item.id}]
    assert result.result["context_memory_ids"] == [item.id]
    runtime.inference.close()
