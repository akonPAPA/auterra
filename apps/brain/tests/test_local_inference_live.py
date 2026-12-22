from __future__ import annotations

import os
from pathlib import Path

import pytest

from auterra_brain.api import build_runtime
from auterra_brain.inference import LocalInferenceClient
from auterra_brain.security import AuthContext, Principal


@pytest.mark.skipif(not (os.environ.get("AUTERRA_TEST_OLLAMA_URL") and os.environ.get("AUTERRA_TEST_OLLAMA_MODEL")), reason="live local inference model not configured")
def test_real_local_ollama_inference_with_brain_context_and_verified_citation(tmp_path: Path):
    scopes = frozenset({"brain.run", "brain.execute", "brain.tools.invoke", "memory.read", "memory.write", "memory.publish", "memory.review"})
    ctx = AuthContext(Principal("u1", "t1", ("sales",), scopes, "confidential"))
    rt = build_runtime(tmp_path / "brain.sqlite3", tokens={"tok-owner": ctx})
    item = rt.memory.create_item(ctx, title="Revenue plan", content="The revenue plan is to grow Q1 sales by 10 percent.", scope="personal", classification="internal", source_ref="doc://revenue-plan")
    rt.memory.publish(ctx, item.id)
    client = LocalInferenceClient(os.environ["AUTERRA_TEST_OLLAMA_URL"], os.environ["AUTERRA_TEST_OLLAMA_MODEL"], timeout_seconds=180, max_tokens=320, max_retries=0, failure_threshold=5)
    try:
        # A local generative model can occasionally emit malformed JSON; allow one fresh attempt.
        for _ in range(2):
            run = rt.runs.create(ctx, "executive", {"query": "What is the revenue plan?"})
            result = rt.runs.execute(ctx, run.id, client)
            if result.state == "SUCCEEDED":
                break
        assert result.state == "SUCCEEDED"
        text = (result.result or {}).get("text", "")
        assert "10" in text or "10%" in text or "ten" in text.lower()
        assert {"memory_id": item.id} in (result.result or {}).get("citations", [])
        assert (result.result or {}).get("context_memory_ids") == [item.id]
    finally:
        client.close()
