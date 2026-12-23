from __future__ import annotations

import json
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi.testclient import TestClient

from auterra_brain.access import SCOPE_CATALOG, KeycloakAdminClient
from auterra_brain.api import build_runtime, create_app
from auterra_brain.roles import ROLE_CATALOG, scopes_for_roles
from auterra_brain.security import AuthContext, Principal


class FakeKeycloak:
    def __init__(self):
        self.users = {
            "u1": {"username": "admin1", "firstName": "Avery", "lastName": "Admin", "email": "a1@example.test", "roles": {"TRUSTED_ADMIN", "default-roles-auterra"}},
            "u2": {"username": "admin2", "roles": {"TRUSTED_ADMIN"}},
            "u3": {"username": "ivan", "firstName": "Иван", "roles": {"SALES", "offline_access"}},
            "u4": {"username": "maria", "roles": {"EMPLOYEE"}},
        }
        for i in range(30):
            self.users[f"b{i:02d}"] = {"username": f"bulk{i:02d}", "roles": {"EMPLOYEE"}}
        self.mutations: list[tuple[str, str, str]] = []
        self.tokens = 0
        self.fail_mutations = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/protocol/openid-connect/token"):
            form = parse_qs(request.content.decode())
            if form.get("client_secret") != ["kc-secret"]:
                return httpx.Response(401, json={"error": "unauthorized_client", "error_description": "secret kc-secret wrong"})
            self.tokens += 1
            return httpx.Response(200, json={"access_token": "admin-token", "expires_in": 300})
        if request.headers.get("authorization") != "Bearer admin-token":
            return httpx.Response(401)
        rel = path.removeprefix("/admin/realms/auterra")
        q = request.url.params
        if rel == "/users":
            ids = sorted(u for u, d in self.users.items() if not q.get("search") or q["search"] in d["username"])
            first, mx = int(q["first"]), int(q["max"])
            return httpx.Response(200, json=[{"id": u, "username": self.users[u]["username"], "firstName": self.users[u].get("firstName"),
                                              "lastName": self.users[u].get("lastName"), "email": self.users[u].get("email"), "enabled": True} for u in ids[first:first + mx]])
        parts = rel.strip("/").split("/")
        if parts[0] == "users":
            user = self.users.get(parts[1])
            if user is None:
                return httpx.Response(404, json={"error": "User not found"})
            if len(parts) == 2:
                return httpx.Response(200, json={"id": parts[1], "username": user["username"], "enabled": True})
            if request.method == "GET":
                return httpx.Response(200, json=[{"id": f"r-{r}", "name": r} for r in sorted(user["roles"])])
            if self.fail_mutations:
                return httpx.Response(500, json={"error": "db down at 10.0.0.7"})
            for rep in json.loads(request.content):
                (user["roles"].add if request.method == "POST" else user["roles"].discard)(rep["name"])
                self.mutations.append((request.method, parts[1], rep["name"]))
            return httpx.Response(204)
        if parts[0] == "roles":
            if len(parts) == 2:
                return httpx.Response(200, json={"id": f"r-{parts[1]}", "name": parts[1]})
            members = sorted(u for u, d in self.users.items() if parts[1] in d["roles"])
            return httpx.Response(200, json=[{"id": u} for u in members[: int(q["max"])]])
        return httpx.Response(404)


def _p(uid, roles, tenant="t1"):
    return Principal(uid, tenant, (), scopes_for_roles(roles), "confidential")


@pytest.fixture
def env(tmp_path, clock):
    tokens = {
        "a1": AuthContext(_p("u1", ["TRUSTED_ADMIN"])), "a1-su": AuthContext(_p("u1", ["TRUSTED_ADMIN"]), frozenset({"roles.manage"})),
        "a2-su": AuthContext(_p("u2", ["TRUSTED_ADMIN"]), frozenset({"roles.manage"})), "hr": AuthContext(_p("u5", ["HR"])),
        "sales": AuthContext(_p("u3", ["SALES"])), "t2-su": AuthContext(_p("x1", ["TRUSTED_ADMIN"], "t2"), frozenset({"roles.manage"})),
        "ceo-su": AuthContext(_p("u8", ["CEO"]), frozenset({"roles.manage"})),
    }
    kc = FakeKeycloak()
    admin = KeycloakAdminClient("http://kc.internal", "auterra", "brain-admin", "kc-secret", transport=httpx.MockTransport(kc))
    runtime = build_runtime(tmp_path / "brain.sqlite3", tokens=tokens, clock=clock, n8n_tenant_id="t1", identity_admin=admin)
    with TestClient(create_app(runtime)) as c:
        yield c, kc, runtime


def h(t):
    return {"Authorization": f"Bearer {t}"}


def test_matrix_labels_every_scope_and_is_read_scoped(env):
    c, kc, runtime = env
    all_scopes = set().union(*(r.scopes for r in ROLE_CATALOG.values()))
    assert all_scopes <= set(SCOPE_CATALOG), all_scopes - set(SCOPE_CATALOG)
    m = c.get("/v1/roles/matrix", headers=h("hr")).json()
    assert {r["id"] for r in m["roles"]} == set(ROLE_CATALOG) and {s["category"] for s in m["scopes"]} <= set(m["categories"])
    ceo = next(r for r in m["roles"] if r["id"] == "CEO")
    assert ceo["privileged"] and "roles.manage" not in ceo["scopes"] and "roles.read" in ceo["scopes"]
    assert c.get("/v1/roles/matrix", headers=h("sales")).status_code == 403


def test_assignments_page_through_all_users_with_canonical_roles(env):
    c, kc, runtime = env
    seen, cursor = [], None
    while True:
        r = c.get("/v1/roles/assignments", params={"limit": 15, **({"cursor": cursor} if cursor else {})}, headers=h("hr")).json()
        seen += r["items"]
        cursor = r["next_cursor"]
        if not cursor:
            break
    assert len(seen) == len(kc.users) == len({u["id"] for u in seen})
    ivan = next(u for u in seen if u["id"] == "u3")
    assert ivan["roles"] == ["SALES"] and ivan["name"] == "Иван"
    assert c.get("/v1/roles/assignments?q=ivan", headers=h("hr")).json()["items"][0]["id"] == "u3"
    assert c.get("/v1/roles/assignments", headers=h("t2-su")).status_code == 503
    assert kc.tokens == 1  # service token is cached


def test_direct_grant_and_revoke_with_guards(env):
    c, kc, runtime = env
    body = {"user_id": "u3", "role": "WAREHOUSE", "reason": "перевод на склад"}
    for token, code in (("a1", 403), ("hr", 403), ("ceo-su", 403)):
        assert c.post("/v1/roles/assignments", headers=h(token), json=body).status_code == code
    assert kc.mutations == []
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json={**body, "reason": ""}).status_code == 422
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json={**body, "role": "GOD"}).status_code == 422
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json={**body, "user_id": "u1", "role": "SALES"}).status_code == 403
    r = c.post("/v1/roles/assignments", headers=h("a1-su"), json=body)
    assert r.status_code == 200 and r.json()["status"] == "APPLIED" and kc.mutations == [("POST", "u3", "WAREHOUSE")]
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json=body).status_code == 409
    assert c.post("/v1/roles/assignments/revoke", headers=h("a1-su"), json=body).json()["status"] == "APPLIED"
    assert "WAREHOUSE" not in kc.users["u3"]["roles"]
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json={**body, "user_id": "ghost"}).status_code == 404
    with runtime.db.read() as conn:
        actions = [r["action"] for r in conn.execute("SELECT action FROM audit_log WHERE tenant_id='t1'").fetchall()]
    assert "roles.grant" in actions and "roles.revoke" in actions


def test_privileged_grant_needs_independent_approval(env, clock):
    c, kc, runtime = env
    body = {"user_id": "u3", "role": "SECURITY", "reason": "назначен офицером безопасности"}
    r = c.post("/v1/roles/assignments", headers=h("a1-su"), json=body).json()
    assert r["status"] == "PENDING_APPROVAL" and kc.mutations == []
    rid = r["request"]["id"]
    assert c.post("/v1/roles/assignments", headers=h("a1-su"), json=body).status_code == 409
    assert c.post(f"/v1/roles/requests/{rid}/approve", headers=h("a1-su"), json={}).status_code == 403
    assert c.post(f"/v1/roles/requests/{rid}/approve", headers=h("hr"), json={}).status_code == 403
    assert c.post(f"/v1/roles/requests/{rid}/approve", headers=h("t2-su"), json={}).status_code == 404
    ok = c.post(f"/v1/roles/requests/{rid}/approve", headers=h("a2-su"), json={"reason": "подтверждаю"})
    assert ok.status_code == 200 and ok.json()["status"] == "APPLIED" and ok.json()["decided_by"] == "u2"
    assert "SECURITY" in kc.users["u3"]["roles"]
    assert c.post(f"/v1/roles/requests/{rid}/approve", headers=h("a2-su"), json={}).status_code == 409

    r2 = c.post("/v1/roles/assignments", headers=h("a1-su"), json={"user_id": "u4", "role": "CEO", "reason": "новый CEO"}).json()["request"]["id"]
    assert c.post(f"/v1/roles/requests/{r2}/reject", headers=h("a2-su"), json={"reason": "нет решения совета"}).json()["status"] == "REJECTED"
    r3 = c.post("/v1/roles/assignments", headers=h("a1-su"), json={"user_id": "u4", "role": "CEO", "reason": "повторно"}).json()["request"]["id"]
    clock.advance(hours=73)
    assert c.post(f"/v1/roles/requests/{r3}/approve", headers=h("a2-su"), json={}).status_code == 409
    pending = c.get("/v1/roles/requests?status=PENDING", headers=h("hr")).json()["items"]
    assert [p["id"] for p in pending] == [r3]
    assert len(c.get("/v1/roles/requests?limit=2", headers=h("hr")).json()["items"]) == 2


def test_last_admin_guard_and_identity_failures(env):
    c, kc, runtime = env
    assert c.post("/v1/roles/assignments/revoke", headers=h("a1-su"), json={"user_id": "u2", "role": "TRUSTED_ADMIN", "reason": "уволен"}).json()["status"] == "APPLIED"
    r = c.post("/v1/roles/assignments/revoke", headers=h("a2-su"), json={"user_id": "u1", "role": "TRUSTED_ADMIN", "reason": "попытка"})
    assert r.status_code == 409 and "TRUSTED_ADMIN" in kc.users["u1"]["roles"]

    rid = c.post("/v1/roles/assignments", headers=h("a1-su"), json={"user_id": "u4", "role": "SECURITY", "reason": "x-ray"}).json()["request"]["id"]
    kc.fail_mutations = True
    r = c.post(f"/v1/roles/requests/{rid}/approve", headers=h("a2-su"), json={})
    assert r.status_code == 503 and "10.0.0.7" not in r.text
    assert runtime.access.get_request(runtime.authenticator.resolve("hr"), rid)["status"] == "FAILED"
    runtime.access.client = KeycloakAdminClient("http://kc.internal", "auterra", "brain-admin", "wrong", transport=httpx.MockTransport(kc))
    r = c.get("/v1/roles/assignments", headers=h("hr"))
    assert r.status_code == 503 and "kc-secret" not in r.text
