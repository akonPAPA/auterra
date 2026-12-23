"""Corporate Keycloak/OIDC access-token verification and role mapping.

Only asymmetric RS256 tokens from the configured corporate issuer are accepted.
Realm roles map through the canonical ROLE_CATALOG; no client-supplied roles,
scopes or actor IDs are trusted. Missing/unknown/expired tokens fail closed.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import jwt
from jwt import PyJWKClient

from .errors import Unauthenticated
from .roles import ROLE_CATALOG, scopes_for_roles
from .security import AuthContext, Principal

ALLOWED_ALGORITHMS = ["RS256"]


class OidcJwtAuthenticator:
    def __init__(self, *, issuer: str, audience: str, jwks_client: Any | None = None, public_key: Any | None = None,
                 tenant_default: str = "default", leeway_seconds: int = 5):
        if not issuer or not audience:
            raise ValueError("issuer and audience are required")
        self.issuer = issuer
        self.audience = audience
        self.tenant_default = tenant_default
        self.leeway = leeway_seconds
        if jwks_client is None and public_key is None:
            jwks_client = PyJWKClient(f"{issuer.rstrip('/')}/protocol/openid-connect/certs", cache_keys=True, lifespan=300)
        self.jwks_client = jwks_client
        self.public_key = public_key

    def _key(self, token: str):
        if self.public_key is not None:
            return self.public_key
        signing_key = self.jwks_client.get_signing_key_from_jwt(token)
        return signing_key.key

    def resolve(self, token: str | None) -> AuthContext:
        if not token:
            raise Unauthenticated("Bearer token is required")
        try:
            header = jwt.get_unverified_header(token)
            if header.get("alg") not in ALLOWED_ALGORITHMS:
                raise Unauthenticated("Unsupported token algorithm")
            claims = jwt.decode(
                token, self._key(token), algorithms=ALLOWED_ALGORITHMS,
                audience=self.audience, issuer=self.issuer, leeway=self.leeway,
                options={"require": ["exp", "iat", "iss", "aud", "sub"], "verify_aud": True, "verify_iss": True},
            )
        except Unauthenticated:
            raise
        except Exception:
            raise Unauthenticated("Invalid or expired corporate token")
        subject = str(claims.get("sub", "")).strip()
        if not subject:
            raise Unauthenticated("Invalid token subject")
        realm_roles = claims.get("realm_access", {}).get("roles", []) if isinstance(claims.get("realm_access"), dict) else []
        if not isinstance(realm_roles, list):
            realm_roles = []
        canonical = [r for r in realm_roles if isinstance(r, str) and r in ROLE_CATALOG]
        if not canonical:
            # Authenticated but no recognized corporate role: authenticated principal with no scopes.
            scopes: frozenset[str] = frozenset()
        else:
            scopes = scopes_for_roles(canonical)
        tenant = str(claims.get("tenant_id") or self.tenant_default)
        departments = claims.get("department_ids", [])
        if not isinstance(departments, list):
            departments = []
        clearance = str(claims.get("clearance") or "internal")
        if clearance not in {"public", "internal", "confidential", "restricted"}:
            clearance = "public"
        principal = Principal(
            id=subject, tenant_id=tenant, department_ids=tuple(str(d) for d in departments if isinstance(d, str)),
            scopes=scopes, clearance=clearance, active=claims.get("email_verified", True) is not False,
            roles=tuple(sorted(set(canonical))),
            display_name=str(claims.get("name") or claims.get("preferred_username") or claims.get("email") or ""),
        )
        step_up_roles = claims.get("step_up_scopes", [])
        step_supported = set(canonical) & {"TRUSTED_ADMIN", "SECURITY"}
        step_up = frozenset(str(x) for x in step_up_roles) if isinstance(step_up_roles, list) and step_supported else frozenset()
        return AuthContext(principal, step_up)
