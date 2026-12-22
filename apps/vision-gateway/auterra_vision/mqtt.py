"""Optional Frigate MQTT subscriber (requires paho-mqtt); no AI/VLM calls."""
from __future__ import annotations

import json
import threading

from .service import VisionService


class FrigateMqttSubscriber:
    def __init__(self, service: VisionService, host: str = "127.0.0.1", port: int = 1883, topic: str = "frigate/events", username: str | None = None, password: str | None = None):
        self.service = service
        self.host, self.port, self.topic = host, port, topic
        self.username, self.password = username, password
        self._client = None
        self._thread = None

    def start(self) -> None:
        try:
            import paho.mqtt.client as mqtt
        except Exception:
            raise RuntimeError("paho-mqtt is not installed; install optional extra [mqtt]")
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        if self.username:
            client.username_pw_set(self.username, self.password)
        def on_connect(c, userdata, flags, reason_code, properties):
            if reason_code == 0:
                c.subscribe(self.topic, qos=1)
        def on_message(c, userdata, msg):
            try:
                payload = json.loads(msg.payload.decode("utf-8"))
                self.service.ingest(msg.topic, payload)
            except Exception:
                pass
        client.on_connect = on_connect
        client.on_message = on_message
        client.connect(self.host, self.port, keepalive=30)
        self._client = client
        self._thread = threading.Thread(target=client.loop_forever, name="frigate-mqtt", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if self._client is not None:
            try:
                self._client.disconnect()
            except Exception:
                pass
            self._client = None
