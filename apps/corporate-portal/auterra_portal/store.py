"""Portal-local server-side sessions and OIDC authorization transactions (SQLite)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import secrets
import sqlite3
from typing import Callable

UTC = timezone.utc
SCHEMA = """
CREATE TABLE IF NOT EXISTS auth_transactions (
  state TEXT PRIMARY KEY, code_verifier TEXT NOT NULL, nonce TEXT NOT NULL,
  redirect_to TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  sid_hash TEXT PRIMARY KEY, principal_json TEXT NOT NULL, access_token TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
"""


def _iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class PortalStore:
    def __init__(self, path: str | Path, *, clock: Callable[[], datetime] | None = None):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.clock = clock or (lambda: datetime.now(UTC))
        with self._conn() as conn:
            conn.executescript(SCHEMA)

    def _conn(self):
        conn = sqlite3.connect(str(self.path), timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def create_auth_tx(self, *, state: str, verifier: str, nonce: str, redirect_to: str, ttl_seconds: int = 600) -> None:
        now = self.clock()
        with self._conn() as conn:
            conn.execute("DELETE FROM auth_transactions WHERE expires_at<=?", (_iso(now),))
            conn.execute("INSERT INTO auth_transactions (state,code_verifier,nonce,redirect_to,created_at,expires_at) VALUES (?,?,?,?,?,?)",
                         (state, verifier, nonce, redirect_to, _iso(now), _iso(now + timedelta(seconds=ttl_seconds))))

    def consume_auth_tx(self, state: str) -> dict | None:
        now = self.clock()
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM auth_transactions WHERE state=?", (state,)).fetchone()
            if row is None:
                return None
            conn.execute("DELETE FROM auth_transactions WHERE state=?", (state,))
            if row["expires_at"] <= _iso(now):
                return None
            return dict(row)

    def create_session(self, principal: dict, access_token: str, ttl_seconds: int = 3600) -> str:
        raw = secrets.token_urlsafe(32)
        now = self.clock()
        with self._conn() as conn:
            conn.execute("DELETE FROM portal_sessions WHERE expires_at<=?", (_iso(now),))
            conn.execute("INSERT INTO portal_sessions (sid_hash,principal_json,access_token,created_at,expires_at) VALUES (?,?,?,?,?)",
                         (_sha(raw), json.dumps(principal, separators=(",", ":")), access_token, _iso(now), _iso(now + timedelta(seconds=ttl_seconds))))
        return raw

    def get_session(self, raw_sid: str | None) -> dict | None:
        if not raw_sid:
            return None
        key = _sha(raw_sid)
        now = _iso(self.clock())
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM portal_sessions WHERE sid_hash=?", (key,)).fetchone()
            if row is None:
                return None
            if row["expires_at"] <= now:
                conn.execute("DELETE FROM portal_sessions WHERE sid_hash=?", (key,))
                return None
            return {"principal": json.loads(row["principal_json"]), "access_token": row["access_token"], "expires_at": row["expires_at"]}

    def delete_session(self, raw_sid: str | None) -> None:
        if raw_sid:
            with self._conn() as conn:
                conn.execute("DELETE FROM portal_sessions WHERE sid_hash=?", (_sha(raw_sid),))
