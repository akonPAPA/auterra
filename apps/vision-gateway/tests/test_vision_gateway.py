from __future__ import annotations

from fastapi.testclient import TestClient

from auterra_vision.api import create_app
from auterra_vision.service import VisionService


class Clock:
    def __init__(self): self.t = 1000.0
    def __call__(self): return self.t


def payload(event_id="e1", *, camera="gate", label="truck", zones=None, event_type="new", event_ts=1000.0, end=None):
    after = {"id": event_id, "camera": camera, "label": label, "entered_zones": zones or ["dock"], "start_time": event_ts}
    if end is not None: after["end_time"] = end
    return {"type": event_type, "before": {}, "after": after}


def service(tmp_path, **kw):
    clock = Clock()
    return VisionService(tmp_path / "vision.sqlite3", allowed_cameras={"gate"}, cooldown_seconds=15, frigate_base_url="http://frigate.local:5000", clock=clock, **kw), clock


def test_frigate_event_lifecycle_allowlists_and_ai_unavailable(tmp_path):
    svc, clock = service(tmp_path)
    r = svc.ingest("frigate/events", payload())
    assert r["status"] == "recorded"
    e = r["event"]
    assert e["camera"] == "gate" and e["zone"] == "dock" and e["label"] == "truck" and e["status"] == "RECORDED"
    assert e["ai_analysis"] == {"status": "UNAVAILABLE", "reason": "AI inference disabled (no VLM calls in this build)"}
    assert e["snapshot_url"].endswith("/api/events/e1/snapshot.jpg") and e["clip_url"].endswith("/clip.mp4")
    # duplicate new event id is idempotent
    assert svc.ingest("frigate/events", payload())["status"] == "duplicate"
    assert len(svc.list_events()) == 1
    # update/end keep same event and mark ended
    assert svc.ingest("frigate/events", payload(event_type="update"))["status"] == "updated"
    ended = svc.ingest("frigate/events", payload(event_type="end", end=1009.0))
    assert ended["status"] == "ended" and ended["event"]["status"] == "ENDED" and ended["event"]["ended_at"] == 1009.0
    # unknown camera / label / other topic / malformed payload ignored
    assert svc.ingest("frigate/events", payload("e2", camera="street"))["reason"] == "camera_not_allowed"
    assert svc.ingest("frigate/events", payload("e3", label="face"))["reason"] == "label_not_allowed"
    assert svc.ingest("other/topic", payload("e4"))["reason"] == "unsupported_topic"
    assert svc.ingest("frigate/events", "bad")["reason"] == "invalid_payload"
    # unknown update does not create
    assert svc.ingest("frigate/events", payload("missing", event_type="end"))["reason"] == "unknown_event"
    assert len(svc.list_events()) == 1


def test_cooldown_coalesces_close_events_and_allows_later_event(tmp_path):
    svc, clock = service(tmp_path)
    assert svc.ingest("frigate/events", payload("a", event_ts=1000.0))["status"] == "recorded"
    clock.t = 1005.0
    coalesced = svc.ingest("frigate/events", payload("b", event_ts=1005.0))
    assert coalesced["status"] == "coalesced" and coalesced["event"]["event_id"] == "a" and coalesced["event"]["merged_count"] == 1
    clock.t = 1020.0
    assert svc.ingest("frigate/events", payload("c", event_ts=1020.0))["status"] == "recorded"
    # different zone is not merged
    clock.t = 1021.0
    assert svc.ingest("frigate/events", payload("d", zones=["yard"], event_ts=1021.0))["status"] == "recorded"
    stats = svc.stats()
    assert stats == {"events": 3, "ended": 0, "coalesced": 1, "ai_enabled": False}


def test_vision_api_requires_token_and_exposes_events_without_ai(tmp_path):
    svc, clock = service(tmp_path)
    app = create_app(svc, "vision-token")
    with TestClient(app) as c:
        health = c.get("/healthz")
        assert health.status_code == 200 and health.json()["ai_enabled"] is False
        assert c.get("/v1/events").status_code == 401
        headers = {"Authorization": "Bearer vision-token"}
        assert c.get("/v1/events", headers=headers).json()["items"] == []
        r = c.post("/v1/ingest/frigate", headers=headers, json={"topic": "frigate/events", "payload": payload("api-1")})
        assert r.status_code == 200 and r.json()["status"] == "recorded"
        listing = c.get("/v1/events", headers=headers)
        assert listing.status_code == 200 and listing.json()["items"][0]["event_id"] == "api-1"
        assert listing.json()["items"][0]["ai_analysis"]["status"] == "UNAVAILABLE"
        detail = c.get("/v1/events/api-1", headers=headers)
        assert detail.status_code == 200 and detail.json()["event_id"] == "api-1"
        assert c.get("/v1/events/missing", headers=headers).status_code == 404
