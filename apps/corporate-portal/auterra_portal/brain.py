"""Thin server-side Brain API client; the browser never receives access tokens."""
from __future__ import annotations

import httpx


class BrainClient:
    def __init__(self, base_url: str, *, transport: httpx.BaseTransport | None = None, timeout: float = 60.0):
        self._client = httpx.Client(base_url=base_url.rstrip("/"), transport=transport, timeout=timeout)

    def request(self, method: str, path: str, access_token: str | None = None, json: dict | None = None) -> tuple[int, dict | str]:
        headers = {"Accept": "application/json"}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        try:
            response = self._client.request(method, path, headers=headers, json=json)
        except httpx.HTTPError:
            return 503, {"error": {"code": "BRAIN_UNAVAILABLE", "message": "Brain service unavailable"}}
        try:
            return response.status_code, response.json()
        except ValueError:
            return response.status_code, response.text

    def request_bytes(self, method: str, path: str, access_token: str | None = None) -> tuple[int, dict, bytes]:
        headers = {}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        try:
            response = self._client.request(method, path, headers=headers)
        except httpx.HTTPError:
            return 503, {}, b""
        return response.status_code, {k.lower(): v for k, v in response.headers.items()}, response.content

    def close(self) -> None:
        self._client.close()
