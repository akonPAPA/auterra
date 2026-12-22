"""SQLite reference persistence for Brain local/dev deployment.

The module exposes a tiny connection-per-operation database wrapper and one
idempotent schema. PostgreSQL implementation can replace this adapter behind
the same service APIs later; the invariants (unique idempotency keys, approval
votes, lease ownership, immutable hashes) are explicit in the schema.
"""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import sqlite3
from typing import Iterator

try:  # PostgreSQL is optional for pure SQLite/unit runs, mandatory for production backend.
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - exercised only in minimal environments
    psycopg = None
    dict_row = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  input_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('QUEUED','RUNNING','WAITING_APPROVAL','SUCCEEDED','FAILED','CANCELLED','TIMED_OUT')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  correlation_id TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  result_json TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_owner_idx ON runs (tenant_id, owner_id, created_at);

CREATE TABLE IF NOT EXISTS run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (run_id, seq)
);

CREATE TABLE IF NOT EXISTS memory_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  department_id TEXT,
  scope TEXT NOT NULL CHECK (scope IN ('personal','department','corporate')),
  classification TEXT NOT NULL CHECK (classification IN ('public','internal','confidential','restricted')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  source_hash TEXT,
  content_hash TEXT NOT NULL,
  trust_state TEXT NOT NULL CHECK (trust_state IN ('trusted','untrusted')),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','QUARANTINED','REJECTED','RETIRED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  retention_until TEXT,
  CHECK (scope <> 'department' OR department_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS memory_items_acl_idx ON memory_items (tenant_id, status, scope, department_id);

CREATE TABLE IF NOT EXISTS tool_invocations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  tool_name TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  risk_class TEXT NOT NULL CHECK (risk_class IN ('A0','A1','A2','A3')),
  state TEXT NOT NULL CHECK (state IN ('WAITING_APPROVAL','APPROVED_READY','EXECUTING','EXECUTED','REJECTED','EXPIRED','FAILED','UNAVAILABLE','CANCELLED')),
  args_json TEXT NOT NULL,
  result_json TEXT,
  error_code TEXT,
  approval_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (principal_id, tool_name, idempotency_key)
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invocation_id TEXT NOT NULL UNIQUE REFERENCES tool_invocations(id),
  requested_by TEXT NOT NULL,
  risk_class TEXT NOT NULL CHECK (risk_class IN ('A0','A1','A2','A3')),
  required_count INTEGER NOT NULL CHECK (required_count >= 1),
  state TEXT NOT NULL CHECK (state IN ('PENDING','APPROVED','REJECTED','EXPIRED','CANCELLED')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_votes (
  approval_id TEXT NOT NULL REFERENCES approvals(id),
  approver_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (approval_id, approver_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  job_name TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  available_at TEXT NOT NULL,
  lease_owner TEXT,
  lease_until TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_due_idx ON jobs (state, available_at);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('OPEN','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_owner_idx ON conversations (tenant_id, owner_id, updated_at);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  tenant_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('USER','AGENT','SYSTEM')),
  sender_id TEXT NOT NULL,
  content TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  run_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (conversation_id, seq)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assignee_id TEXT,
  department_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('BACKLOG','TODO','IN_PROGRESS','WAITING_APPROVAL','BLOCKED','DONE','CANCELLED')),
  priority TEXT NOT NULL CHECK (priority IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  due_at TEXT,
  created_by TEXT NOT NULL,
  source_run_id TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_scope_idx ON tasks (tenant_id, status, assignee_id, department_id);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_settings (
  tenant_id TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('REVIEW','AI_REVIEW','FULL_SECURITY')),
  version INTEGER NOT NULL CHECK (version > 0),
  updated_by TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, scope_key)
);

CREATE TABLE IF NOT EXISTS automation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  from_mode TEXT,
  to_mode TEXT NOT NULL,
  version INTEGER NOT NULL,
  acknowledged_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id INTEGER PRIMARY KEY,
  chat_id TEXT,
  message_id INTEGER,
  user_id TEXT,
  status TEXT NOT NULL,
  reply_text TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_chats (
  chat_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  department_id TEXT,
  scope TEXT NOT NULL CHECK (scope IN ('personal','department','corporate')),
  classification TEXT NOT NULL CHECK (classification IN ('public','internal','confidential','restricted')),
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  content_hash TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  trust_state TEXT NOT NULL CHECK (trust_state IN ('trusted','untrusted')),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','QUARANTINED','REJECTED','RETIRED')),
  current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version > 0),
  extraction_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (extraction_status IN ('PENDING','READY','UNAVAILABLE','FAILED')),
  extracted_text TEXT,
  extraction_meta_json TEXT,
  retention_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (scope <> 'department' OR department_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS documents_scope_idx ON documents (tenant_id, status, scope, classification);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mime TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, version)
);

CREATE TABLE IF NOT EXISTS document_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents(id),
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metric_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  amount_minor INTEGER,
  currency TEXT,
  dimensions_json TEXT NOT NULL DEFAULT '{}',
  payload_hash TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, event_id),
  CHECK ((amount_minor IS NULL AND currency IS NULL) OR (amount_minor IS NOT NULL AND currency IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS metric_events_type_idx ON metric_events (tenant_id, event_type, occurred_at);

CREATE TABLE IF NOT EXISTS automation_inbox (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROCESSING','COMPLETED','FAILED')),
  result_json TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, event_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  outcome TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_idx ON audit_log (tenant_id, id);

CREATE TABLE IF NOT EXISTS document_archive_exports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id),
  archive_name TEXT NOT NULL,
  external_ref TEXT,
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED','FAILED')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, archive_name)
);
"""

SCHEMA_PG = SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGSERIAL PRIMARY KEY")

TRIGGERS_SQLITE = """
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'AUTERRA_AUDIT_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'AUTERRA_AUDIT_APPEND_ONLY'); END;
"""


class _PgRow(dict):
    """Mapping row that also supports positional access used by SQLite code paths."""

    def __init__(self, mapping, columns):
        super().__init__(mapping)
        self._columns = columns

    def __getitem__(self, key):
        if isinstance(key, int):
            return super().__getitem__(self._columns[key])
        return super().__getitem__(key)


class _PgCursor:
    def __init__(self, cursor):
        self._cursor = cursor
        self.rowcount = cursor.rowcount

    def fetchone(self):
        row = self._cursor.fetchone()
        if row is None:
            return None
        columns = [d.name for d in self._cursor.description]
        return _PgRow(row, columns)

    def fetchall(self):
        rows = self._cursor.fetchall()
        columns = [d.name for d in self._cursor.description]
        return [_PgRow(row, columns) for row in rows]


class _PgConnection:
    """Small DB-API compatibility facade used by the existing SQL statements."""

    def __init__(self, dsn: str):
        if psycopg is None:
            raise RuntimeError("psycopg is required for PostgreSQL Brain storage")
        self._raw = psycopg.connect(dsn, row_factory=dict_row, autocommit=True)
        self._raw.execute("SET TIME ZONE 'UTC'")

    def execute(self, sql: str, params=()):
        query = sql.replace("?", "%s")
        if query.startswith("INSERT OR IGNORE INTO jobs"):
            query = query.replace("INSERT OR IGNORE INTO", "INSERT INTO", 1) + " ON CONFLICT (dedupe_key) DO NOTHING"
        return _PgCursor(self._raw.execute(query, tuple(params)))

    def commit(self):
        self._raw.execute("COMMIT")

    def rollback(self):
        try:
            self._raw.execute("ROLLBACK")
        except Exception:
            pass

    def close(self):
        self._raw.close()


class Database:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.dsn = str(path) if str(path).startswith(("postgres://", "postgresql://")) else None
        self.backend = "postgresql" if self.dsn else "sqlite"
        if not self.dsn:
            self.path.parent.mkdir(parents=True, exist_ok=True)

    def connect(self):
        if self.dsn:
            return _PgConnection(self.dsn)
        conn = sqlite3.connect(str(self.path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=5000")
        return conn

    def migrate(self) -> None:
        if self.backend == "postgresql":
            conn = self.connect()
            try:
                for statement in SCHEMA_PG.split(";"):
                    if statement.strip():
                        conn.execute(statement)
                conn.execute("""CREATE OR REPLACE FUNCTION audit_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'AUTERRA_AUDIT_APPEND_ONLY';
END;
$$""")
                conn.execute("DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log")
                conn.execute("DROP TRIGGER IF EXISTS audit_log_no_delete ON audit_log")
                conn.execute("CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation()")
                conn.execute("CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation()")
            finally:
                conn.close()
            return
        with self.connect() as conn:
            conn.executescript(SCHEMA)
            conn.executescript(TRIGGERS_SQLITE)
            conn.commit()

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        conn = self.connect()
        try:
            if self.backend == "postgresql":
                # A short global transaction-scoped advisory lock preserves the serialized
                # write invariants of the SQLite reference without relying on pg-specific
                # row-version rewrites yet. It is released automatically on commit/rollback.
                conn.execute("BEGIN")
                conn.execute("SELECT pg_advisory_xact_lock(78312945)")
            else:
                conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    @contextmanager
    def read(self) -> Iterator[sqlite3.Connection]:
        conn = self.connect()
        try:
            yield conn
        finally:
            conn.close()

    def ready(self) -> bool:
        with self.read() as conn:
            return conn.execute("SELECT 1").fetchone()[0] == 1
