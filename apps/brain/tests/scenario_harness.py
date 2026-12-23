"""Synthetic scenario harness over the normative scenario catalog (AUTERRA_scenarios_v4.3.2.json).

Each check runs a real Brain runtime (SQLite, real services, fake external providers only) and proves the
part of a catalog scenario that this codebase owns. ``coverage`` is FULL only when every acceptance point the
Brain owns is exercised; otherwise PARTIAL with the uncovered remainder stated in ``gaps``. Scenarios that need
a live provider or infrastructure are BLOCKED with the reason; everything else is reported NOT_COVERED.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
import json
from pathlib import Path
from typing import Callable

import httpx
import pytest

from auterra_brain.access import KeycloakAdminClient
from auterra_brain.api import BrainRuntime, build_runtime
from auterra_brain.errors import BrainError, Conflict, Forbidden, NotFound, ValidationFailure
from auterra_brain.n8n_gateway import N8nGateway
from auterra_brain.outbound import AutomationOutbox
from auterra_brain.roles import scopes_for_roles
from auterra_brain.security import AuthContext, Principal
from auterra_brain.workflows import N8nApiClient, lint_workflow

from conftest import MutableClock, make_tokens
from test_access import FakeKeycloak
from test_adapters import SCENARIO_CHECKS as ADAPTER_CHECKS
from test_n8n_gateway import SECRET as GATEWAY_SECRET, signed
from test_outbound import Receiver
from test_workflows import FACADE, FakeN8n, _wf

ROOT = Path(__file__).resolve().parents[3]
CATALOG = ROOT / "artifacts" / "normative-v4.3.2" / "release" / "AUTERRA_scenarios_v4.3.2.json"


@dataclass
class Env:
    runtime: BrainRuntime
    clock: MutableClock
    ctx: dict[str, AuthContext] = field(default_factory=dict)

    def raises(self, exc: type[BrainError], fn: Callable, *args, **kwargs) -> None:
        with pytest.raises(exc):
            fn(*args, **kwargs)


def _role(uid: str, roles: list[str], tenant: str = "t1", step_up: tuple[str, ...] = (), departments: tuple[str, ...] = ()) -> AuthContext:
    return AuthContext(Principal(uid, tenant, departments, scopes_for_roles(roles), "confidential", roles=tuple(roles)), frozenset(step_up))


def make_env(tmp: Path) -> Env:
    clock = MutableClock()
    tokens: dict[str, AuthContext] = make_tokens()
    tokens.update({
        "admin": _role("u1", ["TRUSTED_ADMIN"], step_up=("roles.manage", "automation.manage")), "admin2": _role("u2", ["TRUSTED_ADMIN"], step_up=("roles.manage",)),
        "ceo": _role("c1", ["CEO"]), "head": _role("h1", ["DEPARTMENT_HEAD"], departments=("sales",)), "sales": _role("u3", ["SALES"], departments=("sales",)),
        "hr": _role("hr1", ["HR"]), "operator": _role("op1", ["AI_OPERATOR"], step_up=("automation.manage",)), "employee": _role("e1", ["EMPLOYEE"]),
        "admin-t2": _role("x1", ["TRUSTED_ADMIN"], tenant="t2", step_up=("roles.manage",)),
    })
    runtime = build_runtime(tmp / "brain.sqlite3", tokens=tokens, clock=clock, n8n_tenant_id="t1", brain_facade_url=FACADE)
    return Env(runtime, clock, tokens)


def _gateway(env: Env) -> N8nGateway:
    svc = AuthContext(Principal("automation:n8n", "t1", (), frozenset({"brain.tasks.write", "brain.tasks.write_all", "brain.tasks.read_all", "analytics.read"}), "internal"))
    return N8nGateway(env.runtime.db, env.runtime.tasks, env.runtime.analytics, svc, GATEWAY_SECRET, clock=env.clock)


def _with_n8n(env: Env) -> FakeN8n:
    fake = FakeN8n()
    env.runtime.workflows.client = N8nApiClient("http://n8n.internal:5678", "api-key", run_token="run-token", transport=httpx.MockTransport(fake))
    return fake


def _started_run(env: Env, ctx: AuthContext, agent: str = "executive"):
    run = env.runtime.runs.create(ctx, agent, {"query": "work"})
    return env.runtime.runs.start(ctx, run.id)


# ---------------------------------------------------------------- access & roles
def sc03_role_change_and_revocation(env: Env) -> None:
    kc = FakeKeycloak()
    env.runtime.access.client = KeycloakAdminClient("http://kc", "auterra", "brain-admin", "kc-secret", transport=httpx.MockTransport(kc))
    a = env.runtime.access
    env.raises(Forbidden, a.change, env.ctx["hr"], "u3", "WAREHOUSE", True, "HR is not an admin")
    assert kc.mutations == []
    assert a.change(env.ctx["admin"], "u3", "SALES", False, "перевод в склад")["status"] == "APPLIED"
    assert "SALES" not in kc.users["u3"]["roles"]
    pending = a.change(env.ctx["admin"], "u3", "SECURITY", True, "privileged grant")
    assert pending["status"] == "PENDING_APPROVAL" and "SECURITY" not in kc.users["u3"]["roles"]
    env.raises(Forbidden, a.decide, env.ctx["admin"], pending["request"]["id"], True, "self")
    assert a.decide(env.ctx["admin2"], pending["request"]["id"], True, "второй админ")["status"] == "APPLIED"
    a.change(env.ctx["admin"], "u2", "TRUSTED_ADMIN", False, "увольнение")
    env.raises(Conflict, a.change, env.ctx["admin2"], "u1", "TRUSTED_ADMIN", False, "last admin")
    env.raises(Forbidden, a.change, env.ctx["admin"], "u1", "SALES", True, "self change")


def sc05_ceo_privileges(env: Env) -> None:
    ceo = env.ctx["ceo"]
    assert not ceo.principal.has("roles.manage") and not ceo.principal.has("brain.admin")
    assert env.runtime.audit.page_events(ceo, limit=5)["items"] is not None
    conv = env.runtime.chat.create_conversation(env.ctx["sales"], "sales_b2b", "личный чат")
    env.raises(NotFound, env.runtime.chat.get_conversation, ceo, conv["id"])
    assert env.runtime.access.matrix(ceo)["roles"]


# ---------------------------------------------------------------- tasks & approvals
def sc34_task_create_assign_due(env: Env) -> None:
    t = env.runtime.tasks
    task = t.create_task(env.ctx["head"], title="Сверка счетов", due_at="2026-12-23T09:00:00Z", department_id="sales")
    task = t.assign(env.ctx["head"], task["id"], "u3", task["version"])
    assert [x["id"] for x in t.page_tasks(env.ctx["sales"], view="mine")["items"]] == [task["id"]]
    env.raises(Conflict, t.assign, env.ctx["head"], task["id"], "u4", 1)
    env.clock.advance(days=2)
    assert [x["id"] for x in t.page_tasks(env.ctx["sales"], view="overdue")["items"]] == [task["id"]]
    attention = {i["key"]: i["count"] for i in env.runtime.dashboards.widget_data(env.ctx["sales"], "attention", {})["data"]["items"]}
    assert attention["overdue"] == 1
    env.raises(NotFound, t.get_task, env.ctx["admin-t2"], task["id"])


def sc35_task_review_terminal_states(env: Env) -> None:
    t = env.runtime.tasks
    task = t.create_task(env.ctx["sales"], title="Подготовить КП")
    for target in ("IN_PROGRESS", "WAITING_APPROVAL", "DONE"):
        task = t.update_status(env.ctx["sales"], task["id"], target, task["version"], note=f"→ {target}")
    env.raises(Conflict, t.update_status, env.ctx["sales"], task["id"], "IN_PROGRESS", task["version"])
    env.raises(NotFound, t.update_status, env.ctx["employee"], task["id"], "CANCELLED", task["version"])
    assert [e["kind"] for e in t.events(env.ctx["sales"], task["id"])] == ["created", "status_changed", "status_changed", "status_changed"]
    assert t.get_task(env.ctx["sales"], task["id"])["allowed_transitions"] == []


def sc37_universal_command_approval(env: Env) -> None:
    owner, approver = env.ctx["tok-owner"], env.ctx["tok-u2"]
    item = env.runtime.memory.create_item(owner, title="Регламент", content="текст", scope="personal", classification="internal", source_ref="doc")
    run = _started_run(env, owner)
    inv = env.runtime.tool_service.invoke(owner, run.id, "memory.publish", {"item_id": item.id}, "k-1")
    assert inv["state"] == "WAITING_APPROVAL"
    env.raises(Forbidden, env.runtime.tool_service.decide_approval, owner, inv["approval_id"], "APPROVE")
    assert [a["id"] for a in env.runtime.tool_service.page_approvals(approver)["items"]] == [inv["approval_id"]]
    env.runtime.tool_service.decide_approval(approver, inv["approval_id"], "APPROVE")
    done = env.runtime.tool_service.invoke(owner, run.id, "memory.publish", {"item_id": item.id}, "k-1")
    assert done["state"] == "EXECUTED" and env.runtime.tool_service.invoke(owner, run.id, "memory.publish", {"item_id": item.id}, "k-1")["id"] == done["id"]


# ---------------------------------------------------------------- dashboards & KPI
def sc38_ceo_dashboard(env: Env) -> None:
    d = env.runtime.dashboards
    me = d.my_dashboard(env.ctx["ceo"])
    assert me["role"] == "CEO" and me["layout"][0]["widget"] == "kpi_cards"
    kpis = {k["id"]: k for k in d.kpi_values(env.ctx["ceo"], "week")["items"]}
    assert kpis["revenue"]["status"] == "NO_DATA" and kpis["revenue"]["value"] is None
    items = d.widget_data(env.ctx["ceo"], "attention", {})["data"]["items"]
    assert all(i["href"].startswith("/") for i in items) and {"overdue", "approvals"} <= {i["key"] for i in items}
    env.raises(Forbidden, d.widget_data, env.ctx["sales"], "kpi_cards", {})


def sc39_personal_dashboard(env: Env) -> None:
    d, sales = env.runtime.dashboards, env.ctx["sales"]
    saved = d.save_my(sales, [{"id": "a", "widget": "attention", "w": 4, "h": 1}, {"id": "b", "widget": "my_tasks", "w": 2, "h": 3}], 0)
    assert saved["source"] == "USER" and saved["layout"][1]["h"] == 3
    env.raises(Conflict, d.save_my, sales, [], 0)
    env.raises(Forbidden, d.save_my, sales, [{"id": "x", "widget": "audit_feed"}], 1)
    d.save_template(env.ctx["ceo"], "SALES", [{"id": "t", "widget": "my_tasks"}])
    assert d.reset_my(sales)["source"] == "TENANT_TEMPLATE"
    env.raises(Forbidden, d.save_template, env.ctx["sales"], "SALES", [])


def sc40_kpi_definitions_targets(env: Env) -> None:
    d = env.runtime.dashboards
    assert {k["id"] for k in d.kpi_definitions(env.ctx["ceo"])["items"]} >= {"tasks_completed", "revenue", "agent_success_rate"}
    d.set_target(env.ctx["ceo"], "tasks_completed", "week", 10)
    env.raises(ValidationFailure, d.set_target, env.ctx["ceo"], "arbitrary_sql", "week", 1)
    env.raises(Forbidden, d.set_target, env.ctx["sales"], "tasks_completed", "week", 1)
    value = {k["id"]: k for k in d.kpi_values(env.ctx["ceo"], "week")["items"]}["tasks_completed"]
    assert value["target"] == 10 and value["value"] == 0 and value["attainment"] == 0.0


# ---------------------------------------------------------------- documents, chat, AI actions
def sc42_document_quarantine_version(env: Env) -> None:
    docs, owner = env.runtime.documents, env.ctx["tok-owner"]
    q = docs.create_document(owner, filename="внешний.txt", mime="text/plain", content="Договор поставки".encode(), trust_state="untrusted")
    assert q["status"] == "QUARANTINED"
    env.raises(Conflict, docs.publish, owner, q["id"])
    reviewed = docs.review(owner, q["id"], True, "проверен вручную")
    assert reviewed["status"] != "QUARANTINED"
    d = docs.create_document(owner, filename="r.txt", mime="text/plain", content=b"SKU-42 invoice")
    assert docs.extract(owner, d["id"])["extraction_status"] == "READY"
    env.raises(NotFound, docs.get_document, env.ctx["admin-t2"], d["id"])


def sc44_document_search_retire(env: Env) -> None:
    docs, owner = env.runtime.documents, env.ctx["tok-owner"]
    d = docs.create_document(owner, filename="p.txt", mime="text/plain", content=b"Price list SKU-77 wipers")
    docs.extract(owner, d["id"])
    docs.publish(owner, d["id"])
    assert [h["id"] for h in docs.search(owner, "SKU-77")] == [d["id"]]
    docs.retire(owner, d["id"])
    assert docs.search(owner, "SKU-77") == []


def sc46_chat_consultation(env: Env) -> None:
    chat, sales = env.runtime.chat, env.ctx["tok-owner"]
    conv = chat.create_conversation(sales, "sales_b2b", "Консультация")
    result = chat.send_message(sales, conv["id"], "Какие скидки доступны?", env.runtime.inference)
    assert result["assistant_message"] is None and result["run"].state == "FAILED"
    assert [m["sender_type"] for m in chat.list_messages(sales, conv["id"])] == ["USER"]
    chat.set_paused(sales, conv["id"], True)
    env.raises(Conflict, chat.send_message, sales, conv["id"], "ещё", env.runtime.inference)
    roster = {r["agent_id"]: r for r in chat.roster(sales)}
    assert roster["sales_b2b"]["status"] == "PAUSED" and roster["sales_b2b"]["persona"]


def sc47_ai_action_lifecycle(env: Env) -> None:
    owner = env.ctx["tok-owner"]
    run = _started_run(env, owner)
    draft = env.runtime.tool_service.invoke(owner, run.id, "memory.create_draft", {"title": "Черновик", "content": "x", "scope": "personal", "classification": "internal", "source_ref": "chat://1"}, "k-d")
    assert draft["state"] == "EXECUTED"
    replay = env.runtime.tool_service.invoke(owner, run.id, "memory.create_draft", {"title": "Черновик", "content": "x", "scope": "personal", "classification": "internal", "source_ref": "chat://1"}, "k-d")
    assert replay["id"] == draft["id"] and replay["result"] == draft["result"]
    env.raises(Conflict, env.runtime.tool_service.invoke, owner, run.id, "memory.create_draft", {"title": "Другое", "content": "y", "scope": "personal", "classification": "internal", "source_ref": "chat://1"}, "k-d")


def sc48_automation_creates_task(env: Env) -> None:
    gw = _gateway(env)
    raw, ts, sig = signed(env.clock, "evt-1", "task.create", {"title": "Перезвонить клиенту", "priority": "HIGH"})
    task = gw.receive(raw, ts, sig)["result"]["task"]
    assert task["source_kind"] == "AUTOMATION" and gw.receive(raw, ts, sig)["duplicate"] is True
    bad_raw, bad_ts, bad_sig = signed(env.clock, "evt-2", "task.create", {"title": "x"}, secret="wrong")
    with pytest.raises(BrainError):
        gw.receive(bad_raw, bad_ts, bad_sig)
    assert [t["source_kind"] for t in env.runtime.tasks.page_tasks(env.ctx["ceo"], source_kind="AUTOMATION")["items"]] == ["AUTOMATION"]


def sc50_agent_stop_and_isolation(env: Env) -> None:
    owner = env.ctx["tok-owner"]
    run = env.runtime.runs.create(owner, "finance", {"query": "отчёт"})
    assert {r["agent_id"]: r for r in env.runtime.chat.roster(owner)}["finance"]["status"] == "ACTIVE"
    assert env.runtime.runs.cancel(owner, run.id).state == "CANCELLED"
    assert {r["agent_id"]: r for r in env.runtime.chat.roster(owner)}["finance"]["status"] != "ACTIVE"
    env.raises(NotFound, env.runtime.runs.get, env.ctx["tok-t2"], run.id)


def sc153_tool_allowlist(env: Env) -> None:
    owner = env.ctx["tok-owner"]
    run = _started_run(env, owner, agent="sales_b2b")
    env.raises(Forbidden, env.runtime.tool_service.invoke, owner, run.id, "erp.reserve", {"sku": "X", "qty": 1}, "k-r")
    assert "erp.reserve" in env.runtime.agents.get("executive").allowed_tools


# ---------------------------------------------------------------- automation (n8n)
def sc56_workflow_authoring_governance(env: Env) -> None:
    fake = _with_n8n(env)
    wf = env.runtime.workflows
    admin = env.ctx["admin"]
    plan = wf.register(admin, "wf2", template_key="unsafe-flow", version="1.0.0", dry_run=True, approve_sha256=None)["plan"]
    assert plan["violations"] and plan["violations"][0]["rule"] == "FORBIDDEN_NODE"
    env.raises(BrainError, wf.register, admin, "wf2", template_key="unsafe-flow", version="1.0.0", dry_run=False, approve_sha256=plan["sha256"])
    env.raises(BrainError, wf.set_active, admin, "wf1", True)
    ok = wf.register(admin, "wf1", template_key="task-notify", version="1.0.0", dry_run=True, approve_sha256=None)["plan"]
    wf.register(admin, "wf1", template_key="task-notify", version="1.0.0", dry_run=False, approve_sha256=ok["sha256"])
    wf.set_active(admin, "wf1", True)
    assert fake.workflows["wf1"]["active"] is True


def sc57_workflow_runtime_events(env: Env) -> None:
    rt, receiver = env.runtime, Receiver()
    outbox = AutomationOutbox(rt.db, rt.scheduler, rt.workflows, origin="http://n8n.internal:5678", run_token="run-token", signing_secret="s",
                              transport=httpx.MockTransport(receiver), clock=env.clock)
    with rt.db.tx() as conn:
        conn.execute("INSERT INTO automation_templates (tenant_id,template_key,version,sha256,workflow_id,webhook_path,status,installed_by,installed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                     ("t1", "wf-tc", "1.0.0", "0" * 64, "wf-tc", "auterra/task-created", "REGISTERED", "u1", "2026-12-22T00:00:00Z", "2026-12-22T00:00:00Z"))
    rt.workflows.bind(env.ctx["admin"], "task.created", "wf-tc", True)
    rt.tasks.create_task(env.ctx["sales"], title="Новый лид")
    env.clock.advance(seconds=5)
    assert outbox.collect() == 1 and outbox.collect() == 0
    receiver.status = 503
    assert outbox.deliver() == {"delivered": 0, "failed": 1}
    receiver.status = 200
    env.clock.advance(minutes=10)
    assert outbox.deliver() == {"delivered": 1, "failed": 0} and len(receiver.received) == 2
    assert receiver.received[-1].headers["x-auterra-signature"]


def sc61_audit_integrity(env: Env) -> None:
    env.runtime.dashboards.set_target(env.ctx["ceo"], "tasks_completed", "week", 5)
    env.runtime.settings.update_tenant(env.ctx["admin"], {"company_name": "AUTERRA"}, 0)
    assert env.runtime.audit.verify_chain("t1") is True
    with pytest.raises(Exception):
        with env.runtime.db.tx() as conn:
            conn.execute("UPDATE audit_log SET outcome='TAMPERED' WHERE tenant_id='t1'")
    assert env.runtime.audit.verify_chain("t1") is True


def sc67_daily_digest_template(env: Env) -> None:
    template = json.loads((ROOT / "infra" / "n8n" / "workflows" / "daily-kpi-digest.json").read_text(encoding="utf-8"))
    assert lint_workflow(template, "__AUTERRA_BRAIN_FACADE_URL__") == [] and template["active"] is False
    assert env.runtime.dashboards.kpi_values(env.ctx["ceo"], "day")["items"]


def sc75_n8n_isolation(env: Env) -> None:
    for node in ("n8n-nodes-base.code", "n8n-nodes-base.executeCommand", "n8n-nodes-community.anything"):
        assert lint_workflow(_wf("x", "x", extra_nodes=[{"name": "bad", "type": node, "parameters": {}}]), FACADE)
    outside = _wf("y", "y", extra_nodes=[{"name": "leak", "type": "n8n-nodes-base.httpRequest", "parameters": {"url": "https://evil.example/x"}}])
    assert [v["rule"] for v in lint_workflow(outside, FACADE)] == ["HTTP_ONLY_TO_BRAIN_FACADE"]
    compose = (ROOT / "infra" / "brain" / "n8n-queue.compose.yml").read_text(encoding="utf-8")
    assert "NODES_EXCLUDE" in compose and "n8n-nodes-base.code" in compose and "N8N_COMMUNITY_PACKAGES_ENABLED" in compose
    env.raises(BrainError, env.runtime.workflows.list_workflows, env.ctx["admin-t2"])


def sc77_outbox_recovery(env: Env) -> None:
    rt, receiver = env.runtime, Receiver()
    outbox = AutomationOutbox(rt.db, rt.scheduler, rt.workflows, origin="http://n8n.internal:5678", run_token="t", signing_secret="s",
                              transport=httpx.MockTransport(receiver), clock=env.clock)
    with rt.db.tx() as conn:
        conn.execute("INSERT INTO automation_templates (tenant_id,template_key,version,sha256,workflow_id,webhook_path,status,installed_by,installed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                     ("t1", "wf-doc", "1.0.0", "0" * 64, "wf-doc", "auterra/document-uploaded", "REGISTERED", "u1", "2026-12-22T00:00:00Z", "2026-12-22T00:00:00Z"))
    rt.workflows.bind(env.ctx["admin"], "document.uploaded", "wf-doc", True)
    rt.documents.create_document(env.ctx["tok-owner"], filename="a.txt", mime="text/plain", content=b"x")
    env.clock.advance(seconds=5)
    outbox.collect()
    receiver.status = -1
    assert outbox.deliver()["failed"] == 1
    receiver.status = 200
    env.clock.advance(hours=1)
    assert outbox.deliver()["delivered"] == 1 and outbox.collect() == 0 and outbox.deliver() == {"delivered": 0, "failed": 0}


def sc88_poison_and_drift_quarantine(env: Env) -> None:
    gw = _gateway(env)
    raw, ts, sig = signed(env.clock, "evt-9", "task.create", {"title": "A"})
    gw.receive(raw, ts, sig)
    raw2, ts2, sig2 = signed(env.clock, "evt-9", "task.create", {"title": "B"})
    env.raises(Conflict, gw.receive, raw2, ts2, sig2)
    raw3, ts3, sig3 = signed(env.clock, "evt-10", "task.create", {"title": "C", "created_by": "ceo"})
    env.raises(ValidationFailure, gw.receive, raw3, ts3, sig3)
    fake = _with_n8n(env)
    wf, admin = env.runtime.workflows, env.ctx["admin"]
    plan = wf.register(admin, "wf1", template_key="flow", version="1.0.0", dry_run=True, approve_sha256=None)["plan"]
    wf.register(admin, "wf1", template_key="flow", version="1.0.0", dry_run=False, approve_sha256=plan["sha256"])
    fake.workflows["wf1"]["nodes"][1]["parameters"]["url"] = FACADE + "?changed=1"
    assert wf.reconcile(admin)["quarantined"] == ["wf1"]
    env.raises(BrainError, wf.set_active, admin, "wf1", True)


def sc91_hostile_repeated_requests(env: Env) -> None:
    a = env.runtime.analytics
    first = a.ingest_event(env.ctx["admin"], event_id="o-1", event_type="order.paid", occurred_at="2026-12-22T08:00:00Z", amount_minor=1000, currency="KZT")
    assert a.ingest_event(env.ctx["admin"], event_id="o-1", event_type="order.paid", occurred_at="2026-12-22T08:00:00Z", amount_minor=1000, currency="KZT")["duplicate"] is True
    env.raises(Conflict, a.ingest_event, env.ctx["admin"], event_id="o-1", event_type="order.paid", occurred_at="2026-12-22T08:00:00Z", amount_minor=9999, currency="KZT")
    env.raises(ValidationFailure, a.ingest_event, env.ctx["admin"], event_id="o-2", event_type="order.paid", occurred_at="2026-12-22T08:00:00Z", amount_minor=10, currency="tenge")
    task = env.runtime.tasks.create_task(env.ctx["sales"], title="x")
    env.raises(NotFound, env.runtime.tasks.update_status, env.ctx["admin-t2"], task["id"], "IN_PROGRESS", 1)
    env.raises(ValidationFailure, env.runtime.tasks.create_task, env.ctx["sales"], title="x", source_run_id="run_forged")
    env.raises(ValidationFailure, env.runtime.settings.update_preferences, env.ctx["sales"], {"start_page": "javascript:alert(1)"}, None)
    assert first["duplicate"] is False


def sc140_command_dedup(env: Env) -> None:
    gw = _gateway(env)
    raw, ts, sig = signed(env.clock, "cmd-1", "task.create", {"title": "Один раз"})
    ids = {gw.receive(raw, ts, sig)["result"]["task"]["id"] for _ in range(3)}
    assert len(ids) == 1 and len(env.runtime.tasks.page_tasks(env.ctx["ceo"])["items"]) == 1


@dataclass(frozen=True)
class Check:
    scenario: str
    coverage: str  # FULL | PARTIAL
    covers: str
    gaps: str
    fn: Callable[[Env], None]


CHECKS: tuple[Check, ...] = (
    Check("SC03", "PARTIAL", "Revoke/grant via Keycloak Admin, two-person rule for privileged roles, last-admin guard, no self-change, HR cannot grant", "Live session revocation, offboarding of devices", sc03_role_change_and_revocation),
    Check("SC05", "PARTIAL", "CEO has no platform-admin/role-manage scopes, reads audit, cannot read others' private chats", "Privileged history read with stated reason", sc05_ceo_privileges),
    Check("SC34", "PARTIAL", "Create, assign with optimistic version, due/overdue views and dashboard signal, tenant isolation", "Recurring tasks", sc34_task_create_assign_due),
    Check("SC35", "PARTIAL", "State machine to DONE via review, terminal states, ACL on transitions, timeline", "Evidence attachments, reopen and override", sc35_task_review_terminal_states),
    Check("SC37", "FULL", "A2 command waits for independent approval, approver inbox, idempotent execution replay", "", sc37_universal_command_approval),
    Check("SC38", "PARTIAL", "CEO default dashboard, honest NO_DATA KPIs, attention drill-down links, widget scope enforcement", "Risk scoring model", sc38_ceo_dashboard),
    Check("SC39", "FULL", "Save/resize, optimistic version conflict, forbidden widget, tenant role template and reset", "", sc39_personal_dashboard),
    Check("SC40", "PARTIAL", "Typed KPI catalog, targets with audit, rejection of unknown KPI, NO_DATA attainment", "KPI DSL and AI configuration from Clefio", sc40_kpi_definitions_targets),
    Check("SC42", "PARTIAL", "Untrusted upload is QUARANTINED, cannot publish before review, extraction, tenant isolation", "OCR provider (BLOCKED without engine), version diff UI", sc42_document_quarantine_version),
    Check("SC44", "PARTIAL", "Publish → search → retire hides from search", "Retention schedule and archive export", sc44_document_search_retire),
    Check("SC46", "PARTIAL", "Message persisted before inference, no fabricated answer when inference is down, pause blocks sending, roster status", "Live LLM answer quality (BLOCKED without inference)", sc46_chat_consultation),
    Check("SC47", "PARTIAL", "A1 tool executes, idempotency key replay returns same result, conflicting reuse rejected", "External system effect (real ERP)", sc47_ai_action_lifecycle),
    Check("SC48", "PARTIAL", "Signed automation event creates AUTOMATION task idempotently; bad signature rejected", "Proactive pattern detection", sc48_automation_creates_task),
    Check("SC50", "PARTIAL", "Run cancel stops ACTIVE agent status, cross-tenant isolation", "Autonomy modes UI", sc50_agent_stop_and_isolation),
    Check("SC56", "PARTIAL", "Dry-run lint, approve exact SHA-256, unsafe workflow cannot be approved, unregistered cannot be activated", "AI-assisted authoring", sc56_workflow_authoring_governance),
    Check("SC57", "PARTIAL", "CRM event → signed outbound delivery, dedupe, retry after 5xx", "Execution pause/replay inside the engine", sc57_workflow_runtime_events),
    Check("SC61", "PARTIAL", "Privileged changes audited, hash chain verifies, audit log is append-only", "Incident workflow", sc61_audit_integrity),
    Check("SC67", "PARTIAL", "Daily digest template passes policy lint and reads KPIs through the facade", "Telegram delivery (BLOCKED without bot credentials)", sc67_daily_digest_template),
    Check("SC75", "PARTIAL", "Code/shell/community nodes and non-facade HTTP rejected, NODES_EXCLUDE in deploy config, engine bound to one tenant", "License review, image SCA", sc75_n8n_isolation),
    Check("SC77", "PARTIAL", "Outbox survives receiver outage and delivers exactly once after recovery", "Deadlock incident drill on PostgreSQL", sc77_outbox_recovery),
    Check("SC88", "PARTIAL", "Replay with different payload and unknown fields rejected; drifted workflow quarantined and cannot be activated", "Dead-letter UI", sc88_poison_and_drift_quarantine),
    Check("SC91", "PARTIAL", "Duplicate and conflicting commands, invalid currency, cross-tenant mutation, forged provenance, hostile preference values", "Rate limiting", sc91_hostile_repeated_requests),
    Check("SC140", "FULL", "Repeated command produces a single effect", "", sc140_command_dedup),
    Check("SC153", "FULL", "Agent cannot invoke a tool outside its allowlist; high-risk tools only on explicitly registered agents", "", sc153_tool_allowlist),
)

BLOCKED: dict[str, str] = {
    "SC02": "Keycloak/VPN/MacBook infrastructure not available in CI",
    "SC51": "Telegram Bot API credentials", "SC52": "Telegram Bot API credentials", "SC53": "Telegram Bot API credentials and speech provider",
    "SC158": "Telegram Bot API credentials",
    "SC19": "Acquiring provider sandbox", "SC20": "Kaspi Pay sandbox",
    "SC95": "Traccar server and GPS hardware", "SC96": "Traccar server and GPS hardware", "SC170": "Traccar server",
    "SC60": "Network infrastructure", "SC62": "UPS/backup hardware", "SC78": "Managed endpoint platform", "SC81": "VPN infrastructure", "SC100": "OpenVPN server",
}


def all_checks() -> tuple[Check, ...]:
    return CHECKS + tuple(Check(*entry) for entry in ADAPTER_CHECKS)


def load_catalog() -> list[dict]:
    return json.loads(CATALOG.read_text(encoding="utf-8"))["scenarios"]


def run_check(check: Check, tmp: Path) -> tuple[str, str]:
    env = make_env(tmp)
    try:
        check.fn(env)
    except BaseException as exc:  # noqa: BLE001 - report every failure kind, including pytest.fail
        return "FAIL", f"{type(exc).__name__}: {str(exc)[:300]}"
    return ("PASS_FULL" if check.coverage == "FULL" else "PASS_PARTIAL"), ""


def build_report(results: dict[str, tuple[str, str]], generated_at: datetime) -> dict:
    checks = {c.scenario: c for c in all_checks()}
    rows = []
    for s in load_catalog():
        sid = s["id"]
        if sid in results:
            status, error = results[sid]
            rows.append({"id": sid, "title": s["title"], "status": status, "covers": checks[sid].covers, "gaps": checks[sid].gaps, "error": error})
        elif sid in BLOCKED:
            rows.append({"id": sid, "title": s["title"], "status": "BLOCKED", "covers": "", "gaps": BLOCKED[sid], "error": ""})
        else:
            rows.append({"id": sid, "title": s["title"], "status": "NOT_COVERED", "covers": "", "gaps": "", "error": ""})
    totals: dict[str, int] = {}
    for r in rows:
        totals[r["status"]] = totals.get(r["status"], 0) + 1
    return {"catalog": str(CATALOG.relative_to(ROOT)).replace("\\", "/"), "generated_at": generated_at.isoformat(), "totals": totals, "scenarios": rows}


def render_markdown(report: dict) -> str:
    lines = [f"# Synthetic scenario coverage — {report['catalog']}", "", f"Generated {report['generated_at']}.", "",
             "| Status | Count |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in sorted(report["totals"].items())]
    lines += ["", "| ID | Scenario | Status | Proven | Not proven |", "|---|---|---|---|---|"]
    for r in report["scenarios"]:
        if r["status"] != "NOT_COVERED":
            lines.append(f"| {r['id']} | {r['title']} | {r['status']} | {r['covers'] or r['error']} | {r['gaps']} |")
    lines += ["", f"Scenarios without a synthetic check ({report['totals'].get('NOT_COVERED', 0)}) are outside the corporate Brain scope or not implemented yet; they are listed in the JSON report."]
    return "\n".join(lines) + "\n"
