"""Server-side n8n owner login used by the Studio proxy (the browser never sees n8n credentials)."""
from __future__ import annotations

import json
from pathlib import Path

import httpx


class N8nLoginError(RuntimeError):
    pass


class N8nLauncher:
    """Server-side n8n owner login used only to hand the native UI a session cookie after Portal auth."""

    def __init__(self, *, base_url: str = "http://127.0.0.1:5678", credentials_file: str | Path, transport: httpx.BaseTransport | None = None, timeout: float = 10.0):
        self.base_url = base_url.rstrip("/")
        self.credentials_file = Path(credentials_file)
        self.transport = transport
        self.timeout = timeout

    def login_cookies(self) -> dict[str, str]:
        if not self.credentials_file.is_file():
            raise N8nLoginError("n8n owner credentials are not configured")
        try:
            creds = json.loads(self.credentials_file.read_text(encoding="utf-8"))
            with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                response = client.post(f"{self.base_url}/rest/login", json={"emailOrLdapLoginId": creds["email"], "password": creds["password"]})
            if response.status_code != 200:
                raise N8nLoginError("n8n owner login rejected")
            return {cookie.name: cookie.value for cookie in response.cookies.jar}
        except N8nLoginError:
            raise
        except Exception:
            raise N8nLoginError("n8n native UI login unavailable") from None
