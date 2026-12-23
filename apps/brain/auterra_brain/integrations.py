"""External integration hub: typed adapter contract, connection state, inbound webhooks and outbound jobs.

Secrets come only from the server environment and are never returned or logged; the API exposes which
secrets are present, not their values. Every adapter starts DISABLED (capability off): enabling requires
platform admin step-up and a successful connection check. Outbound calls are durable jobs executed outside
database transactions; inbound webhooks are verified, deduplicated in ``integration_inbox`` and forwarded to
automations as ``integration.received``. Terminal failures emit ``integration.failed``.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
import json
import logging
import threading
from typing import Any, Callable, Mapping, Protocol

import httpx

from .analytics import AnalyticsService
from .audit import AuditService
from .db import Database
from .errors import Conflict, Forbidden, NotFound, ValidationFailure
from .scheduler import Scheduler
from .security import AuthContext, Principal
from .util import canonical_json, now_utc, sha256_json, to_iso

log = logging.getLogger("auterra.brain.integrations")

MAX_INBOUND_BYTES = 512 * 1024
PULL_EVERY = timedelta(minutes=15)
SIGNATURE_WINDOW_SECONDS = 300


class IntegrationError(Exception):
    """Sanitized provider failure: a stable code and whether a retry can help. Never carries provider bodies."""

    def __init__(self, code: str, retryable: bool):
        super().__init__(code)
        self.code, self.retryable = code, retryable


@dataclass(frozen=True)
class Command:
    name: str
    title: str
    validate: Callable[[dict], dict]
    writes: bool = True


@dataclass(frozen=True)
class InboundEvent:
    external_id: str
    kind: str
    data: dict


@dataclass(frozen=True)
class Fact:
    """A business fact for analytics (only provider-confirmed sales may use revenue event types)."""
    event_id: str
    event_type: str
    occurred_at: str
    amount_minor: int | None = None
    currency: str | None = None
    dimensions: dict = field(default_factory=dict)


@dataclass
class Link:
    """What an adapter call may use: tenant config, server secrets and the bound HTTP client."""
    config: Mapping[str, str]
    secrets: Mapping[str, str]
    transport: httpx.BaseTransport | None
    timeout: float
    clock: Callable[[], datetime]
    smtp_factory: Callable[..., Any] | None = None

    def http(self, method: str, url: str, *, headers: Mapping[str, str] | None = None, json_body: Any = None, params: Mapping[str, Any] | None = None,
             data: Mapping[str, str] | None = None, auth: tuple[str, str] | None = None) -> Any:
        try:
            with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
                response = client.request(method, url, headers=dict(headers or {}), json=json_body, params=params, data=data, auth=auth)
        except httpx.TimeoutException:
            raise IntegrationError("TIMEOUT", True) from None
        except httpx.HTTPError:
            raise IntegrationError("UNREACHABLE", True) from None
        if response.status_code in (401, 403):
            raise IntegrationError("AUTH_FAILED", False)
        if response.status_code == 429:
            raise IntegrationError("RATE_LIMITED", True)
        if response.status_code >= 500:
            raise IntegrationError("UPSTREAM_5XX", True)
        if response.status_code >= 400:
            raise IntegrationError(f"REJECTED_{response.status_code}", False)
        if not response.content:
            return {}
        try:
            return response.json()
        except ValueError:
            raise IntegrationError("BAD_RESPONSE", False) from None


class Adapter(Protocol):
    id: str
    title: str
    category: str
    secrets: tuple[str, ...]
    config_fields: tuple[str, ...]
    commands: Mapping[str, Command]
    pull_command: str | None
    inbound: bool

    def health(self, link: Link) -> None: ...
    def execute(self, link: Link, command: str, args: dict) -> dict: ...
    def verify(self, link: Link, headers: Mapping[str, str], raw: bytes) -> None: ...
    def parse(self, payload: Any) -> list[InboundEvent]: ...


def _job_name(provider: str) -> str:
    return f"integration.{provider}"


class IntegrationHub:
    def __init__(self, db: Database, scheduler: Scheduler, audit: AuditService, analytics: AnalyticsService, adapters: list[Adapter], *,
                 tenant_id: str, secrets: Mapping[str, Mapping[str, str]] | None = None, transport: httpx.BaseTransport | None = None,
                 smtp_factory: Callable[..., Any] | None = None, clock: Callable[[], datetime] = now_utc, timeout: float = 15.0):
        self.db, self.scheduler, self.audit, self.analytics = db, scheduler, audit, analytics
        self.adapters = {a.id: a for a in adapters}
        self.tenant_id, self.secrets, self.transport, self.smtp_factory, self.clock, self.timeout = tenant_id, secrets or {}, transport, smtp_factory, clock, timeout
        self.emit: Callable[[str, str, str, dict], int] | None = None

    # ------------------------------------------------------------------ state
    def _adapter(self, ctx_or_tenant: AuthContext | str, provider: str) -> Adapter:
        tenant = ctx_or_tenant if isinstance(ctx_or_tenant, str) else ctx_or_tenant.principal.tenant_id
        adapter = self.adapters.get(provider)
        if adapter is None or tenant != self.tenant_id:
            raise NotFound("integration not found")
        return adapter

    def _row(self, conn, provider: str) -> dict:
        row = conn.execute("SELECT * FROM integration_connections WHERE tenant_id=? AND provider=?", (self.tenant_id, provider)).fetchone()
        if row is None:
            return {"state": "DISABLED", "config": {}, "last_check_at": None, "last_check_ok": None, "last_success_at": None, "last_error_code": None, "version": 0}
        out = dict(row)
        out["config"] = json.loads(out.pop("config_json"))
        out["last_check_ok"] = None if out["last_check_ok"] is None else bool(out["last_check_ok"])
        return out

    def _missing(self, adapter: Adapter, config: Mapping[str, str]) -> list[str]:
        have = self.secrets.get(adapter.id, {})
        return [f"secret:{s}" for s in adapter.secrets if not have.get(s)] + [f"config:{c}" for c in adapter.config_fields if not config.get(c)]

    def _link(self, adapter: Adapter, config: Mapping[str, str]) -> Link:
        return Link(config, self.secrets.get(adapter.id, {}), self.transport, self.timeout, self.clock, self.smtp_factory)

    def _save(self, conn, provider: str, current: dict, actor: str, **changes) -> None:
        merged = {**current, **changes}
        now = to_iso(self.clock())
        values = (merged["state"], canonical_json(merged["config"]), merged["last_check_at"], None if merged["last_check_ok"] is None else int(merged["last_check_ok"]),
                  merged["last_success_at"], merged["last_error_code"])
        if current["version"] == 0:
            cur = conn.execute("INSERT INTO integration_connections (state,config_json,last_check_at,last_check_ok,last_success_at,last_error_code,tenant_id,provider,version,updated_by,updated_at) "
                               "VALUES (?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT (tenant_id, provider) DO NOTHING", (*values, self.tenant_id, provider, actor, now))
        else:
            cur = conn.execute("UPDATE integration_connections SET state=?, config_json=?, last_check_at=?, last_check_ok=?, last_success_at=?, last_error_code=?, version=version+1, updated_by=?, updated_at=? "
                               "WHERE tenant_id=? AND provider=? AND version=?", (*values, actor, now, self.tenant_id, provider, current["version"]))
        if cur.rowcount != 1:
            raise Conflict("integration was changed concurrently; reload and retry")

    def status(self, ctx: AuthContext) -> list[dict]:
        ctx.require("brain.run")
        # Adapters (and their server secrets) serve exactly one organization; others see the catalog as not configured.
        bound = ctx.principal.tenant_id == self.tenant_id
        since = to_iso(self.clock() - timedelta(hours=24))
        can_manage = bound and ctx.principal.has("integrations.manage")
        items = []
        with self.db.read() as conn:
            for adapter in self.adapters.values():
                row = self._row(conn, adapter.id) if bound else self._row(conn, "")
                counts = {r["state"]: int(r["n"]) for r in conn.execute("SELECT state, COUNT(*) AS n FROM jobs WHERE tenant_id=? AND job_name=? AND updated_at>=? GROUP BY state",
                                                                         (self.tenant_id, _job_name(adapter.id), since)).fetchall()} if bound else {}
                inbound = conn.execute("SELECT COUNT(*) FROM integration_inbox WHERE tenant_id=? AND provider=? AND received_at>=?", (self.tenant_id, adapter.id, since)).fetchone()[0] if bound else 0
                missing = self._missing(adapter, row["config"])
                done = counts.get("SUCCEEDED", 0) + counts.get("FAILED", 0)
                items.append({
                    "id": adapter.id, "title": adapter.title, "category": adapter.category,
                    "status": "NOT_CONFIGURED" if not bound or (missing and row["state"] == "DISABLED") else row["state"], "detail": adapter.title,
                    "missing": missing if can_manage else [], "config": row["config"] if can_manage else {}, "config_fields": list(adapter.config_fields),
                    "secrets": [{"name": s, "present": bool(self.secrets.get(adapter.id, {}).get(s))} for s in adapter.secrets] if can_manage else [],
                    "commands": [{"name": c.name, "title": c.title, "writes": c.writes} for c in adapter.commands.values()], "inbound": adapter.inbound,
                    "last_check_at": row["last_check_at"], "last_check_ok": row["last_check_ok"], "last_success_at": row["last_success_at"], "last_error_code": row["last_error_code"],
                    "version": row["version"], "stats_24h": {"succeeded": counts.get("SUCCEEDED", 0), "failed": counts.get("FAILED", 0), "queued": counts.get("QUEUED", 0) + counts.get("RUNNING", 0),
                                                            "inbound": int(inbound), "error_rate": round(counts.get("FAILED", 0) / done, 3) if done else None},
                })
        return items

    # ------------------------------------------------------------------ admin intent
    def configure(self, ctx: AuthContext, provider: str, config: dict, expected_version: int) -> dict:
        ctx.require("integrations.manage")
        adapter = self._adapter(ctx, provider)
        if not isinstance(config, dict) or set(config) - set(adapter.config_fields):
            raise ValidationFailure("unknown configuration field", details={"allowed": list(adapter.config_fields)})
        clean = {}
        for key, value in config.items():
            if not isinstance(value, str) or len(value) > 300 or any(ch in value for ch in "\r\n\t"):
                raise ValidationFailure(f"{key} must be a single-line string up to 300 characters")
            if key == "base_url" and not value.startswith(("https://", "http://")):
                raise ValidationFailure("base_url must be an http(s) URL")
            clean[key] = value.strip().rstrip("/") if key == "base_url" else value.strip()
        with self.db.tx() as conn:
            current = self._row(conn, provider)
            if current["version"] != expected_version:
                raise Conflict("integration was changed concurrently; reload and retry")
            # New coordinates invalidate the previous connection check and turn the capability off.
            self._save(conn, provider, current, ctx.principal.id, config=clean, state="DISABLED", last_check_ok=None)
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "integration.configure", "SUCCESS", resource_type="integration", resource_id=provider, detail={"fields": sorted(clean)})
        return next(i for i in self.status(ctx) if i["id"] == provider)

    def check(self, ctx: AuthContext, provider: str) -> dict:
        ctx.require("integrations.manage")
        adapter = self._adapter(ctx, provider)
        with self.db.read() as conn:
            current = self._row(conn, provider)
        missing = self._missing(adapter, current["config"])
        if missing:
            raise Conflict("integration is not configured", details={"missing": missing})
        error: IntegrationError | None = None
        try:
            adapter.health(self._link(adapter, current["config"]))
        except IntegrationError as exc:
            error = exc
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            latest = self._row(conn, provider)
            state = "ERROR" if error and latest["state"] == "ENABLED" and not error.retryable else latest["state"]
            self._save(conn, provider, latest, ctx.principal.id, last_check_at=now, last_check_ok=error is None, state=state,
                       last_error_code=error.code if error else latest["last_error_code"])
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "integration.check", "SUCCESS" if error is None else "FAILURE", resource_type="integration", resource_id=provider,
                          detail={"error_code": error.code} if error else {})
        return {"ok": error is None, "error_code": error.code if error else None, "checked_at": now}

    def set_enabled(self, ctx: AuthContext, provider: str, enabled: bool) -> dict:
        if enabled:
            ctx.require_step_up("integrations.manage")
        else:
            ctx.require("integrations.manage")
        self._adapter(ctx, provider)
        with self.db.tx() as conn:
            current = self._row(conn, provider)
            if enabled and not current["last_check_ok"]:
                raise Conflict("run a successful connection check before enabling")
            self._save(conn, provider, current, ctx.principal.id, state="ENABLED" if enabled else "DISABLED")
        self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "integration.enable" if enabled else "integration.disable", "SUCCESS", resource_type="integration", resource_id=provider)
        return next(i for i in self.status(ctx) if i["id"] == provider)

    def request(self, ctx: AuthContext, provider: str, command: str, args: dict, idempotency_key: str) -> dict:
        ctx.require("integrations.manage")
        adapter = self._adapter(ctx, provider)
        spec = adapter.commands.get(command)
        if spec is None:
            raise ValidationFailure("unknown command", details={"allowed": list(adapter.commands)})
        if not isinstance(idempotency_key, str) or not 8 <= len(idempotency_key) <= 128:
            raise ValidationFailure("idempotency_key must be 8..128 characters")
        clean = spec.validate(args if isinstance(args, dict) else {})
        with self.db.read() as conn:
            if self._row(conn, provider)["state"] != "ENABLED":
                raise Conflict("integration is not enabled")
        job, created = self._enqueue(provider, command, clean, f"{ctx.principal.id}:{idempotency_key}", ctx.principal.id)
        if not created and job["payload"].get("args_hash") != sha256_json(clean):
            raise Conflict("idempotency_key was already used with different arguments")
        if created:
            self.audit.append(ctx.principal.tenant_id, ctx.principal.id, "integration.command", "SUCCESS", resource_type="integration", resource_id=provider, detail={"command": command, "job_id": job["id"]})
        return {"job_id": job["id"], "state": job["state"], "duplicate": not created}

    def _enqueue(self, provider: str, command: str, args: dict, key: str, actor: str) -> tuple[dict, bool]:
        payload = {"provider": provider, "command": command, "args": args, "args_hash": sha256_json(args), "requested_by": actor}
        return self.scheduler.enqueue_once(tenant_id=self.tenant_id, job_name=_job_name(provider), dedupe_key=f"integration:{self.tenant_id}:{provider}:{key}", payload=payload, max_attempts=6)

    # ------------------------------------------------------------------ inbound
    def handshake(self, provider: str, params: Mapping[str, str]) -> str:
        adapter = self.adapters.get(provider)
        if adapter is None or not hasattr(adapter, "handshake"):
            raise NotFound("integration not found")
        with self.db.read() as conn:
            config = self._row(conn, provider)["config"]
        return adapter.handshake(self._link(adapter, config), params)

    def receive(self, provider: str, headers: Mapping[str, str], raw: bytes) -> dict:
        adapter = self.adapters.get(provider)
        if adapter is None or not adapter.inbound:
            raise NotFound("integration not found")
        if len(raw) > MAX_INBOUND_BYTES:
            raise ValidationFailure("payload too large")
        with self.db.read() as conn:
            current = self._row(conn, provider)
        if current["state"] != "ENABLED":
            raise NotFound("integration not found")
        adapter.verify(self._link(adapter, current["config"]), {k.lower(): v for k, v in headers.items()}, raw)
        try:
            payload = json.loads(raw)
        except ValueError:
            raise ValidationFailure("payload must be JSON") from None
        result = {"accepted": 0, "duplicates": 0, "conflicts": 0}
        now = to_iso(self.clock())
        with self.db.tx() as conn:
            for event in adapter.parse(payload):
                digest = sha256_json({"kind": event.kind, "data": event.data})
                existing = conn.execute("SELECT payload_hash FROM integration_inbox WHERE tenant_id=? AND provider=? AND external_id=?", (self.tenant_id, provider, event.external_id)).fetchone()
                if existing is not None:
                    result["duplicates" if existing["payload_hash"] == digest else "conflicts"] += 1
                    continue
                conn.execute("INSERT INTO integration_inbox (tenant_id,provider,external_id,kind,payload_hash,data_json,received_at) VALUES (?,?,?,?,?,?,?)",
                             (self.tenant_id, provider, event.external_id, event.kind, digest, canonical_json(event.data), now))
                result["accepted"] += 1
        self.forward_pending()
        return result

    def forward_pending(self, batch: int = 200) -> int:
        """Forward stored inbound events to automations; retried on every worker cycle until forwarded."""
        if self.emit is None:
            return 0
        with self.db.read() as conn:
            rows = conn.execute("SELECT * FROM integration_inbox WHERE forwarded_at IS NULL ORDER BY received_at LIMIT ?", (batch,)).fetchall()
        for r in rows:
            self.emit(r["tenant_id"], "integration.received", f"{r['provider']}:{r['external_id']}",
                      {"provider": r["provider"], "kind": r["kind"], "external_id": r["external_id"], "data": json.loads(r["data_json"])})
            with self.db.tx() as conn:
                conn.execute("UPDATE integration_inbox SET forwarded_at=? WHERE tenant_id=? AND provider=? AND external_id=?", (to_iso(self.clock()), r["tenant_id"], r["provider"], r["external_id"]))
        return len(rows)

    # ------------------------------------------------------------------ worker
    def schedule_pulls(self) -> int:
        now = self.clock()
        bucket = int(now.timestamp() // PULL_EVERY.total_seconds())
        queued = 0
        with self.db.read() as conn:
            enabled = [a for a in self.adapters.values() if a.pull_command and self._row(conn, a.id)["state"] == "ENABLED"]
        for adapter in enabled:
            args = {"since": to_iso(now - timedelta(days=2))}
            queued += int(self._enqueue(adapter.id, adapter.pull_command, args, f"pull:{bucket}", "integration-scheduler")[1])
        return queued

    def deliver(self, *, worker_id: str = "integration-hub", batch: int = 20) -> dict:
        result = {"succeeded": 0, "retrying": 0, "failed": 0}
        for adapter in self.adapters.values():
            for job in self.scheduler.claim_due(worker_id, batch=batch, lease_seconds=120, job_name=_job_name(adapter.id)):
                outcome = self._run(adapter, job, worker_id)
                result[outcome] += 1
        return result

    def _run(self, adapter: Adapter, job: dict, worker_id: str) -> str:
        payload = job["payload"]
        with self.db.read() as conn:
            current = self._row(conn, adapter.id)
        error: IntegrationError | None = None
        if current["state"] != "ENABLED":
            error = IntegrationError("DISABLED", False)
        else:
            try:
                out = adapter.execute(self._link(adapter, current["config"]), payload["command"], payload["args"])
                self._record(adapter.id, out)
            except IntegrationError as exc:
                error = exc
        if error is None:
            self.scheduler.ack(job["id"], worker_id)
            with self.db.tx() as conn:
                # Telemetry only: no version bump, so syncs never invalidate an admin's pending edit.
                conn.execute("UPDATE integration_connections SET last_success_at=? WHERE tenant_id=? AND provider=?", (to_iso(self.clock()), self.tenant_id, adapter.id))
            return "succeeded"
        failed = self.scheduler.fail(job["id"], worker_id, error_code=error.code, retry=error.retryable)
        log.warning("integration call failed provider=%s command=%s code=%s", adapter.id, payload["command"], error.code)
        if failed["state"] != "FAILED":
            return "retrying"
        with self.db.tx() as conn:
            latest = self._row(conn, adapter.id)
            state = "ERROR" if error.code == "AUTH_FAILED" and latest["state"] == "ENABLED" else latest["state"]
            self._save(conn, adapter.id, latest, "integration-hub", last_error_code=error.code, state=state)
        self.audit.append(self.tenant_id, "integration-hub", "integration.failed", "FAILURE", resource_type="integration", resource_id=adapter.id,
                          detail={"command": payload["command"], "error_code": error.code, "job_id": job["id"]})
        if self.emit is not None:
            self.emit(self.tenant_id, "integration.failed", job["id"], {"provider": adapter.id, "command": payload["command"], "error_code": error.code})
        return "failed"

    def _record(self, provider: str, out: dict) -> None:
        system = AuthContext(Principal(f"integration:{provider}", self.tenant_id, (), frozenset({"analytics.write"}), "internal"))
        for fact in out.get("facts", ()):
            try:
                self.analytics.ingest_event(system, event_id=fact.event_id, event_type=fact.event_type, occurred_at=fact.occurred_at, amount_minor=fact.amount_minor,
                                            currency=fact.currency, dimensions={**fact.dimensions, "channel": provider}, source=f"integration:{provider}")
            except (Conflict, ValidationFailure):
                log.warning("integration fact rejected provider=%s event_id=%s", provider, fact.event_id)

    def run_once(self) -> dict:
        self.schedule_pulls()
        self.forward_pending()
        return self.deliver()

    def run_forever(self, stop: threading.Event, *, interval_seconds: float = 15.0) -> None:
        while not stop.is_set():
            try:
                self.run_once()
            except Exception:
                log.exception("integration hub cycle failed")
            stop.wait(interval_seconds)


def require_signature(ok: bool) -> None:
    if not ok:
        raise Forbidden("invalid webhook signature")
