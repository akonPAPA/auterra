"""Read-only n8n execution monitor backed by n8n's PostgreSQL database."""
from __future__ import annotations

import json
from pathlib import Path

import httpx
import psycopg
from psycopg.rows import dict_row


class N8nMonitorError(RuntimeError):
    pass


class N8nMonitor:
    def __init__(self, dsn: str, *, connect_timeout: int = 3):
        self.dsn = dsn
        self.connect_timeout = connect_timeout

    def snapshot(self, limit: int = 25) -> dict:
        limit = max(1, min(int(limit), 100))
        try:
            with psycopg.connect(self.dsn, connect_timeout=self.connect_timeout, row_factory=dict_row) as conn:
                conn.execute("SET TRANSACTION READ ONLY")
                executions = conn.execute('SELECT id,status,mode,"workflowId" AS workflow_id,"startedAt" AS started_at,"stoppedAt" AS stopped_at FROM execution_entity ORDER BY id DESC LIMIT %s', (limit,)).fetchall()
                workflows = conn.execute("SELECT id,name,active FROM workflow_entity ORDER BY id DESC LIMIT %s", (limit,)).fetchall()
            return {"executions": [dict(r) for r in executions], "workflows": [dict(r) for r in workflows]}
        except Exception:
            raise N8nMonitorError("n8n database unavailable") from None


class N8nLauncher:
    """Server-side n8n owner login used only to hand the native UI a session cookie after Portal auth."""

    def __init__(self, *, base_url: str = "http://127.0.0.1:5678", credentials_file: str | Path, transport: httpx.BaseTransport | None = None, timeout: float = 10.0):
        self.base_url = base_url.rstrip("/")
        self.credentials_file = Path(credentials_file)
        self.transport = transport
        self.timeout = timeout

    def login_cookies(self) -> dict[str, str]:
        if not self.credentials_file.is_file():
            raise N8nMonitorError("n8n owner credentials are not configured")
        try:
            creds = json.loads(self.credentials_file.read_text(encoding="utf-8"))
            with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                response = client.post(f"{self.base_url}/rest/login", json={"emailOrLdapLoginId": creds["email"], "password": creds["password"]})
            if response.status_code != 200:
                raise N8nMonitorError("n8n owner login rejected")
            return {cookie.name: cookie.value for cookie in response.cookies.jar}
        except N8nMonitorError:
            raise
        except Exception:
            raise N8nMonitorError("n8n native UI login unavailable") from None
