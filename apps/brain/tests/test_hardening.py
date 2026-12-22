from __future__ import annotations

from fastapi.testclient import TestClient

from auterra_brain.api import create_app


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_rate_limit_per_credential_health_exempt_and_security_headers(runtime):
    with TestClient(create_app(runtime, rate_limit_per_minute=3, max_body_bytes=250), raise_server_exceptions=False) as c:
        for _ in range(6):
            assert c.get("/healthz").status_code == 200
        for _ in range(3):
            ok = c.get("/v1/agents", headers=auth("tok-owner"))
            assert ok.status_code == 200
        blocked = c.get("/v1/agents", headers=auth("tok-owner"))
        assert blocked.status_code == 429 and blocked.json()["error"]["code"] == "RATE_LIMITED"
        assert int(blocked.headers["retry-after"]) >= 1
        # Another credential has its own bucket.
        assert c.get("/v1/agents", headers=auth("tok-t2")).status_code == 200
        # Headers on normal API and rate-limited responses, no HSTS over plain HTTP.
        for response in (ok, blocked):
            assert response.headers["x-content-type-options"] == "nosniff"
            assert response.headers["x-frame-options"] == "DENY"
            assert response.headers["referrer-policy"] == "no-referrer"
            assert response.headers["cache-control"] == "no-store"
            assert "default-src 'none'" in response.headers["content-security-policy"]
            assert "strict-transport-security" not in response.headers
        # HSTS only when edge/proxy reports HTTPS.
        secure = c.get("/healthz", headers={"X-Forwarded-Proto": "https"})
        assert "max-age=31536000" in secure.headers["strict-transport-security"]


def test_request_body_limit_and_disabled_docs(runtime):
    with TestClient(create_app(runtime, rate_limit_per_minute=50, max_body_bytes=250), raise_server_exceptions=False) as c:
        oversized = c.post("/v1/tasks", headers=auth("tok-worker"), json={"title": "x", "description": "a" * 300, "priority": "MEDIUM"})
        assert oversized.status_code == 413 and oversized.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
        # Rejected before task creation.
        assert c.get("/v1/tasks", headers=auth("tok-owner")).json()["items"] == []
        small = c.post("/v1/tasks", headers=auth("tok-worker"), json={"title": "small task"})
        assert small.status_code == 201
        assert c.get("/docs").status_code == 404 and c.get("/openapi.json").status_code == 404


def test_inference_status_reports_disabled_for_unavailable_runtime(runtime):
    with TestClient(create_app(runtime)) as c:
        r = c.get("/v1/inference/status", headers=auth("tok-owner"))
        assert r.status_code == 200
        data = r.json()
        assert data["enabled"] is False and data["mode"] == "disabled"
        assert data["capabilities"] == {"text": False, "vision": False, "embeddings": False}
        assert "disabled" in data["notice"].lower()
        integrations = c.get("/v1/integrations/status", headers=auth("tok-owner"))
        assert integrations.status_code == 200
        by_id = {i["id"]: i for i in integrations.json()["items"]}
        assert by_id["inference"]["status"] == "DISABLED" and by_id["1c"]["status"] == "NOT_CONFIGURED"
        assert by_id["telegram"]["status"] == "NOT_CONFIGURED"
        emb = c.get("/v1/embeddings/status", headers=auth("tok-owner"))
        assert emb.status_code == 200
        assert emb.json()["enabled"] is False and emb.json()["provider"] == "disabled" and emb.json()["dimensions"] == 0
        assert "pgvector_available" in emb.json()
