"""Append-only hash-chained audit trail (per tenant), DB-enforced immutable."""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import ValidationFailure
from .pagination import clamp_limit, decode_cursor, page
from .security import AuthContext
from .util import canonical_json, now_utc, sha256_text, to_iso

GENESIS = "0" * 64


class AuditService:
    def __init__(self, db: Database, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.clock = clock

    def append(self, tenant_id: str, actor_id: str, action: str, outcome: str, *, resource_type: str | None = None,
               resource_id: str | None = None, detail: dict | None = None) -> dict:
        if not tenant_id or not actor_id or not action or not outcome:
            raise ValidationFailure("audit fields tenant/actor/action/outcome are required")
        now = self.clock()
        created = to_iso(now)
        detail_json = canonical_json(detail or {})
        body = {"tenant_id": tenant_id, "actor_id": actor_id, "action": action, "resource_type": resource_type,
                "resource_id": resource_id, "outcome": outcome, "detail_hash": sha256_text(detail_json), "created_at": created}
        with self.db.tx() as conn:
            prev = conn.execute("SELECT entry_hash FROM audit_log WHERE tenant_id=? ORDER BY id DESC LIMIT 1", (tenant_id,)).fetchone()
            prev_hash = prev["entry_hash"] if prev else GENESIS
            entry_hash = sha256_text(prev_hash + "|" + canonical_json(body))
            conn.execute("INSERT INTO audit_log (tenant_id,actor_id,action,resource_type,resource_id,outcome,detail_json,prev_hash,entry_hash,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                               (tenant_id, actor_id, action, resource_type, resource_id, outcome, detail_json, prev_hash, entry_hash, created))
            row = conn.execute("SELECT * FROM audit_log WHERE tenant_id=? AND entry_hash=? ORDER BY id DESC LIMIT 1", (tenant_id, entry_hash)).fetchone()
            item = dict(row)
            item["detail"] = json.loads(item.pop("detail_json"))
            return item

    def list(self, ctx: AuthContext, *, limit: int = 100) -> list[dict]:
        ctx.require("audit.read")
        limit = max(1, min(int(limit), 500))
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM audit_log WHERE tenant_id=? ORDER BY id DESC LIMIT ?", (ctx.principal.tenant_id, limit)).fetchall()
        return [self._item(row) for row in rows]

    def page_events(self, ctx: AuthContext, *, limit: int | None = None, cursor: str | None = None) -> dict:
        ctx.require("audit.read")
        size = clamp_limit(limit)
        before = decode_cursor(cursor, 1, (int,))
        sql, params = "SELECT * FROM audit_log WHERE tenant_id=?", [ctx.principal.tenant_id]
        if before:
            sql += " AND id<?"
            params.append(before[0])
        with self.db.read() as conn:
            rows = conn.execute(sql + " ORDER BY id DESC LIMIT ?", (*params, size + 1)).fetchall()
        return page([self._item(r) for r in rows], size, lambda a: (a["id"],))

    @staticmethod
    def _item(row) -> dict:
        item = dict(row)
        item["detail"] = json.loads(item.pop("detail_json"))
        return item

    def verify_chain(self, tenant_id: str) -> bool:
        prev = GENESIS
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM audit_log WHERE tenant_id=? ORDER BY id ASC", (tenant_id,)).fetchall()
        for row in rows:
            body = {"tenant_id": row["tenant_id"], "actor_id": row["actor_id"], "action": row["action"], "resource_type": row["resource_type"],
                    "resource_id": row["resource_id"], "outcome": row["outcome"], "detail_hash": sha256_text(row["detail_json"]), "created_at": row["created_at"]}
            if row["prev_hash"] != prev or row["entry_hash"] != sha256_text(prev + "|" + canonical_json(body)):
                return False
            prev = row["entry_hash"]
        return True

    def last_hash(self, tenant_id: str) -> str:
        with self.db.read() as conn:
            row = conn.execute("SELECT entry_hash FROM audit_log WHERE tenant_id=? ORDER BY id DESC LIMIT 1", (tenant_id,)).fetchone()
        return row["entry_hash"] if row else GENESIS
