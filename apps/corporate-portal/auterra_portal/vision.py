"""Server-side Vision Gateway client; token never reaches the browser."""
from __future__ import annotations

import httpx


class VisionClient:
    def __init__(self, base_url: str, token: str, *, transport: httpx.BaseTransport | None = None, timeout: float = 10.0):
        self._client = httpx.Client(base_url=base_url.rstrip("/"), headers={"Authorization": f"Bearer {token}"}, timeout=timeout, transport=transport)

    def list_events(self) -> tuple[int, dict | str]:
        try:
            response = self._client.get("/v1/events", params={"limit": 50})
            try:
                return response.status_code, response.json()
            except ValueError:
                return response.status_code, response.text
        except httpx.HTTPError:
            return 503, {"error": {"code": "VISION_UNAVAILABLE", "message": "Vision Gateway unavailable"}}
