"""Read-only n8n execution monitor backed by n8n's PostgreSQL database."""
from __future__ import annotations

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
