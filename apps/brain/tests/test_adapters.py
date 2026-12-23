"""Mock-contract tests for every integration adapter: success, invalid input, duplicate, timeout with retry,
5xx exhaustion, auth failure, wrong tenant, and signed/deduplicated inbound webhooks. Providers are fakes;
real-provider proof is BLOCKED until credentials exist."""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import hmac
import json
import smtplib
from typing import Any, Callable

import httpx
import pytest
from fastapi.testclient import TestClient

from auterra_brain.api import build_runtime, create_app
from auterra_brain.errors import Conflict, Forbidden, NotFound, ValidationFailure
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal

ADMIN = AuthContext(Principal("u1", "t1", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential", roles=("TRUSTED_ADMIN",)), frozenset({"integrations.manage"}))
ADMIN_NO_STEP_UP = AuthContext(ADMIN.principal)
SALES = AuthContext(Principal("u3", "t1", (), scopes_for_roles(["SALES"]), "internal", roles=("SALES",)))
OTHER_TENANT = AuthContext(Principal("x1", "t2", (), scopes_for_roles(["TRUSTED_ADMIN"]), "confidential", roles=("TRUSTED_ADMIN",)), frozenset({"integrations.manage"}))


class Faults:
    """Failure injection shared by the fake HTTP provider and the fake SMTP server."""

    def __init__(self):
        self.queue: list[str] = []
        self.always: str | None = None
        self.requests: list[httpx.Request] = []

    def next(self) -> str:
        return self.queue.pop(0) if self.queue else (self.always or "ok")


def _sig(secret: str, ts: str, raw: bytes, prefix: str = "") -> str:
    return prefix + hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()


@dataclass
class Spec:
    id: str
    secrets: dict[str, str]
    config: dict[str, str]
    command: str
    args: dict
    bad_args: dict
    respond: Callable[[httpx.Request], Any] = lambda r: {}
    inbound: dict | None = None
    sign: Callable[[bytes, int], dict] | None = None
    expect_events: int = 1
    facts: list[tuple[str, int | None, str | None]] = field(default_factory=list)
    five_xx_code: str = "UPSTREAM_5XX"


def _kaspi(r):
    return {"data": [{"id": "o1", "attributes": {"code": "K-100", "totalPrice": 15000.5, "creationDate": 1_766_300_000_000}}]}


def _ozon(r):
    if r.url.path == "/v3/posting/fbs/list":
        return {"result": {"postings": [{"posting_number": "P-1", "in_process_at": "2026-12-21T10:00:00Z", "products": [{"price": "1000.00", "quantity": 2, "currency_code": "RUB"}]}]}}
    return {"result": []}


def _wb(r):
    return {"orders": [{"id": 5, "createdAt": "2026-12-21T10:00:00Z", "price": 150000, "currencyCode": 643}]} if r.url.path.endswith("/orders") else {"Status": "OK"}


def _onec(r):
    return {"value": [{"Ref_Key": "r1", "Description": "Щётка", "Артикул": "SKU-1"}]}


SPECS = [
    Spec("kaspi", {"api_token": "kaspi-secret-token"}, {}, "orders.pull", {"since": "2026-12-20T00:00:00Z"}, {"since": "вчера"}, _kaspi,
         facts=[("kaspi:o1:COMPLETED", 1500050, "KZT")]),
    Spec("ozon", {"client_id": "ozon-client-secret", "api_key": "ozon-secret-key"}, {}, "orders.pull", {"since": "2026-12-20T00:00:00Z"}, {}, _ozon,
         facts=[("ozon:P-1:delivered", 200000, "RUB")]),
    Spec("wildberries", {"api_token": "wb-secret-token"}, {}, "orders.pull", {"since": "2026-12-20T00:00:00Z"}, {"since": 5}, _wb,
         facts=[("wildberries:5:placed", 150000, "RUB")]),
    Spec("1c", {"username": "crm", "password": "onec-secret-pass", "webhook_secret": "onec-hook-secret"}, {"base_url": "https://1c.local/base/odata/standard.odata"},
         "catalog.lookup", {"sku": "SKU-1"}, {"sku": "x' or 1 eq 1"}, _onec,
         inbound={"events": [{"id": "e1", "type": "order.status_changed", "data": {"order": "A-1", "status": "SHIPPED", "internal_note": "drop me"}}]},
         sign=lambda raw, now: {"X-Auterra-Timestamp": str(now), "X-Auterra-Signature": _sig("onec-hook-secret", str(now), raw)}),
    Spec("whatsapp", {"access_token": "wa-secret-token", "app_secret": "wa-app-secret", "verify_token": "wa-verify"}, {"phone_number_id": "1055"},
         "message.send", {"to": "+77011234567", "text": "Здравствуйте"}, {"to": "abc", "text": ""},
         lambda r: {"messages": [{"id": "wamid.1"}]} if r.method == "POST" else {"id": "1055"},
         inbound={"object": "whatsapp_business_account", "entry": [{"changes": [{"value": {"contacts": [{"wa_id": "77011234567", "profile": {"name": "Айгерим"}}],
                                                                                         "messages": [{"id": "wamid.in1", "from": "77011234567", "type": "text", "text": {"body": "Нужен счёт"}}]}}]}]},
         sign=lambda raw, now: {"X-Hub-Signature-256": "sha256=" + hmac.new(b"wa-app-secret", raw, hashlib.sha256).hexdigest()}),
    Spec("chatwoot", {"api_token": "cw-secret-token", "webhook_secret": "cw-hook-secret"}, {"base_url": "https://chat.auterra.local", "account_id": "1"},
         "message.send", {"conversation_id": 7, "text": "Ответ клиенту"}, {"conversation_id": "7", "text": "x"},
         lambda r: {"id": 99},
         inbound={"event": "message_created", "message_type": "incoming", "id": 501, "content": "Где мой заказ?", "conversation": {"id": 7}, "sender": {"name": "Ерлан"}, "inbox": {"name": "Сайт"}},
         sign=lambda raw, now: {"X-Chatwoot-Timestamp": str(now), "X-Chatwoot-Signature": _sig("cw-hook-secret", str(now), raw, "sha256=")}),
    Spec("traccar", {"api_token": "tc-secret-token", "webhook_token": "tc-hook-token"}, {"base_url": "https://gps.auterra.local"},
         "positions.latest", {"device_id": 3}, {"device_id": 0},
         lambda r: [{"deviceId": 3, "latitude": 43.2, "longitude": 76.9, "speed": 12.0, "fixTime": "2026-12-22T08:00:00Z"}] if r.url.path == "/api/positions" else {},
         inbound={"event": {"id": 10, "type": "geofenceEnter", "deviceId": 3, "eventTime": "2026-12-22T08:00:00Z", "geofenceId": 4},
                  "device": {"name": "Газель 01"}, "position": {"latitude": 43.2, "longitude": 76.9, "speed": 0}},
         sign=lambda raw, now: {"X-Auterra-Token": "tc-hook-token"}),
    Spec("smtp", {"username": "smtp-user-secret", "password": "smtp-secret-pass"}, {"host": "smtp.auterra.local", "port": "587", "from_address": "crm@auterra.kz"},
         "email.send", {"to": "client@example.kz", "subject": "Счёт", "text": "Во вложении счёт"}, {"to": "a@b.kz\r\nBcc: x@y.kz", "subject": "s", "text": "t"},
         five_xx_code="UNREACHABLE"),
    Spec("sms", {"api_key": "sms-secret-key"}, {"sender": "AUTERRA"}, "sms.send", {"to": "77011234567", "text": "Код 1234"}, {"to": "123", "text": "x"},
         lambda r: {"code": 0, "data": {"messageId": "m1", "balance": "10"}}),
]
BY_ID = {s.id: s for s in SPECS}


class FakeSmtp:
    def __init__(self, faults: Faults, sent: list):
        self.faults, self.sent = faults, sent

    def __call__(self, host, port, timeout=None):
        mode = self.faults.next()
        if mode == "timeout":
            raise TimeoutError()
        if mode == "503":
            raise smtplib.SMTPServerDisconnected("Connection unexpectedly closed: secret-host")
        self.mode = mode
        return self

    def starttls(self):
        pass

    def login(self, user, password):
        if self.mode == "401":
            raise smtplib.SMTPAuthenticationError(535, b"bad credentials for smtp-secret-pass")

    def send_message(self, message):
        self.sent.append(message)

    def quit(self):
        pass


@dataclass
class World:
    runtime: Any
    faults: Faults
    emitted: list
    sent: list


def make_world(tmp_path, clock, spec: Spec, *, tenant: str = "t1") -> World:
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens={}, clock=clock, n8n_tenant_id=tenant)
    return attach(runtime, spec)


def attach(runtime, spec: Spec) -> World:
    faults, emitted, sent = Faults(), [], []

    def handler(request: httpx.Request) -> httpx.Response:
        faults.requests.append(request)
        mode = faults.next()
        if mode == "timeout":
            raise httpx.ReadTimeout("timed out talking to secret-host")
        if mode in {"503", "401"}:
            return httpx.Response(int(mode), json={"error": "provider says token kaspi-secret-token invalid"})
        return httpx.Response(200, json=spec.respond(request))

    hub = runtime.integrations
    hub.secrets = {spec.id: dict(spec.secrets)}
    hub.transport = httpx.MockTransport(handler)
    hub.smtp_factory = FakeSmtp(faults, sent)
    hub.emit = lambda tenant, event, key, data: emitted.append((tenant, event, key, data)) or 1
    return World(runtime, faults, emitted, sent)


def enable(world: World, spec: Spec) -> None:
    hub = world.runtime.integrations
    if spec.config:
        hub.configure(ADMIN, spec.id, spec.config, 0)
    assert hub.check(ADMIN, spec.id)["ok"] is True
    hub.set_enabled(ADMIN, spec.id, True)


def _jobs(runtime, provider: str) -> list[dict]:
    with runtime.db.read() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM jobs WHERE job_name=?", (f"integration.{provider}",)).fetchall()]


def _status(runtime, ctx, provider: str) -> dict:
    return next(i for i in runtime.integrations.status(ctx) if i["id"] == provider)


ids = [s.id for s in SPECS]


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_happy_path_and_capability_gate(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    assert _status(w.runtime, ADMIN, spec.id)["status"] == ("NOT_CONFIGURED" if spec.config else "DISABLED")
    with pytest.raises(Conflict):
        hub.request(ADMIN, spec.id, spec.command, spec.args, "key-00000001")  # capability is OFF by default
    with pytest.raises(Conflict):
        hub.set_enabled(ADMIN, spec.id, True)  # enabling requires a successful check
    if spec.config:
        hub.configure(ADMIN, spec.id, spec.config, 0)
    assert hub.check(ADMIN, spec.id)["ok"] is True
    with pytest.raises(Forbidden):
        hub.set_enabled(ADMIN_NO_STEP_UP, spec.id, True)
    hub.set_enabled(ADMIN, spec.id, True)
    with pytest.raises(Forbidden):
        hub.request(SALES, spec.id, spec.command, spec.args, "key-00000001")
    job = hub.request(ADMIN, spec.id, spec.command, spec.args, "key-00000001")
    assert job["state"] == "QUEUED" and job["duplicate"] is False
    assert hub.deliver() == {"succeeded": 1, "retrying": 0, "failed": 0}
    status = _status(w.runtime, ADMIN, spec.id)
    assert status["status"] == "ENABLED" and status["last_success_at"] and status["stats_24h"]["succeeded"] == 1 and status["stats_24h"]["error_rate"] == 0
    with w.runtime.db.read() as conn:
        facts = [(r["event_id"], r["amount_minor"], r["currency"], json.loads(r["dimensions_json"])["channel"]) for r in conn.execute("SELECT * FROM metric_events ORDER BY event_id")]
    assert facts == [(*f, spec.id) for f in spec.facts]
    if spec.id == "smtp":
        assert w.sent[0]["To"] == "client@example.kz" and w.sent[0]["From"] == "crm@auterra.kz"
    blob = json.dumps(hub.status(ADMIN), ensure_ascii=False) + json.dumps(w.runtime.audit.page_events(ADMIN, limit=50), ensure_ascii=False, default=str)
    assert not any(secret in blob for secret in spec.secrets.values())


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_invalid_input_and_duplicates(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    enable(w, spec)
    if spec.bad_args or spec.command == "orders.pull":
        with pytest.raises(ValidationFailure):
            hub.request(ADMIN, spec.id, spec.command, spec.bad_args, "key-bad-0001")
    with pytest.raises(ValidationFailure):
        hub.request(ADMIN, spec.id, "drop.database", {}, "key-bad-0002")
    with pytest.raises(ValidationFailure):
        hub.configure(ADMIN, spec.id, {"api_token": "smuggled"}, _status(w.runtime, ADMIN, spec.id)["version"])
    assert _jobs(w.runtime, spec.id) == []
    first = hub.request(ADMIN, spec.id, spec.command, spec.args, "key-dup-0001")
    again = hub.request(ADMIN, spec.id, spec.command, spec.args, "key-dup-0001")
    assert again == {**first, "duplicate": True}
    other = {**spec.args, **({"text": "другое"} if "text" in spec.args else {"since": "2026-12-19T00:00:00Z"} if "since" in spec.args else {"sku": "SKU-2"} if "sku" in spec.args else {"device_id": 4})}
    with pytest.raises(Conflict):
        hub.request(ADMIN, spec.id, spec.command, other, "key-dup-0001")
    assert len(_jobs(w.runtime, spec.id)) == 1


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_timeout_is_retried_then_succeeds(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    enable(w, spec)
    hub.request(ADMIN, spec.id, spec.command, spec.args, "key-retry-01")
    w.faults.queue = ["timeout"]
    assert hub.deliver() == {"succeeded": 0, "retrying": 1, "failed": 0}
    assert hub.deliver() == {"succeeded": 0, "retrying": 0, "failed": 0}  # backoff: not due yet
    clock.advance(seconds=5)
    assert hub.deliver() == {"succeeded": 1, "retrying": 0, "failed": 0}
    assert w.emitted == []


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_5xx_exhausts_retries_and_emits_integration_failed(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    enable(w, spec)
    job = hub.request(ADMIN, spec.id, spec.command, spec.args, "key-5xx-0001")
    w.faults.always = "503"
    outcomes = []
    for _ in range(12):
        outcomes.append(hub.deliver())
        clock.advance(minutes=6)
    assert sum(o["failed"] for o in outcomes) == 1 and sum(o["succeeded"] for o in outcomes) == 0
    assert w.emitted == [("t1", "integration.failed", job["job_id"], {"provider": spec.id, "command": spec.command, "error_code": spec.five_xx_code})]
    status = _status(w.runtime, ADMIN, spec.id)
    assert status["status"] == "ENABLED" and status["last_error_code"] == spec.five_xx_code and status["stats_24h"]["error_rate"] == 1.0
    events = [e["action"] for e in w.runtime.audit.page_events(ADMIN, limit=50)["items"]]
    assert "integration.failed" in events


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_auth_failure_is_terminal_and_marks_error(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    enable(w, spec)
    hub.request(ADMIN, spec.id, spec.command, spec.args, "key-auth-001")
    w.faults.always = "401"
    assert hub.deliver() == {"succeeded": 0, "retrying": 0, "failed": 1}
    status = _status(w.runtime, ADMIN, spec.id)
    assert status["status"] == "ERROR" and status["last_error_code"] == "AUTH_FAILED"
    assert w.emitted[-1][1] == "integration.failed"
    with pytest.raises(Conflict):
        hub.request(ADMIN, spec.id, spec.command, spec.args, "key-auth-002")
    check = hub.check(ADMIN, spec.id)
    assert check == {"ok": False, "error_code": "AUTH_FAILED", "checked_at": check["checked_at"]}


@pytest.mark.parametrize("spec", SPECS, ids=ids)
def test_wrong_tenant_cannot_see_or_drive_adapter(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    enable(w, spec)
    for call in (lambda: hub.configure(OTHER_TENANT, spec.id, spec.config, 1), lambda: hub.check(OTHER_TENANT, spec.id),
                 lambda: hub.set_enabled(OTHER_TENANT, spec.id, False), lambda: hub.request(OTHER_TENANT, spec.id, spec.command, spec.args, "key-t2-00001")):
        with pytest.raises(NotFound):
            call()
    seen = _status(w.runtime, OTHER_TENANT, spec.id)
    assert seen["status"] == "NOT_CONFIGURED" and seen["config"] == {} and seen["secrets"] == [] and seen["stats_24h"]["succeeded"] == 0
    assert _status(w.runtime, ADMIN, spec.id)["status"] == "ENABLED"


INBOUND = [s for s in SPECS if s.inbound is not None]


@pytest.mark.parametrize("spec", INBOUND, ids=[s.id for s in INBOUND])
def test_inbound_webhook_signature_dedupe_and_forwarding(tmp_path, clock, spec):
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    raw = json.dumps(spec.inbound, ensure_ascii=False).encode()
    now = int(clock().timestamp())
    with TestClient(create_app(w.runtime)) as c:
        assert c.post(f"/v1/integrations/{spec.id}/webhook", content=raw, headers=spec.sign(raw, now)).status_code == 404  # disabled
        enable(w, spec)
        forged = {k: ("0" * 64 if "token" not in k.lower() else "wrong") for k in spec.sign(raw, now)}
        forged.update({k: v for k, v in spec.sign(raw, now).items() if k.lower().endswith("timestamp")})
        assert c.post(f"/v1/integrations/{spec.id}/webhook", content=raw, headers=forged).status_code == 403
        tampered = c.post(f"/v1/integrations/{spec.id}/webhook", content=raw + b" ", headers=spec.sign(raw, now)).status_code
        assert tampered == (200 if spec.id == "traccar" else 403)  # Traccar forwarding supports only a static header token, not a body MAC
        w.emitted.clear()
        with w.runtime.db.tx() as conn:
            conn.execute("DELETE FROM integration_inbox")
        first = c.post(f"/v1/integrations/{spec.id}/webhook", content=raw, headers=spec.sign(raw, now))
        assert first.status_code == 200 and first.json() == {"accepted": spec.expect_events, "duplicates": 0, "conflicts": 0}
        replay = c.post(f"/v1/integrations/{spec.id}/webhook", content=raw, headers=spec.sign(raw, now))
        assert replay.json() == {"accepted": 0, "duplicates": spec.expect_events, "conflicts": 0}
    assert len(w.emitted) == spec.expect_events and w.emitted[0][1] == "integration.received" and w.emitted[0][3]["provider"] == spec.id
    assert "drop me" not in json.dumps(w.emitted, ensure_ascii=False)
    with w.runtime.db.read() as conn:
        assert conn.execute("SELECT COUNT(*) FROM integration_inbox WHERE forwarded_at IS NULL").fetchone()[0] == 0
    assert hub.forward_pending() == 0


def test_stale_signature_is_rejected(tmp_path, clock):
    spec = BY_ID["1c"]
    w = make_world(tmp_path, clock, spec)
    enable(w, spec)
    raw = json.dumps(spec.inbound).encode()
    with pytest.raises(Forbidden):
        w.runtime.integrations.receive("1c", spec.sign(raw, int(clock().timestamp()) - 3600), raw)


def test_whatsapp_handshake_requires_verify_token(tmp_path, clock):
    w = make_world(tmp_path, clock, BY_ID["whatsapp"])
    with TestClient(create_app(w.runtime)) as c:
        ok = c.get("/v1/integrations/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "wa-verify", "hub.challenge": "12345"})
        assert ok.status_code == 200 and ok.text == "12345"
        assert c.get("/v1/integrations/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1"}).status_code == 404


def test_scheduled_pull_runs_once_per_window_and_reconfigure_disables(tmp_path, clock):
    spec = BY_ID["kaspi"]
    w = make_world(tmp_path, clock, spec)
    hub = w.runtime.integrations
    assert hub.schedule_pulls() == 0
    enable(w, spec)
    assert hub.schedule_pulls() == 1 and hub.schedule_pulls() == 0
    assert hub.run_once()["succeeded"] == 1
    clock.advance(minutes=16)
    assert hub.schedule_pulls() == 1
    onec = BY_ID["1c"]
    attach(w.runtime, onec)
    enable(w, onec)
    version = _status(w.runtime, ADMIN, "1c")["version"]
    with pytest.raises(Conflict):
        hub.configure(ADMIN, "1c", onec.config, version - 1)
    hub.configure(ADMIN, "1c", {"base_url": "https://1c-new.local/odata"}, version)
    assert _status(w.runtime, ADMIN, "1c")["status"] == "DISABLED"


def test_http_api_contract(tmp_path, clock):
    spec = BY_ID["sms"]
    tokens = {"admin": ADMIN, "sales": SALES}
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock, n8n_tenant_id="t1")
    attach(runtime, spec)
    h = {"Authorization": "Bearer admin"}
    with TestClient(create_app(runtime)) as c:
        assert c.post("/v1/integrations/sms/config", json={"config": {"sender": "AUTERRA"}, "expected_version": 0}, headers=h).status_code == 200
        assert c.post("/v1/integrations/sms/check", headers=h).json()["ok"] is True
        assert c.post("/v1/integrations/sms/enable", headers=h).json()["status"] == "ENABLED"
        sent = c.post("/v1/integrations/sms/commands", json={"command": "sms.send", "args": spec.args, "idempotency_key": "http-key-01"}, headers=h)
        assert sent.status_code == 200 and sent.json()["state"] == "QUEUED"
        assert c.post("/v1/integrations/sms/commands", json={"command": "sms.send", "args": spec.args, "idempotency_key": "http-key-01"},
                      headers={"Authorization": "Bearer sales"}).status_code == 403
        listing = c.get("/v1/integrations", headers={"Authorization": "Bearer sales"}).json()["items"]
        assert {i["id"] for i in listing} >= {"1c", "kaspi", "ozon", "wildberries", "whatsapp", "chatwoot", "traccar", "smtp", "sms"}
        assert all(i["secrets"] == [] and i["config"] == {} for i in listing)
        assert c.get("/v1/integrations/nope", headers=h).status_code == 404
    http_events = [e for e in runtime.audit.page_events(ADMIN, limit=50)["items"] if e["action"].startswith("POST /v1/integrations/")]
    assert http_events and {(e["resource_type"], e["resource_id"]) for e in http_events} == {("integrations", "sms")}


# ---------------------------------------------------------------- scenario harness registrations
def _scenario(spec_ids: list[str]) -> Callable:
    def run(env) -> None:
        for sid in spec_ids:
            spec = BY_ID[sid]
            w = attach(env.runtime, spec)
            enable(w, spec)
            job = env.runtime.integrations.request(ADMIN, sid, spec.command, spec.args, f"scenario-{sid}")
            assert job["state"] == "QUEUED"
            assert env.runtime.integrations.deliver()["succeeded"] == 1
            if spec.inbound is not None:
                raw = json.dumps(spec.inbound, ensure_ascii=False).encode()
                assert env.runtime.integrations.receive(sid, spec.sign(raw, int(env.clock().timestamp())), raw)["accepted"] == spec.expect_events
    return run


SCENARIO_CHECKS = (
    ("SC55", "PARTIAL", "Kaspi/Ozon/WB adapters off by default, check-before-enable, order pull to analytics (only confirmed sales as revenue), retries, auth/5xx/tenant contracts",
     "Real seller APIs (BLOCKED: no credentials); payout reconciliation", _scenario(["kaspi", "ozon", "wildberries"])),
    ("SC54", "PARTIAL", "WhatsApp Cloud and Chatwoot: signed inbound messages deduplicated and forwarded to automations, outbound replies through durable jobs",
     "Real Meta/Chatwoot endpoints (BLOCKED: no credentials); weekly pilot metrics", _scenario(["whatsapp", "chatwoot"])),
    ("SC142", "PARTIAL", "1C OData lookup with injection-safe filter, signed 1C push events, retries and auth failure handling",
     "Real 1C base (BLOCKED: no authorized endpoint); initial full catalog export", _scenario(["1c"])),
    ("SC159", "PARTIAL", "GPS ingress: token-verified Traccar event forwarding, dedupe, minimal fields, forwarding to automations",
     "Real Traccar server and devices (BLOCKED)", _scenario(["traccar"])),
)
