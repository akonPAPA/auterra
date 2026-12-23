"""AUTERRA-owned encrypted automation variables and external secrets.

Secrets are encrypted at rest with Fernet and never logged or returned by list APIs.
n8n Enterprise licensing is not touched; these variables are consumed through AUTERRA.
"""
from __future__ import annotations

import os
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import Callable

from .audit import AuditService
from .db import Database
from .errors import Conflict, NotFound, Unavailable, ValidationFailure
from .security import AuthContext
from .util import new_id, now_utc, to_iso

_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,119}$")


class StudioSecretsService:
    def __init__(self, db: Database, audit: AuditService, *, clock: Callable[[], datetime] = now_utc):
        self.db, self.audit, self.clock = db, audit, clock
        self._box = None
        self._lock = threading.Lock()

    def _fernet(self):
        if self._box is not None:
            return self._box
        with self._lock:
            if self._box is not None:
                return self._box
            try:
                from cryptography.fernet import Fernet
            except Exception:
                raise Unavailable("Secret encryption is not available") from None
            raw = os.environ.get("AUTERRA_STUDIO_SECRETS_KEY")
            path = Path(os.environ.get("AUTERRA_STUDIO_SECRETS_KEY_FILE") or
                        ("/etc/auterra/secrets.key" if self.db.dsn else Path(self.db.path).parent / "studio-secrets.key"))
            if not raw:
                try:
                    if path.exists():
                        raw = path.read_text(encoding="utf-8").strip()
                    elif not self.db.dsn:
                        path.parent.mkdir(parents=True, exist_ok=True)
                        raw = Fernet.generate_key().decode("ascii")
                        path.write_text(raw + "\n", encoding="utf-8")
                        try:
                            os.chmod(path, 0o600)
                        except OSError:
                            pass
                except OSError:
                    raw = None
            if not raw:
                raise Unavailable("Studio secrets encryption key is not configured")
            try:
                self._box = Fernet(raw.encode("ascii"))
            except Exception:
                raise Unavailable("Studio secrets encryption key is invalid") from None
            return self._box

    @staticmethod
    def _tenant(ctx: AuthContext) -> str:
        return ctx.principal.tenant_id

    @staticmethod
    def _validate_key(key: str) -> str:
        clean = (key or "").strip()
        if not _KEY_RE.match(clean):
            raise ValidationFailure("Variable key must start with a letter/underscore and contain only letters, digits, dot, dash or underscore")
        return clean

    @staticmethod
    def _meta(row) -> dict:
        return {"id": row["id"], "key": row["key"], "description": row["description"], "version": row["key_version"],
                "scope": row["scope"], "created_by": row["created_by"], "updated_by": row["updated_by"],
                "updated_at": row["updated_at"], "masked": True}

    def _row(self, ctx: AuthContext, key: str):
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM automation_variables WHERE tenant_id=? AND key=?", (self._tenant(ctx), key)).fetchone()
        if row is None:
            raise NotFound("Variable not found")
        return row

    def list_variables(self, ctx: AuthContext) -> dict:
        ctx.require("automation.manage")
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM automation_variables WHERE tenant_id=? ORDER BY key", (self._tenant(ctx),)).fetchall()
        return {"items": [self._meta(r) for r in rows]}

    def set_variable(self, ctx: AuthContext, *, key: str, value: str, description: str = "",
                     expected_version: int | None = None) -> dict:
        ctx.require("automation.manage")
        clean = self._validate_key(key)
        if not isinstance(value, str) or not value or len(value) > 65536:
            raise ValidationFailure("Variable value is required and must be at most 65536 characters")
        note = (description or "").strip()
        if len(note) > 500:
            raise ValidationFailure("Variable description is too long")
        ciphertext = self._fernet().encrypt(value.encode("utf-8")).decode("ascii")
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM automation_variables WHERE tenant_id=? AND key=?", (self._tenant(ctx), clean)).fetchone()
            if row is None:
                if expected_version not in (None, 0):
                    raise Conflict("Variable does not exist at this version")
                var_id = new_id("wfv")
                conn.execute("INSERT INTO automation_variables (id,tenant_id,key,value_ciphertext,key_version,description,scope,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                             (var_id, self._tenant(ctx), clean, ciphertext, 1, note, "tenant", ctx.principal.id, ctx.principal.id, now, now))
                version, created = 1, True
            else:
                if expected_version is not None and int(expected_version) != int(row["key_version"]):
                    raise Conflict("Variable changed; reload before updating", details={"current_version": row["key_version"]})
                var_id, created = row["id"], False
                version = int(row["key_version"]) + 1
                conn.execute("UPDATE automation_variables SET value_ciphertext=?, key_version=?, description=?, updated_by=?, updated_at=? WHERE tenant_id=? AND id=?",
                             (ciphertext, version, note, ctx.principal.id, now, self._tenant(ctx), var_id))
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.variable.updated" if not created else "studio.variable.created", "SUCCESS",
                          resource_type="variable", resource_id=clean, detail={"version": version, "description": note})
        meta = self._meta(self._row(ctx, clean))
        return {**meta, "created": created}

    def delete_variable(self, ctx: AuthContext, key: str) -> dict:
        ctx.require("automation.manage")
        clean = self._validate_key(key)
        self._row(ctx, clean)
        with self.db.tx() as conn:
            conn.execute("DELETE FROM automation_variables WHERE tenant_id=? AND key=?", (self._tenant(ctx), clean))
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.variable.deleted", "SUCCESS", resource_type="variable", resource_id=clean)
        return {"deleted": True, "key": clean}

    def get_meta(self, ctx: AuthContext, key: str) -> dict:
        ctx.require("automation.manage")
        return self._meta(self._row(ctx, self._validate_key(key)))

    def resolve(self, ctx: AuthContext, key: str) -> dict:
        if not (ctx.principal.has("automation.manage") or ctx.principal.has("studio.secrets.execute")):
            ctx.require("automation.manage")
        clean = self._validate_key(key)
        row = self._row(ctx, clean)
        try:
            plain = self._fernet().decrypt(row["value_ciphertext"].encode("ascii")).decode("utf-8")
        except Exception:
            raise Unavailable("Variable could not be decrypted") from None
        self.audit.append(self._tenant(ctx), ctx.principal.id, "studio.variable.resolved", "SUCCESS", resource_type="variable",
                          resource_id=clean, detail={"version": row["key_version"]})
        return {"key": clean, "value": plain, "version": row["key_version"], "updated_at": row["updated_at"]}
