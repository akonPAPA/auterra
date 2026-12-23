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
CREATE INDEX IF NOT EXISTS tasks_page_idx ON tasks (tenant_id, created_at, id);
CREATE INDEX IF NOT EXISTS conversations_page_idx ON conversations (tenant_id, updated_at, id);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_events_task_idx ON task_events (task_id, id);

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
CREATE INDEX IF NOT EXISTS documents_page_idx ON documents (tenant_id, updated_at, id);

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

CREATE TABLE IF NOT EXISTS automation_templates (
  tenant_id TEXT NOT NULL,
  template_key TEXT NOT NULL,
  version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  webhook_path TEXT,
  status TEXT NOT NULL CHECK (status IN ('REGISTERED','QUARANTINED')),
  installed_by TEXT NOT NULL,
  installed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, template_key),
  UNIQUE (tenant_id, workflow_id)
);

CREATE TABLE IF NOT EXISTS automation_bindings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, event, workflow_id)
);

CREATE TABLE IF NOT EXISTS role_change_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  target_user_id TEXT NOT NULL,
  target_label TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('GRANT','REVOKE')),
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','APPLIED','REJECTED','FAILED')),
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  decision_reason TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS role_change_requests_idx ON role_change_requests (tenant_id, status, created_at);

CREATE TABLE IF NOT EXISTS dashboard_layouts (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  layout_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS dashboard_templates (
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL,
  layout_json TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, role)
);

CREATE TABLE IF NOT EXISTS user_preferences (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id TEXT PRIMARY KEY,
  settings_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kpi_targets (
  tenant_id TEXT NOT NULL,
  kpi_id TEXT NOT NULL,
  period TEXT NOT NULL CHECK (period IN ('day','week','month')),
  target REAL NOT NULL CHECK (target >= 0),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kpi_id, period)
);
CREATE INDEX IF NOT EXISTS tasks_due_idx ON tasks (tenant_id, status, due_at);
CREATE INDEX IF NOT EXISTS runs_tenant_state_idx ON runs (tenant_id, state, updated_at);

CREATE TABLE IF NOT EXISTS integration_connections (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('DISABLED','ENABLED','ERROR')),
  config_json TEXT NOT NULL DEFAULT '{}',
  last_check_at TEXT,
  last_check_ok INTEGER,
  last_success_at TEXT,
  last_error_code TEXT,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, provider)
);

CREATE TABLE IF NOT EXISTS integration_inbox (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  data_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  forwarded_at TEXT,
  PRIMARY KEY (tenant_id, provider, external_id)
);
CREATE INDEX IF NOT EXISTS integration_inbox_forward_idx ON integration_inbox (forwarded_at, received_at);
CREATE INDEX IF NOT EXISTS jobs_name_state_idx ON jobs (tenant_id, job_name, state, updated_at);

CREATE TABLE IF NOT EXISTS automation_watermarks (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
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

CREATE TABLE IF NOT EXISTS crm_leads (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('NEW','CONTACTED','QUALIFIED','CONVERTED','DISQUALIFIED')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_leads_tenant_idx ON crm_leads (tenant_id, status);

CREATE TABLE IF NOT EXISTS crm_clients (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','INACTIVE')),
  converted_from_lead_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_clients_tenant_idx ON crm_clients (tenant_id, status);

CREATE TABLE IF NOT EXISTS crm_deals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  lead_id TEXT,
  client_id TEXT,
  title TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KZT',
  stage TEXT NOT NULL CHECK (stage IN ('NEW','QUALIFIED','PROPOSAL','NEGOTIATION','WON','LOST')),
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_deals_tenant_idx ON crm_deals (tenant_id, stage);
CREATE TABLE IF NOT EXISTS studio_workflow_snapshots (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  name_label TEXT,
  document_json TEXT NOT NULL,
  author_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','review','restore')),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, workflow_id, sha256)
);
CREATE INDEX IF NOT EXISTS studio_snapshots_tenant_wf_idx ON studio_workflow_snapshots (tenant_id, workflow_id, created_at);
CREATE TABLE IF NOT EXISTS studio_workflow_reviews (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  base_snapshot_id TEXT,
  proposed_snapshot_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN')),
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  comment TEXT NOT NULL DEFAULT '',
  decision_comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS studio_reviews_tenant_wf_idx ON studio_workflow_reviews (tenant_id, workflow_id, created_at);
CREATE TABLE IF NOT EXISTS automation_variables (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_ciphertext TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'tenant' CHECK (scope IN ('tenant')),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, key)
);
"""

SCHEMA_PG = SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGSERIAL PRIMARY KEY")

# Columns added after first release: applied idempotently to existing databases on every migrate().
ADDITIVE_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("conversations", "paused_at", "TEXT"),
    ("conversations", "last_read_seq", "INTEGER NOT NULL DEFAULT 0"),
    ("tasks", "source_kind", "TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_kind IN ('MANUAL','AGENT','AUTOMATION'))"),
)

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
        # Built-in SQLite LOWER folds ASCII only; match PostgreSQL's Unicode-aware LOWER (Cyrillic search).
        conn.create_function("LOWER", 1, lambda s: s.lower() if isinstance(s, str) else s, deterministic=True)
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
                for table, column, ddl in ADDITIVE_COLUMNS:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {ddl}")
            finally:
                conn.close()
            return
        with self.connect() as conn:
            conn.executescript(SCHEMA)
            conn.executescript(TRIGGERS_SQLITE)
            for table, column, ddl in ADDITIVE_COLUMNS:
                if column not in {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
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
