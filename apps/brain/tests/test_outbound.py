from __future__ import annotations

import hashlib
import hmac
import importlib.util
import json
from pathlib import Path

import httpx
import pytest

from auterra_brain.__main__ import N8N_SERVICE_SCOPES, wire_integrations
from auterra_brain.api import build_runtime
from auterra_brain.outbound import JOB_NAME, AutomationOutbox
from auterra_brain.security import AuthContext, Principal
from auterra_brain.workflows import lint_workflow, workflow_fingerprint

SECRET = "outbound-secret"
FACADE = "http://brain:8090/v1/integrations/n8n/webhook"
ROOT = Path(__file__).resolve().parents[3]


class Receiver:
    def __init__(self):
        self.received: list[httpx.Request] = []
        self.status = 200

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.status == -1:
            raise httpx.ConnectError("refused")
        self.received.append(request)
        return httpx.Response(self.status, json={"message": "Workflow was started"})


def _ctx(user: str, tenant: str, scopes: set[str]) -> AuthContext:
    return AuthContext(Principal(user, tenant, (), frozenset(scopes), "restricted"))


@pytest.fixture
def setup(tmp_path, clock):
    rt = build_runtime(tmp_path / "brain.sqlite3", tokens={}, clock=clock, n8n_tenant_id="t1", brain_facade_url=FACADE)
    receiver = Receiver()
    outbox = AutomationOutbox(rt.db, rt.scheduler, rt.workflows, origin="http://n8n.internal:5678", run_token="run-token", signing_secret=SECRET,
                              transport=httpx.MockTransport(receiver), clock=clock)
    manager = _ctx("u1", "t1", {"brain.automation.read", "automation.manage"})
    writer = _ctx("u2", "t1", {"brain.tasks.read", "brain.tasks.write", "documents.read", "documents.write"})
    with rt.db.tx() as conn:
        for wid, hook in (("wf-tc", "auterra/task-created"), ("wf-od", "auterra/task-overdue"), ("wf-doc", "auterra/document-uploaded")):
            conn.execute("INSERT INTO automation_templates (tenant_id,template_key,version,sha256,workflow_id,webhook_path,status,installed_by,installed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                         ("t1", wid, "1.0.0", "0" * 64, wid, hook, "REGISTERED", "u1", "2026-12-22T00:00:00Z", "2026-12-22T00:00:00Z"))
    return rt, outbox, receiver, manager, writer


def _jobs(rt) -> list[dict]:
    with rt.db.read() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM jobs WHERE job_name=? ORDER BY created_at, id", (JOB_NAME,)).fetchall()]


def test_unbound_events_are_not_queued_and_bound_ones_are_delivered_signed(setup, clock):
    rt, outbox, receiver, manager, writer = setup
    rt.tasks.create_task(writer, title="Before binding")
    assert outbox.collect() == 0 and _jobs(rt) == []

    rt.workflows.bind(manager, "task.created", "wf-tc", True)
    task = rt.tasks.create_task(writer, title="Срочно: счёт", priority="HIGH")
    clock.advance(seconds=5)
    assert outbox.collect() == 2  # overlap window re-reads the earlier task; both are now bound
    assert outbox.collect() == 0  # dedupe keys make re-scans idempotent
    result = outbox.deliver()
    assert result == {"delivered": 2, "failed": 0}
    req = next(r for r in receiver.received if json.loads(r.content)["data"]["task_id"] == task["id"])
    assert req.url.path == "/studio/webhook/auterra/task-created" and req.headers["x-auterra-run-token"] == "run-token"
    expected = hmac.new(SECRET.encode(), req.headers["x-auterra-timestamp"].encode() + b"." + req.content, hashlib.sha256).hexdigest()
    assert hmac.compare_digest(expected, req.headers["x-auterra-signature"])
    body = json.loads(req.content)
    assert body["event"] == "task.created" and body["data"]["priority"] == "HIGH" and "tenant_id" not in body
    assert {j["state"] for j in _jobs(rt)} == {"SUCCEEDED"}
    assert outbox.deliver() == {"delivered": 0, "failed": 0}


def test_failed_delivery_retries_with_backoff_and_does_not_leak(setup, clock):
    rt, outbox, receiver, manager, writer = setup
    rt.workflows.bind(manager, "task.created", "wf-tc", True)
    rt.tasks.create_task(writer, title="x")
    outbox.collect()
    receiver.status = 500
    assert outbox.deliver() == {"delivered": 0, "failed": 1}
    job = _jobs(rt)[0]
    assert job["state"] == "QUEUED" and job["last_error"] == "HTTP_500" and job["attempts"] == 1
    assert outbox.deliver() == {"delivered": 0, "failed": 0}  # backoff: not yet due
    clock.advance(seconds=5)
    receiver.status = -1
    assert outbox.deliver()["failed"] == 1 and _jobs(rt)[0]["last_error"] == "UNREACHABLE"
    clock.advance(seconds=10)
    receiver.status = 200
    assert outbox.deliver()["delivered"] == 1 and _jobs(rt)[0]["state"] == "SUCCEEDED"


def test_documents_overdue_disabled_bindings_and_tenant_isolation(setup, clock):
    rt, outbox, receiver, manager, writer = setup
    rt.workflows.bind(manager, "document.uploaded", "wf-doc", True)
    rt.workflows.bind(manager, "task.overdue", "wf-od", True)
    rt.documents.create_document(writer, filename="salary-2026.xlsx", mime="text/plain", content=b"secret", classification="confidential")
    rt.documents.create_document(writer, filename="price-list.txt", mime="text/plain", content=b"open", classification="internal")
    late = rt.tasks.create_task(writer, title="Late", due_at="2026-12-22T08:00:00Z")
    rt.tasks.create_task(writer, title="Future", due_at="2027-01-10T08:00:00Z")
    other = _ctx("u9", "t2", {"brain.tasks.read", "brain.tasks.write"})
    rt.tasks.create_task(other, title="Other tenant late", due_at="2026-12-01T08:00:00Z")
    outbox.collect()
    payloads = [j for j in _jobs(rt)]
    docs = [json.loads(j["payload_json"])["data"] for j in payloads if json.loads(j["payload_json"])["event"] == "document.uploaded"]
    assert len(docs) == 2
    confidential = next(d for d in docs if d["classification"] == "confidential")
    assert "filename" not in confidential and next(d for d in docs if d["classification"] == "internal")["filename"] == "price-list.txt"
    overdue = [json.loads(j["payload_json"])["data"]["task_id"] for j in payloads if json.loads(j["payload_json"])["event"] == "task.overdue"]
    assert overdue == [late["id"]]
    assert all(j["tenant_id"] == "t1" for j in payloads)
    clock.advance(hours=1)
    assert outbox.collect() == 0  # still overdue, same due_at → no duplicate escalation
    rt.workflows.bind(manager, "task.overdue", "wf-od", False)
    assert outbox.emit("t1", "task.overdue", "again", {}) == 0
    assert outbox.emit("t2", "document.uploaded", "x", {}) == 0


def test_dispatcher_claims_only_its_own_jobs(setup):
    rt, outbox, receiver, manager, writer = setup
    rt.scheduler.enqueue_once(tenant_id="t1", job_name="reports.nightly", dedupe_key="other-1", payload={})
    assert outbox.deliver() == {"delivered": 0, "failed": 0}
    assert rt.scheduler.claim_due("w", job_name="reports.nightly")[0]["job_name"] == "reports.nightly"


def _templates_module():
    spec = importlib.util.spec_from_file_location("auterra_n8n_templates", ROOT / "infra" / "n8n" / "templates.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_business_templates_pass_policy_and_render_cleanly(tmp_path, capsys):
    tpl = _templates_module()
    templates = tpl.load_templates()
    assert set(templates) == {"task-created-notify", "task-overdue-escalation", "document-uploaded-review", "integration-failed-alert", "daily-kpi-digest"}
    assert {k: tpl.template_problems(k, wf) for k, wf in templates.items()} == {k: [] for k in templates}
    values = {"AUTERRA_BRAIN_FACADE_URL": FACADE, "AUTERRA_N8N_WEBHOOK_SECRET": "s3cr\"et", "AUTERRA_TELEGRAM_CHAT_ID": "-100123"}
    for key, wf in templates.items():
        rendered = tpl.render(wf, values)
        assert lint_workflow(rendered, FACADE) == [] and "__AUTERRA_" not in json.dumps(rendered)
        assert workflow_fingerprint(rendered) == workflow_fingerprint(tpl.render(wf, values))
    with pytest.raises(SystemExit):
        tpl.render(templates["daily-kpi-digest"], {"AUTERRA_BRAIN_FACADE_URL": FACADE})
    unsafe = json.loads(json.dumps(templates["task-overdue-escalation"]))
    unsafe["nodes"][2]["parameters"]["secret"] = "literal"
    unsafe["nodes"][3]["parameters"]["url"] = "https://evil.test/collect"
    unsafe["nodes"][0]["parameters"]["authentication"] = "none"
    problems = " ".join(tpl.template_problems("task-overdue-escalation", unsafe))
    assert "HTTP_ONLY_TO_BRAIN_FACADE" in problems and "placeholder" in problems and "headerAuth" in problems
    assert tpl.main(["lint"]) == 0 and "OK 5 templates" in capsys.readouterr().out


def test_wire_integrations_from_env(tmp_path, clock):
    rt = build_runtime(tmp_path / "a.sqlite3", tokens={}, clock=clock)
    assert wire_integrations(rt, {}) is None and rt.n8n_gateway is None and rt.workflows.client is None and rt.telegram is None
    env = {"AUTERRA_TENANT_ID": "t1", "AUTERRA_N8N_URL": "http://n8n:5678", "AUTERRA_N8N_API_KEY": "k", "AUTERRA_N8N_WEBHOOK_SECRET": "s", "AUTERRA_N8N_RUN_TOKEN": "r",
           "AUTERRA_BRAIN_FACADE_URL": FACADE}
    outbox = wire_integrations(rt, env)
    assert isinstance(outbox, AutomationOutbox) and rt.workflows.tenant_id == "t1" and rt.workflows.facade == FACADE
    assert rt.n8n_gateway.ctx.principal.scopes == N8N_SERVICE_SCOPES and not rt.n8n_gateway.ctx.principal.has("brain.admin")
    with pytest.raises(RuntimeError):
        wire_integrations(rt, {"AUTERRA_TELEGRAM_BOT_TOKEN": "b", "AUTERRA_TELEGRAM_WEBHOOK_SECRET": "w", "AUTERRA_TELEGRAM_CHAT_AGENTS": '{"-1": "ghost"}'})
    agent = rt.agents.list()[0].id
    wire_integrations(rt, {"AUTERRA_TELEGRAM_BOT_TOKEN": "b", "AUTERRA_TELEGRAM_WEBHOOK_SECRET": "w", "AUTERRA_TELEGRAM_CHAT_AGENTS": json.dumps({"-1": agent}),
                           "AUTERRA_TELEGRAM_USERS": json.dumps({"42": {"id": "u1", "tenant_id": "t1", "roles": ["SALES"]}})})
    assert rt.telegram is not None and rt.telegram.principals_by_user["42"].principal.has("brain.chat.write")
