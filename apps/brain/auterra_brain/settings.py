"""Per-user UI preferences and organization settings (typed, validated, optimistically versioned)."""
from __future__ import annotations

from datetime import datetime
import json
import re
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .audit import AuditService
from .db import Database
from .errors import Conflict, ValidationFailure
from .security import AuthContext
from .util import canonical_json, now_utc, to_iso

DEFAULT_PREFERENCES: dict[str, Any] = {
    "theme": "system", "density": "comfortable", "start_page": "/", "sidebar_collapsed": False,
    "accent_color": "#ea580c", "radius": "soft", "font_size": 14,
    "content_width": "wide", "background": "plain",
    "notifications": {"tasks": True, "approvals": True, "automation_failures": True, "agent_replies": True},
}
DEFAULT_TENANT: dict[str, Any] = {
    "company_name": "", "timezone": "Asia/Almaty", "currency": "KZT", "locale": "ru-RU",
    "work_days": [1, 2, 3, 4, 5], "work_hours": {"start": "09:00", "end": "18:00"}, "task_default_due_days": 3,
}
_START_PAGES = {"/", "/tasks", "/agents", "/documents", "/automation", "/approvals", "/memory"}
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def _merge(base: dict, patch: dict) -> dict:
    out = dict(base)
    for key, value in patch.items():
        out[key] = _merge(base[key], value) if isinstance(base.get(key), dict) and isinstance(value, dict) else value
    return out


def _check_preferences(p: dict) -> None:
    if p["theme"] not in ("light", "dark", "system") or p["density"] not in ("comfortable", "compact"):
        raise ValidationFailure("invalid theme or density")
    if p["start_page"] not in _START_PAGES or not isinstance(p["sidebar_collapsed"], bool):
        raise ValidationFailure("invalid start_page or sidebar_collapsed")
    if not isinstance(p["accent_color"], str) or not _HEX_COLOR.match(p["accent_color"]):
        raise ValidationFailure("accent_color must be a #RRGGBB color")
    if p["radius"] not in ("sharp", "soft", "round"):
        raise ValidationFailure("invalid radius")
    if isinstance(p["font_size"], bool) or not isinstance(p["font_size"], int) or not 12 <= p["font_size"] <= 18:
        raise ValidationFailure("font_size must be an integer in 12..18")
    if p["content_width"] not in ("narrow", "wide", "full"):
        raise ValidationFailure("invalid content_width")
    if p["background"] not in ("plain", "tint", "grid"):
        raise ValidationFailure("invalid background")
    n = p["notifications"]
    if not isinstance(n, dict) or set(n) != set(DEFAULT_PREFERENCES["notifications"]) or not all(isinstance(v, bool) for v in n.values()):
        raise ValidationFailure("invalid notifications")


def _check_tenant(s: dict) -> None:
    if not isinstance(s["company_name"], str) or len(s["company_name"].strip()) > 120:
        raise ValidationFailure("company_name must be at most 120 chars")
    try:
        ZoneInfo(str(s["timezone"]))
    except (ZoneInfoNotFoundError, ValueError):
        raise ValidationFailure("Unknown timezone") from None
    if not isinstance(s["currency"], str) or not re.match(r"^[A-Z]{3}$", s["currency"]):
        raise ValidationFailure("currency must be ISO-4217")
    if s["locale"] not in ("ru-RU", "kk-KZ", "en-US"):
        raise ValidationFailure("Unsupported locale")
    days = s["work_days"]
    if not isinstance(days, list) or not days or len(set(days)) != len(days) or not all(isinstance(d, int) and 1 <= d <= 7 for d in days):
        raise ValidationFailure("work_days must be distinct ISO weekdays 1..7")
    hours = s["work_hours"]
    if not isinstance(hours, dict) or set(hours) != {"start", "end"} or not all(isinstance(v, str) and _HHMM.match(v) for v in hours.values()) or hours["start"] >= hours["end"]:
        raise ValidationFailure("work_hours must be HH:MM with start before end")
    if not isinstance(s["task_default_due_days"], int) or isinstance(s["task_default_due_days"], bool) or not 0 <= s["task_default_due_days"] <= 90:
        raise ValidationFailure("task_default_due_days must be 0..90")


class SettingsService:
    def __init__(self, db: Database, audit: AuditService, *, clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.clock = db, audit, clock

    @staticmethod
    def _apply(row, defaults: dict, patch: dict, expected_version: int | None, check: Callable[[dict], None]) -> tuple[dict, int]:
        unknown = set(patch) - set(defaults)
        if unknown:
            raise ValidationFailure("Unknown settings", details={"fields": sorted(unknown)})
        current, version = (_merge(defaults, json.loads(row["settings_json"])), row["version"]) if row else (dict(defaults), 0)
        if expected_version is not None and expected_version != version:
            raise Conflict("Settings were changed elsewhere; reload and retry")
        merged = _merge(current, patch)
        check(merged)
        return merged, version

    def preferences(self, ctx: AuthContext) -> dict:
        ctx.require("brain.run")
        with self.db.read() as conn:
            row = conn.execute("SELECT settings_json, version, updated_at FROM user_preferences WHERE tenant_id=? AND user_id=?", (ctx.principal.tenant_id, ctx.principal.id)).fetchone()
        if row is None:
            return {**DEFAULT_PREFERENCES, "version": 0, "updated_at": None}
        return {**_merge(DEFAULT_PREFERENCES, json.loads(row["settings_json"])), "version": row["version"], "updated_at": row["updated_at"]}

    def update_preferences(self, ctx: AuthContext, patch: dict, expected_version: int | None) -> dict:
        ctx.require("brain.run")
        if isinstance(patch.get("accent_color"), str):
            patch = {**patch, "accent_color": patch["accent_color"].lower()}
        p, now = ctx.principal, to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT settings_json, version FROM user_preferences WHERE tenant_id=? AND user_id=?", (p.tenant_id, p.id)).fetchone()
            merged, version = self._apply(row, DEFAULT_PREFERENCES, patch, expected_version, _check_preferences)
            if row:
                if conn.execute("UPDATE user_preferences SET settings_json=?, version=version+1, updated_at=? WHERE tenant_id=? AND user_id=? AND version=?", (canonical_json(merged), now, p.tenant_id, p.id, version)).rowcount != 1:
                    raise Conflict("Settings were changed concurrently")
            else:
                conn.execute("INSERT INTO user_preferences (tenant_id,user_id,settings_json,version,updated_at) VALUES (?,?,?,?,?)", (p.tenant_id, p.id, canonical_json(merged), 1, now))
        return {**merged, "version": version + 1, "updated_at": now}

    def tenant(self, ctx: AuthContext) -> dict:
        ctx.require("brain.run")
        with self.db.read() as conn:
            row = conn.execute("SELECT settings_json, version, updated_at FROM tenant_settings WHERE tenant_id=?", (ctx.principal.tenant_id,)).fetchone()
        if row is None:
            return {**DEFAULT_TENANT, "version": 0, "updated_at": None, "can_edit": ctx.principal.has("brain.admin")}
        return {**_merge(DEFAULT_TENANT, json.loads(row["settings_json"])), "version": row["version"], "updated_at": row["updated_at"], "can_edit": ctx.principal.has("brain.admin")}

    def update_tenant(self, ctx: AuthContext, patch: dict, expected_version: int) -> dict:
        ctx.require("brain.admin")
        p, now = ctx.principal, to_iso(self.clock())
        if isinstance(patch.get("company_name"), str):
            patch = {**patch, "company_name": patch["company_name"].strip()}
        with self.db.tx() as conn:
            row = conn.execute("SELECT settings_json, version FROM tenant_settings WHERE tenant_id=?", (p.tenant_id,)).fetchone()
            merged, version = self._apply(row, DEFAULT_TENANT, patch, expected_version, _check_tenant)
            if row:
                if conn.execute("UPDATE tenant_settings SET settings_json=?, version=version+1, updated_by=?, updated_at=? WHERE tenant_id=? AND version=?", (canonical_json(merged), p.id, now, p.tenant_id, version)).rowcount != 1:
                    raise Conflict("Settings were changed concurrently")
            else:
                conn.execute("INSERT INTO tenant_settings (tenant_id,settings_json,version,updated_by,updated_at) VALUES (?,?,?,?,?)", (p.tenant_id, canonical_json(merged), 1, p.id, now))
        self.audit.append(p.tenant_id, p.id, "settings.tenant.updated", "SUCCESS", resource_type="tenant_settings", resource_id=p.tenant_id, detail={"fields": sorted(patch)})
        return {**merged, "version": version + 1, "updated_at": now, "can_edit": True}
