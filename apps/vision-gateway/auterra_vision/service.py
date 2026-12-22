"""Frigate MQTT event normalization, allowlist, cooldown/merge and durable event store.

No VLM is called. No faces/identity are inferred or stored. Only camera event
metadata and Frigate snapshot/clip URLs are kept; binaries stay in Frigate.
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import time
from typing import Callable

DEFAULT_LABELS = {"person", "car", "truck", "motorcycle", "bicycle", "dog", "package", "bus"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS vision_events (
  event_id TEXT PRIMARY KEY,
  camera TEXT NOT NULL,
  zone TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RECORDED','ENDED','DISCARDED')),
  started_at REAL NOT NULL,
  ended_at REAL,
  ai_status TEXT NOT NULL,
  ai_reason TEXT NOT NULL,
  snapshot_url TEXT,
  clip_url TEXT,
  merged_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS vision_events_time_idx ON vision_events (started_at DESC);
"""


class VisionService:
    def __init__(self, db_path: str | Path, *, allowed_cameras: set[str] | None = None, allowed_labels: set[str] | None = None,
                 cooldown_seconds: float = 15.0, frigate_base_url: str | None = None, clock: Callable[[], float] = time.time):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.allowed_cameras = set(allowed_cameras) if allowed_cameras else None
        self.allowed_labels = set(allowed_labels) if allowed_labels else set(DEFAULT_LABELS)
        self.cooldown_seconds = cooldown_seconds
        self.frigate_base_url = frigate_base_url.rstrip("/") if frigate_base_url else None
        self.clock = clock
        with self._conn() as conn:
            conn.executescript(SCHEMA)

    def _conn(self):
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def _now_iso(self) -> str:
        return datetime.fromtimestamp(self.clock(), timezone.utc).isoformat().replace("+00:00", "Z")

    def _row(self, row) -> dict:
        item = dict(row)
        item["ai_analysis"] = {"status": item.pop("ai_status"), "reason": item.pop("ai_reason")}
        return item

    def ingest(self, topic: str, payload: dict) -> dict:
        if not isinstance(topic, str) or not topic.startswith("frigate/") or not topic.endswith("/events") and topic != "frigate/events":
            return {"status": "ignored", "reason": "unsupported_topic"}
        if not isinstance(payload, dict):
            return {"status": "ignored", "reason": "invalid_payload"}
        event_type = payload.get("type")
        after = payload.get("after") if isinstance(payload.get("after"), dict) else {}
        event_id = after.get("id")
        camera = after.get("camera")
        label = after.get("label")
        if not isinstance(event_id, str) or not event_id or not isinstance(camera, str) or not isinstance(label, str):
            return {"status": "ignored", "reason": "missing_fields"}
        if self.allowed_cameras is not None and camera not in self.allowed_cameras:
            return {"status": "ignored", "reason": "camera_not_allowed", "event_id": event_id}
        if label not in self.allowed_labels:
            return {"status": "ignored", "reason": "label_not_allowed", "event_id": event_id}
        zones = after.get("entered_zones") or after.get("current_zones") or []
        zone = str(zones[0]) if isinstance(zones, list) and zones else "default"
        now = float(self.clock())
        now_iso = self._now_iso()
        started = float(after.get("start_time") or now)
        ended = float(after["end_time"]) if after.get("end_time") is not None else None
        snapshot = f"{self.frigate_base_url}/api/events/{event_id}/snapshot.jpg" if self.frigate_base_url else after.get("snapshot_url")
        clip = f"{self.frigate_base_url}/api/events/{event_id}/clip.mp4" if self.frigate_base_url else after.get("clip_url")
        with self._conn() as conn:
            existing = conn.execute("SELECT * FROM vision_events WHERE event_id=?", (event_id,)).fetchone()
            if event_type == "new":
                if existing is not None:
                    return {"status": "duplicate", "event": self._row(existing)}
                cutoff = now - self.cooldown_seconds
                close = conn.execute("SELECT * FROM vision_events WHERE camera=? AND zone=? AND status!='DISCARDED' AND started_at>=? ORDER BY started_at DESC LIMIT 1", (camera, zone, cutoff)).fetchone()
                if close is not None:
                    conn.execute("UPDATE vision_events SET merged_count=merged_count+1, updated_at=? WHERE event_id=?", (now_iso, close["event_id"]))
                    row = conn.execute("SELECT * FROM vision_events WHERE event_id=?", (close["event_id"],)).fetchone()
                    return {"status": "coalesced", "event": self._row(row)}
                conn.execute("INSERT INTO vision_events (event_id,camera,zone,label,status,started_at,ended_at,ai_status,ai_reason,snapshot_url,clip_url,merged_count,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                             (event_id, camera, zone, label, "RECORDED", started, ended, "UNAVAILABLE", "AI inference disabled (no VLM calls in this build)", snapshot, clip, 0, now_iso, now_iso))
                row = conn.execute("SELECT * FROM vision_events WHERE event_id=?", (event_id,)).fetchone()
                return {"status": "recorded", "event": self._row(row)}
            if event_type in ("update", "end"):
                if existing is None:
                    return {"status": "ignored", "reason": "unknown_event", "event_id": event_id}
                status = "ENDED" if event_type == "end" else existing["status"]
                end_value = ended if ended is not None else (now if event_type == "end" else existing["ended_at"])
                conn.execute("UPDATE vision_events SET status=?, ended_at=?, snapshot_url=COALESCE(?,snapshot_url), clip_url=COALESCE(?,clip_url), updated_at=? WHERE event_id=?",
                             (status, end_value, snapshot, clip, now_iso, event_id))
                row = conn.execute("SELECT * FROM vision_events WHERE event_id=?", (event_id,)).fetchone()
                return {"status": "ended" if event_type == "end" else "updated", "event": self._row(row)}
        return {"status": "ignored", "reason": "unsupported_type"}

    def list_events(self, *, limit: int = 100) -> list[dict]:
        limit = max(1, min(int(limit), 500))
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM vision_events ORDER BY started_at DESC LIMIT ?", (limit,)).fetchall()
        return [self._row(r) for r in rows]

    def get_event(self, event_id: str) -> dict | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM vision_events WHERE event_id=?", (event_id,)).fetchone()
        return self._row(row) if row else None

    def stats(self) -> dict:
        with self._conn() as conn:
            total = conn.execute("SELECT COUNT(*) FROM vision_events").fetchone()[0]
            ended = conn.execute("SELECT COUNT(*) FROM vision_events WHERE status='ENDED'").fetchone()[0]
            merged = conn.execute("SELECT COALESCE(SUM(merged_count),0) FROM vision_events").fetchone()[0]
        return {"events": total, "ended": ended, "coalesced": merged, "ai_enabled": False}
