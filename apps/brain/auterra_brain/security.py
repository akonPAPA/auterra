"""Server-side principals, scopes and step-up assurance.

Tokens are opaque secrets mapped by the gateway to verified principals. The
client never supplies actor_id or scope as authority. Missing/unknown token or
inactive principal -> unauthenticated (fail closed).
"""
from __future__ import annotations

from dataclasses import dataclass, field
import hmac
from typing import Iterable

from .errors import Forbidden, Unauthenticated

CLASSIFICATION_ORDER = {"public": 0, "internal": 1, "confidential": 2, "restricted": 3}


@dataclass(frozen=True)
class Principal:
    id: str
    tenant_id: str = "default"
    department_ids: tuple[str, ...] = ()
    scopes: frozenset[str] = field(default_factory=frozenset)
    clearance: str = "internal"
    active: bool = True
    # Canonical corporate roles from the verified token; used for presentation defaults only, never for authorization.
    roles: tuple[str, ...] = ()
    # Display-only label derived from the verified token/profile; never used for authorization.
    display_name: str = ""

    def has(self, scope: str) -> bool:
        return self.active and scope in self.scopes


@dataclass(frozen=True)
class AuthContext:
    principal: Principal
    # Scope assertions that were freshly verified by the upstream step-up flow.
    step_up_scopes: frozenset[str] = field(default_factory=frozenset)

    def require(self, scope: str) -> None:
        if not self.principal.active or not self.principal.has(scope):
            raise Forbidden(f"Scope {scope!r} is required")

    def require_step_up(self, scope: str) -> None:
        self.require(scope)
        if scope not in self.step_up_scopes:
            raise Forbidden(f"Fresh step-up is required for {scope!r}")

    def can_read_classification(self, classification: str) -> bool:
        return CLASSIFICATION_ORDER.get(classification, 999) <= CLASSIFICATION_ORDER.get(self.principal.clearance, -1)


class Authenticator:
    """Maps opaque bearer tokens to AuthContext with constant-time comparisons."""

    def __init__(self, token_contexts: dict[str, AuthContext] | None = None):
        self._tokens = tuple((str(k).encode(), v) for k, v in (token_contexts or {}).items() if k)

    def resolve(self, token: str | None) -> AuthContext:
        if not token:
            raise Unauthenticated("Bearer token is required")
        candidate = token.encode()
        found: AuthContext | None = None
        for known, ctx in self._tokens:
            # Do not short-circuit comparison across entries.
            if hmac.compare_digest(known, candidate):
                found = ctx
        if found is None or not found.principal.active:
            raise Unauthenticated("Invalid or inactive principal")
        return found

    def tokens(self) -> Iterable[str]:
        return (t.decode() for t, _ in self._tokens)
