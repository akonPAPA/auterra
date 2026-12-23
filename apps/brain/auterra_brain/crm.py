"""CRM leads, clients, deals and conversion funnel with optimistic concurrency and audit."""
from __future__ import annotations

from datetime import datetime
from typing import Callable

from .audit import AuditService
from .db import Database
from .errors import Conflict, NotFound, ValidationFailure
from .security import AuthContext
from .util import new_id, now_utc, to_iso

LEAD_TRANSITIONS = {"NEW": {"CONTACTED", "DISQUALIFIED"}, "CONTACTED": {"QUALIFIED", "DISQUALIFIED"}, "QUALIFIED": {"CONVERTED", "DISQUALIFIED"}, "CONVERTED": set(), "DISQUALIFIED": set()}
DEAL_STAGES = {"NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"}
DEAL_TRANSITIONS = {"NEW": {"QUALIFIED", "LOST"}, "QUALIFIED": {"PROPOSAL", "LOST"}, "PROPOSAL": {"NEGOTIATION", "LOST"}, "NEGOTIATION": {"WON", "LOST"}, "WON": set(), "LOST": set()}


class CrmService:
    def __init__(self, db: Database, audit: AuditService | None = None, *, clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.clock = db, audit, clock

    @staticmethod
    def _clean(value, field: str, max_len: int, required: bool = False) -> str:
        text = "" if value is None else str(value).strip()
        if required and not text:
            raise ValidationFailure(f"{field} is required")
        if len(text) > max_len:
            raise ValidationFailure(f"{field} is too long")
        return text

    def _audit(self, ctx: AuthContext, action: str, resource_type: str, resource_id: str, detail: dict | None = None) -> None:
        if self.audit is not None:
            self.audit.append(ctx.principal.tenant_id, ctx.principal.id, action, "SUCCESS", resource_type=resource_type, resource_id=resource_id, detail=detail or {})

    def create_lead(self, ctx: AuthContext, *, name: str, contact: str = "", source: str = "manual", notes: str = "") -> dict:
        ctx.require("crm.write")
        name = self._clean(name, "name", 300, required=True); contact = self._clean(contact, "contact", 500); source = self._clean(source or "manual", "source", 100); notes = self._clean(notes, "notes", 20000)
        now = to_iso(self.clock()); item_id = new_id("lead")
        with self.db.tx() as conn:
            conn.execute("INSERT INTO crm_leads (id,tenant_id,owner_id,name,contact,source,notes,status,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", (item_id, ctx.principal.tenant_id, ctx.principal.id, name, contact, source, notes, "NEW", 1, now, now))
            item = dict(conn.execute("SELECT * FROM crm_leads WHERE id=?", (item_id,)).fetchone())
        self._audit(ctx, "crm.lead.create", "crm_lead", item_id)
        return item

    def list_leads(self, ctx: AuthContext, *, status: str | None = None) -> list[dict]:
        ctx.require("crm.read")
        if status and status not in LEAD_TRANSITIONS:
            raise ValidationFailure("invalid lead status")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM crm_leads WHERE tenant_id=? AND status=? ORDER BY created_at DESC", (ctx.principal.tenant_id, status)).fetchall() if status else conn.execute("SELECT * FROM crm_leads WHERE tenant_id=? ORDER BY created_at DESC", (ctx.principal.tenant_id,)).fetchall()
        return [dict(r) for r in rows]

    def get_lead(self, ctx: AuthContext, lead_id: str) -> dict:
        ctx.require("crm.read")
        with self.db.read() as conn: row = conn.execute("SELECT * FROM crm_leads WHERE id=?", (lead_id,)).fetchone()
        if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise NotFound("Lead not found")
        return dict(row)

    def update_lead(self, ctx: AuthContext, lead_id: str, target: str, expected_version: int, *, notes: str | None = None) -> dict:
        ctx.require("crm.write")
        if target not in LEAD_TRANSITIONS: raise ValidationFailure("invalid lead status")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM crm_leads WHERE id=?", (lead_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise NotFound("Lead not found")
            if int(row["version"]) != int(expected_version): raise Conflict("Lead version conflict")
            if target not in LEAD_TRANSITIONS.get(row["status"], set()): raise Conflict(f"Lead transition {row['status']} -> {target} is not allowed")
            new_notes = self._clean(notes, "notes", 20000) if notes is not None else row["notes"]
            cur = conn.execute("UPDATE crm_leads SET status=?, notes=?, version=version+1, updated_at=? WHERE id=? AND version=?", (target, new_notes, now, lead_id, expected_version))
            if cur.rowcount != 1: raise Conflict("Lead version conflict")
            item = dict(conn.execute("SELECT * FROM crm_leads WHERE id=?", (lead_id,)).fetchone())
        self._audit(ctx, "crm.lead.status", "crm_lead", lead_id, {"status": target})
        return item

    def convert_lead(self, ctx: AuthContext, lead_id: str, expected_version: int, *, client_name: str | None = None, contact: str | None = None, notes: str | None = None) -> dict:
        ctx.require("crm.write"); now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM crm_leads WHERE id=?", (lead_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise NotFound("Lead not found")
            if int(row["version"]) != int(expected_version): raise Conflict("Lead version conflict")
            if row["status"] != "QUALIFIED": raise Conflict("Only QUALIFIED lead can be converted")
            cur = conn.execute("UPDATE crm_leads SET status='CONVERTED', version=version+1, updated_at=? WHERE id=? AND version=?", (now, lead_id, expected_version))
            if cur.rowcount != 1: raise Conflict("Lead version conflict")
            client_id = new_id("client")
            cname = self._clean(client_name if client_name is not None else row["name"], "client_name", 300, required=True)
            ccontact = self._clean(contact if contact is not None else row["contact"], "contact", 500)
            cnotes = self._clean(notes if notes is not None else row["notes"], "notes", 20000)
            conn.execute("INSERT INTO crm_clients (id,tenant_id,owner_id,name,contact,notes,status,converted_from_lead_id,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", (client_id, ctx.principal.tenant_id, ctx.principal.id, cname, ccontact, cnotes, "ACTIVE", lead_id, 1, now, now))
            result = {"lead": dict(conn.execute("SELECT * FROM crm_leads WHERE id=?", (lead_id,)).fetchone()), "client": dict(conn.execute("SELECT * FROM crm_clients WHERE id=?", (client_id,)).fetchone())}
        self._audit(ctx, "crm.lead.convert", "crm_lead", lead_id, {"client_id": client_id})
        return result

    def create_client(self, ctx: AuthContext, *, name: str, contact: str = "", notes: str = "") -> dict:
        ctx.require("crm.write")
        name = self._clean(name, "name", 300, required=True); contact = self._clean(contact, "contact", 500); notes = self._clean(notes, "notes", 20000)
        now = to_iso(self.clock()); item_id = new_id("client")
        with self.db.tx() as conn:
            conn.execute("INSERT INTO crm_clients (id,tenant_id,owner_id,name,contact,notes,status,converted_from_lead_id,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", (item_id, ctx.principal.tenant_id, ctx.principal.id, name, contact, notes, "ACTIVE", None, 1, now, now))
            item = dict(conn.execute("SELECT * FROM crm_clients WHERE id=?", (item_id,)).fetchone())
        self._audit(ctx, "crm.client.create", "crm_client", item_id)
        return item

    def list_clients(self, ctx: AuthContext) -> list[dict]:
        ctx.require("crm.read")
        with self.db.read() as conn: rows = conn.execute("SELECT * FROM crm_clients WHERE tenant_id=? ORDER BY created_at DESC", (ctx.principal.tenant_id,)).fetchall()
        return [dict(r) for r in rows]

    def update_client_status(self, ctx: AuthContext, client_id: str, target: str, expected_version: int) -> dict:
        ctx.require("crm.write")
        if target not in {"ACTIVE", "INACTIVE"}: raise ValidationFailure("invalid client status")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM crm_clients WHERE id=?", (client_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise NotFound("Client not found")
            if int(row["version"]) != int(expected_version): raise Conflict("Client version conflict")
            cur = conn.execute("UPDATE crm_clients SET status=?, version=version+1, updated_at=? WHERE id=? AND version=?", (target, now, client_id, expected_version))
            if cur.rowcount != 1: raise Conflict("Client version conflict")
            item = dict(conn.execute("SELECT * FROM crm_clients WHERE id=?", (client_id,)).fetchone())
        self._audit(ctx, "crm.client.status", "crm_client", client_id, {"status": target})
        return item

    def create_deal(self, ctx: AuthContext, *, title: str, amount_minor: int = 0, currency: str = "KZT", lead_id: str | None = None, client_id: str | None = None, notes: str = "") -> dict:
        ctx.require("crm.write")
        title = self._clean(title, "title", 300, required=True); notes = self._clean(notes, "notes", 20000)
        if int(amount_minor) < 0: raise ValidationFailure("amount_minor must be >= 0")
        currency = (self._clean(currency or "KZT", "currency", 3, required=True)).upper()
        if len(currency) != 3 or not currency.isalpha(): raise ValidationFailure("currency must be a 3-letter code")
        now = to_iso(self.clock()); item_id = new_id("deal")
        with self.db.tx() as conn:
            for table, ref in (("crm_leads", lead_id), ("crm_clients", client_id)):
                if ref is not None:
                    row = conn.execute(f"SELECT tenant_id FROM {table} WHERE id=?", (ref,)).fetchone()
                    if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise ValidationFailure(f"invalid {table} reference")
            conn.execute("INSERT INTO crm_deals (id,tenant_id,owner_id,lead_id,client_id,title,amount_minor,currency,stage,notes,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (item_id, ctx.principal.tenant_id, ctx.principal.id, lead_id, client_id, title, int(amount_minor), currency, "NEW", notes, 1, now, now))
            item = dict(conn.execute("SELECT * FROM crm_deals WHERE id=?", (item_id,)).fetchone())
        self._audit(ctx, "crm.deal.create", "crm_deal", item_id, {"amount_minor": int(amount_minor), "currency": currency})
        return item

    def list_deals(self, ctx: AuthContext) -> list[dict]:
        ctx.require("crm.read")
        with self.db.read() as conn: rows = conn.execute("SELECT * FROM crm_deals WHERE tenant_id=? ORDER BY created_at DESC", (ctx.principal.tenant_id,)).fetchall()
        return [dict(r) for r in rows]

    def update_deal_stage(self, ctx: AuthContext, deal_id: str, target: str, expected_version: int) -> dict:
        ctx.require("crm.write")
        if target not in DEAL_STAGES: raise ValidationFailure("invalid deal stage")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM crm_deals WHERE id=?", (deal_id,)).fetchone()
            if row is None or row["tenant_id"] != ctx.principal.tenant_id: raise NotFound("Deal not found")
            if int(row["version"]) != int(expected_version): raise Conflict("Deal version conflict")
            if target not in DEAL_TRANSITIONS.get(row["stage"], set()): raise Conflict(f"Deal transition {row['stage']} -> {target} is not allowed")
            cur = conn.execute("UPDATE crm_deals SET stage=?, version=version+1, updated_at=? WHERE id=? AND version=?", (target, now, deal_id, expected_version))
            if cur.rowcount != 1: raise Conflict("Deal version conflict")
            item = dict(conn.execute("SELECT * FROM crm_deals WHERE id=?", (deal_id,)).fetchone())
        self._audit(ctx, "crm.deal.stage", "crm_deal", deal_id, {"stage": target})
        return item
