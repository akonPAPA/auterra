"""Immutable verified business events and derived operational/bi overview.

KPI values are derived from append-only facts and authoritative tables; there is
no endpoint to set a KPI directly. Missing business data is null/NO_DATA, never
invented zero revenue or fabricated profit.
"""
from __future__ import annotations

from datetime import datetime
import json
import re
from typing import Callable

from .db import Database
from .errors import Conflict, ValidationFailure
from .security import AuthContext
from .util import canonical_json, from_iso, new_id, now_utc, sha256_json, to_iso

EVENT_RE = re.compile(r"^[a-z][a-z0-9_.-]{1,63}$")
REVENUE_EVENTS = {"order.paid", "sale.confirmed"}
REFUND_EVENTS = {"refund.confirmed", "sale.refunded"}


class AnalyticsService:
    def __init__(self, db: Database, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.clock = clock

    def ingest_event(self, ctx: AuthContext, *, event_id: str, event_type: str, occurred_at: str,
                     amount_minor: int | None = None, currency: str | None = None,
                     dimensions: dict | None = None, source: str = "core") -> dict:
        ctx.require("analytics.write")
        if not isinstance(event_id, str) or not 1 <= len(event_id) <= 128:
            raise ValidationFailure("event_id must be 1..128 chars")
        if not isinstance(event_type, str) or not EVENT_RE.match(event_type):
            raise ValidationFailure("invalid event_type")
        try:
            occurred = from_iso(occurred_at)
        except Exception:
            raise ValidationFailure("occurred_at must be ISO-8601 UTC")
        if (amount_minor is None) != (currency is None):
            raise ValidationFailure("amount_minor and currency must be provided together")
        if amount_minor is not None:
            if not isinstance(amount_minor, int) or isinstance(amount_minor, bool):
                raise ValidationFailure("amount_minor must be an integer of minor units")
            if not isinstance(currency, str) or not re.match(r"^[A-Z]{3}$", currency):
                raise ValidationFailure("currency must be ISO-4217 uppercase")
        dimensions = dimensions or {}
        if not isinstance(dimensions, dict):
            raise ValidationFailure("dimensions must be an object")
        dim_text = canonical_json(dimensions)
        if len(dim_text.encode("utf-8")) > 10_000:
            raise ValidationFailure("dimensions are too large")
        if not isinstance(source, str) or not source.strip() or len(source) > 128:
            raise ValidationFailure("source must be non-empty")
        payload_hash = sha256_json({"event_id": event_id, "event_type": event_type, "occurred_at": to_iso(occurred), "amount_minor": amount_minor, "currency": currency, "dimensions": dimensions, "source": source})
        now = self.clock()
        with self.db.tx() as conn:
            existing = conn.execute("SELECT * FROM metric_events WHERE tenant_id=? AND event_id=?", (ctx.principal.tenant_id, event_id)).fetchone()
            if existing is not None:
                if existing["payload_hash"] != payload_hash:
                    raise Conflict("event_id was already ingested with a different payload")
                result = dict(existing)
                result["duplicate"] = True
                result["dimensions"] = json.loads(result.pop("dimensions_json"))
                return result
            record_id = new_id("evt")
            conn.execute("INSERT INTO metric_events (id,tenant_id,event_id,event_type,occurred_at,amount_minor,currency,dimensions_json,payload_hash,source,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                         (record_id, ctx.principal.tenant_id, event_id, event_type, to_iso(occurred), amount_minor, currency, dim_text, payload_hash, source.strip(), to_iso(now)))
            result = dict(conn.execute("SELECT * FROM metric_events WHERE id=?", (record_id,)).fetchone())
            result["dimensions"] = json.loads(result.pop("dimensions_json"))
            result["duplicate"] = False
            return result

    def _scalar(self, conn, sql: str, params=()) -> int:
        return int(conn.execute(sql, params).fetchone()[0])

    def overview(self, ctx: AuthContext) -> dict:
        ctx.require("analytics.read")
        tenant = ctx.principal.tenant_id
        now = self.clock()
        with self.db.read() as conn:
            operational = {
                "runs_total": self._scalar(conn, "SELECT COUNT(*) FROM runs WHERE tenant_id=?", (tenant,)),
                "runs_succeeded": self._scalar(conn, "SELECT COUNT(*) FROM runs WHERE tenant_id=? AND state='SUCCEEDED'", (tenant,)),
                "runs_failed": self._scalar(conn, "SELECT COUNT(*) FROM runs WHERE tenant_id=? AND state='FAILED'", (tenant,)),
                "runs_waiting_approval": self._scalar(conn, "SELECT COUNT(*) FROM runs WHERE tenant_id=? AND state='WAITING_APPROVAL'", (tenant,)),
                "tasks_open": self._scalar(conn, "SELECT COUNT(*) FROM tasks WHERE tenant_id=? AND status NOT IN ('DONE','CANCELLED')", (tenant,)),
                "tasks_done": self._scalar(conn, "SELECT COUNT(*) FROM tasks WHERE tenant_id=? AND status='DONE'", (tenant,)),
                "tasks_cancelled": self._scalar(conn, "SELECT COUNT(*) FROM tasks WHERE tenant_id=? AND status='CANCELLED'", (tenant,)),
                "conversations": self._scalar(conn, "SELECT COUNT(*) FROM conversations WHERE tenant_id=?", (tenant,)),
                "memory_published": self._scalar(conn, "SELECT COUNT(*) FROM memory_items WHERE tenant_id=? AND status='PUBLISHED'", (tenant,)),
                "documents_published": self._scalar(conn, "SELECT COUNT(*) FROM documents WHERE tenant_id=? AND status='PUBLISHED'", (tenant,)),
                "jobs_queued": self._scalar(conn, "SELECT COUNT(*) FROM jobs WHERE tenant_id=? AND state='QUEUED'", (tenant,)),
                "open_approvals": self._scalar(conn, "SELECT COUNT(*) FROM approvals WHERE tenant_id=? AND state='PENDING'", (tenant,)),
            }
            rows = conn.execute("SELECT event_type,currency,amount_minor FROM metric_events WHERE tenant_id=?", (tenant,)).fetchall()
        revenue: dict[str, int] = {}
        refunds: dict[str, int] = {}
        for row in rows:
            if row["amount_minor"] is None or row["currency"] is None:
                continue
            if row["event_type"] in REVENUE_EVENTS:
                revenue[row["currency"]] = revenue.get(row["currency"], 0) + int(row["amount_minor"])
            elif row["event_type"] in REFUND_EVENTS:
                refunds[row["currency"]] = refunds.get(row["currency"], 0) + abs(int(row["amount_minor"]))
        net = {cur: revenue.get(cur, 0) - refunds.get(cur, 0) for cur in sorted(set(revenue) | set(refunds))}
        has_business = bool(rows)
        return {
            "generated_at": to_iso(now), "tenant_id": tenant,
            "operational": operational,
            "business": {
                "revenue_by_currency_minor": {"status": "OK" if revenue else "NO_DATA", "value": revenue if revenue else None, "definition": "sum of verified order.paid/sale.confirmed events"},
                "refunds_by_currency_minor": {"status": "OK" if refunds else "NO_DATA", "value": refunds if refunds else None, "definition": "absolute sum of verified refund.confirmed/sale.refunded events"},
                "net_by_currency_minor": {"status": "OK" if net else "NO_DATA", "value": net if net else None, "definition": "revenue minus refunds; never an accounting P&L"},
                "events_recorded": {"status": "OK" if has_business else "NO_DATA", "value": len(rows)},
            },
            "notice": "Business metrics are NO_DATA when no verified events exist (e.g. 1C/commerce adapter not connected). Operational counts are derived from Brain tables. This is not a statutory accounting report.",
        }
