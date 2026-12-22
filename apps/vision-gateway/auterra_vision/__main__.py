"""Local Vision Gateway entrypoint; inference is never enabled here."""
from __future__ import annotations

import os

import uvicorn

from .api import create_app
from .service import VisionService


def main() -> None:
    token = os.environ.get("AUTERRA_VISION_TOKEN", "")
    if not token:
        raise RuntimeError("AUTERRA_VISION_TOKEN is required")
    cameras = {c.strip() for c in os.environ.get("AUTERRA_VISION_ALLOWED_CAMERAS", "").split(",") if c.strip()} or None
    service = VisionService(
        os.environ.get("AUTERRA_VISION_DB", "data/vision/vision.sqlite3"),
        allowed_cameras=cameras,
        cooldown_seconds=float(os.environ.get("AUTERRA_VISION_COOLDOWN_SECONDS", "15")),
        frigate_base_url=os.environ.get("AUTERRA_VISION_FRIGATE_URL") or None,
    )
    mqtt_host = os.environ.get("AUTERRA_VISION_MQTT_HOST")
    if mqtt_host:
        try:
            from .mqtt import FrigateMqttSubscriber
            FrigateMqttSubscriber(service, mqtt_host, int(os.environ.get("AUTERRA_VISION_MQTT_PORT", "1883")), os.environ.get("AUTERRA_VISION_MQTT_TOPIC", "frigate/events"), os.environ.get("AUTERRA_VISION_MQTT_USERNAME") or None, os.environ.get("AUTERRA_VISION_MQTT_PASSWORD") or None).start()
        except Exception as exc:
            print(f"MQTT subscriber unavailable: {exc}")
    uvicorn.run(create_app(service, token), host=os.environ.get("AUTERRA_VISION_HOST", "127.0.0.1"), port=int(os.environ.get("AUTERRA_VISION_PORT", "8110")), log_level="info")


if __name__ == "__main__":
    main()
