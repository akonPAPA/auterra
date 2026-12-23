from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import jwt
import pytest

from auterra_brain.api import build_runtime, create_app
from auterra_brain.errors import Forbidden, Unauthenticated
from auterra_brain.keycloak import OidcJwtAuthenticator
from auterra_brain.roles import ROLE_CATALOG

ISSUER = "https://id.auterra.test/realms/auterra-corporate"
AUDIENCE = "auterra-corporate-portal"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def make_token(*, roles=("SALES",), aud=AUDIENCE, iss=ISSUER, expires_delta=60, sub="kc-user-1", step_up_scopes=None, clearance="internal", departments=("sales",)):
    now = datetime.now(timezone.utc)
    payload = {
        "iss": iss, "aud": aud, "sub": sub, "iat": int(now.timestamp()), "exp": int((now + timedelta(seconds=expires_delta)).timestamp()),
        "realm_access": {"roles": list(roles)}, "department_ids": list(departments), "clearance": clearance, "tenant_id": "t1", "email_verified": True,
    }
    if step_up_scopes is not None:
        payload["step_up_scopes"] = list(step_up_scopes)
    return jwt.encode(payload, KEY, algorithm="RS256")


def authenticator():
    return OidcJwtAuthenticator(issuer=ISSUER, audience=AUDIENCE, public_key=KEY.public_key())


def test_rs256_corporate_token_maps_roles_and_claims():
    ctx = authenticator().resolve(make_token(roles=("SALES", "ACCOUNTANT")))
    assert ctx.principal.id == "kc-user-1" and ctx.principal.tenant_id == "t1"
    assert ctx.principal.department_ids == ("sales",)
    assert {"brain.run", "brain.chat.read", "brain.tasks.read", "brain.approve"} <= ctx.principal.scopes
    assert "brain.admin" not in ctx.principal.scopes and "brain.approve.high" not in ctx.principal.scopes


def test_bad_tokens_fail_closed():
    auth = authenticator()
    for token in ("", "not-a-jwt"):
        with pytest.raises(Unauthenticated):
            auth.resolve(token)
    with pytest.raises(Unauthenticated):
        auth.resolve(make_token(aud="another-client"))
    with pytest.raises(Unauthenticated):
        auth.resolve(make_token(iss="https://evil.example/realms/other"))
    with pytest.raises(Unauthenticated):
        auth.resolve(make_token(expires_delta=-120))
    # HS256 token signed with the public key bytes must be rejected (algorithm confusion).
    hs = jwt.encode({"iss": ISSUER, "aud": AUDIENCE, "sub": "x", "iat": 1, "exp": 9999999999}, "x" * 32, algorithm="HS256")
    with pytest.raises(Unauthenticated):
        auth.resolve(hs)


def test_unknown_role_gets_no_scopes_and_step_up_claim_requires_supported_role():
    auth = authenticator()
    unknown = auth.resolve(make_token(roles=("CUSTOMER", "offline_access")))
    assert unknown.principal.scopes == frozenset()
    with pytest.raises(Forbidden):
        unknown.require("brain.run")
    sales_step = auth.resolve(make_token(roles=("SALES",), step_up_scopes=["brain.tools.invoke"]))
    assert sales_step.step_up_scopes == frozenset()
    admin = auth.resolve(make_token(roles=("TRUSTED_ADMIN",), step_up_scopes=["brain.tools.invoke"]))
    assert "brain.admin" in admin.principal.scopes and admin.step_up_scopes == frozenset({"brain.tools.invoke"})
    restricted = auth.resolve(make_token(roles=("EMPLOYEE",), clearance="root"))
    assert restricted.principal.clearance == "public"


def test_brain_api_accepts_corporate_jwt_without_static_tokens(tmp_path):
    rt = build_runtime(tmp_path / "jwt.sqlite3", tokens=None, authenticator=authenticator())
    with TestClient(create_app(rt), raise_server_exceptions=False) as c:
        assert c.get("/v1/roles").status_code == 401
        token = make_token(roles=("SALES",))
        assert c.get("/v1/roles", headers={"Authorization": f"Bearer {token}"}).status_code == 200
        tasks = c.get("/v1/tasks", headers={"Authorization": f"Bearer {token}"})
        assert tasks.status_code == 200 and tasks.json()["items"] == []
        denied = c.get("/v1/automation/settings/default", headers={"Authorization": f"Bearer {token}"})
        assert denied.status_code == 403
        bad = c.get("/v1/roles", headers={"Authorization": "Bearer invalid"})
        assert bad.status_code == 401


def test_corporate_realm_template_is_separate_and_matches_role_catalog():
    path = Path(__file__).resolve().parents[3] / "infra" / "keycloak" / "corporate-realm.json"
    realm = json.loads(path.read_text(encoding="utf-8"))
    assert realm["realm"] == "auterra-corporate"
    assert realm["registrationAllowed"] is False
    assert realm["bruteForceProtected"] is True
    assert "customer" not in {r["name"] for r in realm["roles"]["realm"]}
    assert {r["name"] for r in realm["roles"]["realm"]} == set(ROLE_CATALOG)
    portal = next(c for c in realm["clients"] if c["clientId"] == "auterra-corporate-portal")
    assert portal["publicClient"] is False and portal["standardFlowEnabled"] is True
    # Portal-native embedded login exchanges credentials server-side with this confidential client.
    assert portal["directAccessGrantsEnabled"] is True and portal["secret"] == "__CORPORATE_CLIENT_SECRET__"
    assert all("3100" in u for u in portal["redirectUris"])
    assert realm["sslRequired"] == "external"  # template is production-safe; local importer relaxes only loopback HTTP
    mappers = {m["name"]: m for m in portal["protocolMappers"]}
    assert {"auterra-realm-roles", "auterra-audience", "auterra-tenant-id", "auterra-department-ids", "auterra-clearance"} <= set(mappers)
    assert mappers["auterra-realm-roles"]["config"]["claim.name"] == "realm_access.roles"
    assert mappers["auterra-realm-roles"]["config"]["access.token.claim"] == "true"
    assert mappers["auterra-audience"]["config"]["included.client.audience"] == "auterra-corporate-portal"
