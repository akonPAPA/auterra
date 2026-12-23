"""Canonical corporate role catalog → server-side scopes.

Keycloak realm roles are mapped to these canonical names. The catalog never
replaces per-resource ACL checks (owner/assignee/department/classification);
it defines the coarse scope envelope attached to a verified principal.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class RoleDefinition:
    id: str
    title: str
    scopes: frozenset[str]
    description: str


# Every employee can talk to their agents and invoke their allowlisted low-risk tools.
# Higher-risk tools still require approval/step-up and per-agent allowlists.
_COMMON = {"brain.run", "brain.execute", "brain.tools.invoke", "brain.chat.read", "brain.chat.write", "memory.read", "memory.write", "brain.tasks.read", "brain.tasks.write", "documents.read", "documents.write", "crm.read", "crm.write"}
_ADMIN = frozenset({
    "brain.admin", "brain.run", "brain.execute", "brain.chat.read", "brain.chat.write",
    "brain.tools.invoke", "brain.tasks.read", "brain.tasks.write", "brain.tasks.assign",
    "brain.tasks.read_all", "brain.tasks.write_all", "brain.approve", "brain.approve.high",
    "memory.read", "memory.write", "memory.publish", "memory.review", "memory.admin", "memory.manage",
    "brain.automation.read", "brain.automation.manage", "erp.reserve",
    "documents.read", "documents.write", "documents.review", "documents.publish",
    "analytics.read", "analytics.write",
    "audit.read", "crm.read", "crm.write",
    "roles.read", "roles.manage", "dashboards.manage", "automation.studio", "automation.manage", "integrations.manage", "studio.secrets.execute",
})
# ADR-0001: platform-only scopes that CEO does not inherit from the admin envelope.
_ADMIN_ONLY = {"brain.admin", "roles.manage", "automation.manage", "integrations.manage", "studio.secrets.execute"}


def _role(role_id: str, title: str, scopes: set[str] | frozenset[str], description: str) -> RoleDefinition:
    return RoleDefinition(role_id, title, frozenset(scopes), description)


ROLE_CATALOG: dict[str, RoleDefinition] = {
    "TRUSTED_ADMIN": _role("TRUSTED_ADMIN", "Trusted administrator", _ADMIN, "Platform administration; MFA/step-up and audit apply; cannot self-approve high-risk action."),
    "CEO": _role("CEO", "Chief executive", _ADMIN - _ADMIN_ONLY, "Executive read/approve/automation; no unrestricted platform administration."),
    "DEPARTMENT_HEAD": _role("DEPARTMENT_HEAD", "Department head", _COMMON | {"roles.read", "brain.execute", "brain.tools.invoke", "brain.tasks.read_all", "brain.tasks.write_all", "brain.tasks.assign", "brain.approve", "brain.chat.read", "brain.automation.read", "memory.manage", "memory.publish", "memory.review", "brain.chat.write", "documents.review", "documents.publish", "analytics.read"}, "Department-level management and approvals."),
    "SALES": _role("SALES", "Sales manager", _COMMON | {"brain.chat.read", "brain.chat.write"}, "Own chats, own/assigned tasks, scoped memory."),
    "ACCOUNTANT": _role("ACCOUNTANT", "Accountant", _COMMON | {"brain.approve", "memory.publish", "brain.automation.read", "documents.review", "documents.publish", "analytics.read"}, "Finance review and publish authority within approval bounds."),
    "WAREHOUSE": _role("WAREHOUSE", "Warehouse operator", _COMMON, "Scoped tasks/memory/chats; no approval/admin scopes."),
    "SUPPORT": _role("SUPPORT", "Support agent", _COMMON, "Scoped tasks/memory/chats."),
    "HR": _role("HR", "HR manager", _COMMON | {"roles.read", "brain.tasks.read_all", "brain.tasks.write_all", "brain.approve", "memory.review", "documents.review"}, "HR tasks and review; sensitive data still requires classification clearance."),
    "MARKETING": _role("MARKETING", "Marketing specialist", _COMMON, "Scoped tasks/memory/chats."),
    "SECURITY": _role("SECURITY", "Security officer", _COMMON | {"roles.read", "brain.approve", "brain.approve.high", "brain.automation.read", "brain.automation.manage", "brain.tools.invoke", "memory.review", "documents.review"}, "Security review/approval; admin UI remains separately authorized."),
    "AI_OPERATOR": _role("AI_OPERATOR", "AI operator", _COMMON | {"brain.execute", "brain.tools.invoke", "brain.chat.read", "brain.chat.write", "brain.automation.read", "automation.studio", "automation.manage", "studio.secrets.execute"}, "Operates agents/runs within approved scopes; cannot manage roles or approve own actions."),
    "EMPLOYEE": _role("EMPLOYEE", "Employee", _COMMON, "Baseline employee scopes."),
}


def scopes_for_roles(role_ids: list[str] | tuple[str, ...]) -> frozenset[str]:
    result: set[str] = set()
    for role_id in role_ids:
        role = ROLE_CATALOG.get(role_id)
        if role is None:
            raise ValueError(f"unknown corporate role: {role_id}")
        result.update(role.scopes)
    return frozenset(result)


def roles_catalog() -> list[dict]:
    return [{"id": r.id, "title": r.title, "description": r.description, "scopes": sorted(r.scopes)} for r in ROLE_CATALOG.values()]
