"""Automation mode contracts with explicit consequence acknowledgement and audit.

Modes are tenant-wide/per-scope configuration contracts. This module records
the human acknowledgement and versioned state; action-policy modules consult
these settings. A more autonomous mode cannot be enabled silently.
"""
from __future__ import annotations

from datetime import datetime
import json
from typing import Callable

from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .security import AuthContext
from .util import canonical_json, new_id, now_utc, to_iso

MODE_CATALOG = {
    "REVIEW": {
        "title": "Human review (fail-closed baseline)",
        "risk": "LOWEST_AUTONOMY",
        "acknowledgement_required": False,
        "consequences": [
            "Agents prepare suggestions only; A2/A3 effects require human approval.",
            "No automatic AI approval of higher-risk actions.",
        ],
    },
    "AI_REVIEW": {
        "title": "AI review of routine pre-approved actions",
        "risk": "HIGHER_AUTONOMY",
        "acknowledgement_required": True,
        "consequences": [
            "AI reviewer may approve only pre-approved A1/A2 actions within signed bounds; A3 still needs humans.",
            "Human managers may not see every routine decision in real time; audit/reconciliation and sample review are mandatory.",
            "Reckless use can cause wrong business actions or financial loss; switch back to REVIEW immediately on anomalies.",
        ],
        "warning_ids": ["AI_REVIEW_AUTONOMY", "AI_REVIEW_SAMPLE_AUDIT", "AI_REVIEW_ANOMALY_ROLLBACK"],
    },
    "FULL_SECURITY": {
        "title": "Full security controls",
        "risk": "HIGHEST_CONTROLS",
        "acknowledgement_required": True,
        "consequences": [
            "Autonomous AI execution is disabled; step-up and independent four-eyes are required more often.",
            "Employees should expect more approval friction and possible service limits; this is intentional.",
        ],
        "warning_ids": ["FULL_SECURITY_AI_DISABLED", "FULL_SECURITY_APPROVAL_FRICTION"],
    },
}


class AutomationService:
    def __init__(self, db: Database, *, clock: Callable[[], datetime] = now_utc):
        self.db = db
        self.clock = clock

    @staticmethod
    def modes() -> list[dict]:
        return [{"id": k, **v} for k, v in MODE_CATALOG.items()]

    def get(self, ctx: AuthContext, scope_key: str = "default") -> dict:
        ctx.require("brain.automation.read")
        if not scope_key or len(scope_key) > 128:
            raise ValidationFailure("invalid scope_key")
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM automation_settings WHERE tenant_id=? AND scope_key=?", (ctx.principal.tenant_id, scope_key)).fetchone()
        if row is None:
            return {"tenant_id": ctx.principal.tenant_id, "scope_key": scope_key, "mode": "REVIEW", "version": 0, "implicit_default": True}
        result = dict(row)
        result["implicit_default"] = False
        result["consequences"] = MODE_CATALOG[result["mode"]]["consequences"]
        return result

    def set_mode(self, ctx: AuthContext, target: str, expected_version: int, acknowledgements: list[str] | None, reason: str, scope_key: str = "default") -> dict:
        ctx.require("brain.automation.manage")
        if target not in MODE_CATALOG:
            raise ValidationFailure("unknown automation mode")
        if expected_version < 0 or not reason or not reason.strip():
            raise ValidationFailure("expected_version>=0 and non-empty reason are required")
        if not scope_key or len(scope_key) > 128:
            raise ValidationFailure("invalid scope_key")
        spec = MODE_CATALOG[target]
        accepted = list(acknowledgements or [])
        if spec["acknowledgement_required"]:
            # A higher-autonomy/strict-mode switch must acknowledge the exact warning set.
            missing = [wid for wid in spec["warning_ids"] if wid not in accepted]
            if missing:
                raise ValidationFailure("Mode requires explicit acknowledgement of consequences", details={"missing_warning_ids": missing, "consequences": spec["consequences"]})
        if target == "AI_REVIEW":
            ctx.require_step_up("brain.automation.manage")
        now = self.clock()
        with self.db.tx() as conn:
            current = conn.execute("SELECT * FROM automation_settings WHERE tenant_id=? AND scope_key=?", (ctx.principal.tenant_id, scope_key)).fetchone()
            current_version = current["version"] if current else 0
            current_mode = current["mode"] if current else "REVIEW"
            if current_version != expected_version:
                raise Conflict("Automation setting version is stale")
            if current_mode == target:
                raise Conflict("Automation mode is already active")
            version = current_version + 1
            ts = to_iso(now)
            if current:
                conn.execute("UPDATE automation_settings SET mode=?, version=?, updated_by=?, reason=?, updated_at=? WHERE tenant_id=? AND scope_key=? AND version=?", (target, version, ctx.principal.id, reason.strip(), ts, ctx.principal.tenant_id, scope_key, expected_version))
            else:
                conn.execute("INSERT INTO automation_settings (tenant_id,scope_key,mode,version,updated_by,reason,updated_at) VALUES (?,?,?,?,?,?,?)", (ctx.principal.tenant_id, scope_key, target, version, ctx.principal.id, reason.strip(), ts))
            conn.execute("INSERT INTO automation_events (tenant_id,scope_key,actor_id,from_mode,to_mode,version,acknowledged_json,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?)", (ctx.principal.tenant_id, scope_key, ctx.principal.id, current_mode if current else None, target, version, canonical_json(accepted), reason.strip(), ts))
            row = conn.execute("SELECT * FROM automation_settings WHERE tenant_id=? AND scope_key=?", (ctx.principal.tenant_id, scope_key)).fetchone()
            result = dict(row)
            result["implicit_default"] = False
            result["acknowledged_warning_ids"] = accepted
            result["consequences"] = spec["consequences"]
            return result

    def events(self, ctx: AuthContext, scope_key: str = "default") -> list[dict]:
        ctx.require("brain.automation.read")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM automation_events WHERE tenant_id=? AND scope_key=? ORDER BY id", (ctx.principal.tenant_id, scope_key)).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["acknowledged_warning_ids"] = json.loads(item.pop("acknowledged_json"))
            result.append(item)
        return result
