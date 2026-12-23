from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from auterra_brain.api import create_app
from auterra_brain.errors import Conflict, Forbidden, NotFound, ValidationFailure


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_crm_lead_lifecycle_conversion_audit_and_tenant_isolation(runtime, ctx, tokens):
    crm = runtime.crm
    lead = crm.create_lead(ctx, name="Альфа", contact="+77000000001", source="referral")
    assert lead["status"] == "NEW" and lead["version"] == 1
    with pytest.raises(Conflict):
        crm.update_lead(ctx, lead["id"], "QUALIFIED", 1)  # skip CONTACTED
    with pytest.raises(Conflict):
        crm.update_lead(ctx, lead["id"], "CONTACTED", 99)  # stale version
    lead = crm.update_lead(ctx, lead["id"], "CONTACTED", 1)
    lead = crm.update_lead(ctx, lead["id"], "QUALIFIED", lead["version"])
    with pytest.raises(Conflict):
        crm.convert_lead(ctx, lead["id"], 1)  # stale version
    converted = crm.convert_lead(ctx, lead["id"], lead["version"], client_name="Альфа ТОО")
    assert converted["lead"]["status"] == "CONVERTED" and converted["lead"]["version"] == 4
    client = converted["client"]
    assert client["status"] == "ACTIVE" and client["converted_from_lead_id"] == lead["id"] and client["name"] == "Альфа ТОО"
    with pytest.raises(Conflict):
        crm.update_lead(ctx, lead["id"], "CONTACTED", converted["lead"]["version"])  # terminal
    with pytest.raises(NotFound):
        crm.get_lead(tokens["tok-t2"], lead["id"])
    assert crm.list_leads(tokens["tok-t2"]) == [] and crm.list_clients(tokens["tok-t2"]) == []
    with pytest.raises(Forbidden):
        crm.list_leads(tokens["tok-worker"])
    actions = [e["action"] for e in runtime.audit.list(ctx, limit=50)]
    assert "crm.lead.create" in actions and "crm.lead.status" in actions and "crm.lead.convert" in actions
    client2 = crm.update_client_status(ctx, client["id"], "INACTIVE", client["version"])
    assert client2["status"] == "INACTIVE" and client2["version"] == 2
    with pytest.raises(Conflict):
        crm.update_client_status(ctx, client["id"], "ACTIVE", 1)


def test_crm_deal_funnel_and_validation(runtime, ctx, tokens):
    crm = runtime.crm
    with pytest.raises(ValidationFailure):
        crm.create_deal(ctx, title="x", currency="US")
    with pytest.raises(ValidationFailure):
        crm.create_deal(ctx, title="x", lead_id="missing")
    deal = crm.create_deal(ctx, title="Поставка", amount_minor=1500000, currency="kzt")
    assert deal["stage"] == "NEW" and deal["currency"] == "KZT" and deal["amount_minor"] == 1500000
    with pytest.raises(Conflict):
        crm.update_deal_stage(ctx, deal["id"], "WON", 1)
    version = deal["version"]
    for target in ("QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON"):
        deal = crm.update_deal_stage(ctx, deal["id"], target, version)
        version = deal["version"]
    assert deal["stage"] == "WON" and deal["version"] == 5
    with pytest.raises(Conflict):
        crm.update_deal_stage(ctx, deal["id"], "LOST", version)
    with pytest.raises(NotFound):
        crm.update_deal_stage(tokens["tok-t2"], deal["id"], "LOST", 1)


def test_crm_http_api_lifecycle_and_bad_inputs(runtime):
    with TestClient(create_app(runtime)) as c:
        r = c.post("/v1/crm/leads", headers=auth("tok-owner"), json={"name": "Бета", "contact": "beta@example.test"})
        assert r.status_code == 201
        lead = r.json()
        r = c.post(f"/v1/crm/leads/{lead['id']}/status", headers=auth("tok-owner"), json={"target": "CONTACTED", "expected_version": 1})
        assert r.status_code == 200 and r.json()["status"] == "CONTACTED"
        r = c.post(f"/v1/crm/leads/{lead['id']}/status", headers=auth("tok-owner"), json={"target": "CONTACTED", "expected_version": 1})
        assert r.status_code == 409
        assert c.get("/v1/crm/leads", headers=auth("tok-worker")).status_code == 403
        assert c.post("/v1/crm/leads", headers=auth("tok-owner"), json={"name": ""}).status_code == 422
        deal = c.post("/v1/crm/deals", headers=auth("tok-owner"), json={"title": "Сделка", "amount_minor": -1})
        assert deal.status_code == 422
        assert c.get("/v1/crm/clients", headers=auth("tok-owner")).status_code == 200
        assert c.get("/v1/crm/deals", headers=auth("tok-owner")).status_code == 200
