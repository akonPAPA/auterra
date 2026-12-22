from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import threading
import time

import pytest

from auterra_brain.errors import Conflict
from auterra_brain.inference import InferenceRequest, InferenceResponse
from auterra_brain.tools import ToolDefinition


def test_concurrent_same_idempotency_key_executes_handler_once(runtime, ctx):
    called = {"n": 0}
    lock = threading.Lock()

    def handler(context, args):
        with lock:
            called["n"] += 1
        time.sleep(0.05)
        return {"ok": True}

    runtime.tools.register(ToolDefinition("test.count", "count invocations", "A0", ("memory.read",), {"type": "object", "additionalProperties": False, "properties": {}}, handler, baseline_allowlisted=True))
    agent = runtime.agents.get("executive")
    runtime.agents._agents["executive"] = replace(agent, allowed_tools=agent.allowed_tools + ("test.count",))
    run = runtime.runs.create(ctx, "executive", {"query": "parallel"})
    runtime.runs.start(ctx, run.id)

    def invoke_once():
        try:
            result = runtime.tool_service.invoke(ctx, run.id, "test.count", {}, "concurrent-key")
            return ("done", result["id"], result["state"])
        except Conflict as exc:
            return ("conflict", exc.code)

    with ThreadPoolExecutor(max_workers=6) as pool:
        outcomes = list(pool.map(lambda _: invoke_once(), range(6)))
    assert called["n"] == 1
    successes = [x for x in outcomes if x[0] == "done"]
    assert successes and all(x[1] == successes[0][1] and x[2] == "EXECUTED" for x in successes)
    assert all(x[0] in {"done", "conflict"} for x in outcomes)


def test_cancel_during_inference_never_resurrects_run(runtime, ctx):
    started = threading.Event()
    release = threading.Event()

    class BlockingInference:
        def complete(self, request: InferenceRequest) -> InferenceResponse:
            started.set()
            assert release.wait(5)
            return InferenceResponse(text="late answer", model="test/blocking")

    run = runtime.runs.create(ctx, "executive", {"query": "blocking"})
    with ThreadPoolExecutor(max_workers=2) as pool:
        future = pool.submit(runtime.runs.execute, ctx, run.id, BlockingInference())
        assert started.wait(2)
        cancelled = runtime.runs.cancel(ctx, run.id)
        assert cancelled.state == "CANCELLED"
        release.set()
        result = future.result(timeout=5)
    assert result.state == "CANCELLED" and result.result is None
    assert runtime.runs.get(ctx, run.id).state == "CANCELLED"


def test_scheduler_concurrent_claims_are_disjoint(runtime):
    for i in range(20):
        runtime.scheduler.enqueue_once(tenant_id="t1", job_name="work", dedupe_key=f"d-{i}", payload={"i": i})

    def claim(worker):
        return runtime.scheduler.claim_due(worker, batch=5, lease_seconds=30)

    with ThreadPoolExecutor(max_workers=4) as pool:
        batches = list(pool.map(claim, ["w1", "w2", "w3", "w4"]))
    claimed = [job["id"] for batch in batches for job in batch]
    assert len(claimed) == 20 and len(set(claimed)) == 20
    assert runtime.scheduler.claim_due("late", batch=10) == []
