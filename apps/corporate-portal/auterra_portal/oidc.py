"""OIDC Authorization Code + PKCE client for the corporate Keycloak client."""
from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
from typing import Any, Protocol
from urllib.parse import urlencode

import httpx
import jwt
from jwt import PyJWKClient
import secrets


@dataclass(frozen=True)
class TokenSet:
    access_token: str
    principal: dict


class OidcProvider(Protocol):
    def authorization_url(self, *, state: str, nonce: str, code_challenge: str, redirect_uri: str) -> str: ...
    def exchange_code(self, *, code: str, code_verifier: str, redirect_uri: str) -> TokenSet: ...
    def password_login(self, *, username: str, password: str) -> TokenSet: ...


def pkce_pair() -> tuple[str, str]:
    # High-entropy verifier; challenge = BASE64URL(SHA256(verifier)).
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


class KeycloakOidcProvider:
    def __init__(self, *, issuer: str, client_id: str, client_secret: str, redirect_uri: str, scope: str = "openid profile email roles", timeout: float = 10.0):
        self.issuer = issuer.rstrip("/")
        self.client_id = client_id
        self.client_secret = client_secret
        self.redirect_uri = redirect_uri
        self.scope = scope
        self.token_endpoint = None
        self._http = httpx.Client(timeout=timeout)
        self._jwk_client = PyJWKClient(f"{self.issuer}/protocol/openid-connect/certs", cache_keys=True, lifespan=300)

    def _discover(self) -> dict:
        if self.token_endpoint is None:
            response = self._http.get(f"{self.issuer}/.well-known/openid-configuration")
            response.raise_for_status()
            doc = response.json()
            self.token_endpoint = doc["token_endpoint"]
        return {"token_endpoint": self.token_endpoint}

    def authorization_url(self, *, state: str, nonce: str, code_challenge: str, redirect_uri: str) -> str:
        params = {"response_type": "code", "client_id": self.client_id, "redirect_uri": redirect_uri, "scope": self.scope, "state": state, "nonce": nonce, "code_challenge": code_challenge, "code_challenge_method": "S256"}
        return f"{self.issuer}/protocol/openid-connect/auth?" + urlencode(params)

    def exchange_code(self, *, code: str, code_verifier: str, redirect_uri: str) -> TokenSet:
        endpoint = self._discover()["token_endpoint"]
        response = self._http.post(endpoint, data={"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri, "client_id": self.client_id, "client_secret": self.client_secret, "code_verifier": code_verifier})
        response.raise_for_status()
        data = response.json()
        access_token = data.get("access_token")
        id_token = data.get("id_token")
        if not access_token or not id_token:
            raise ValueError("token response missing access_token/id_token")
        claims = self._decode_id_token(id_token)
        principal = {"id": str(claims["sub"]), "name": str(claims.get("name") or claims.get("preferred_username") or claims["sub"]), "email": str(claims.get("email") or ""), "roles": list((claims.get("realm_access") or {}).get("roles", []))}
        return TokenSet(access_token=access_token, principal=principal)

    def _decode_id_token(self, id_token: str) -> dict:
        try:
            key = self._jwk_client.get_signing_key_from_jwt(id_token).key
            return jwt.decode(id_token, key, algorithms=["RS256"], audience=self.client_id, issuer=self.issuer, options={"require": ["exp", "iat", "iss", "aud", "sub"]})
        except Exception:
            raise ValueError("invalid id_token")

    def password_login(self, *, username: str, password: str) -> TokenSet:
        """Portal-native login: authenticate credentials server-side against Keycloak.

        The browser never leaves the Portal and never sees the Keycloak login page.
        Keycloak's confidential client must have Direct Access Grants enabled.
        """
        if not username or not password:
            raise ValueError("username and password are required")
        endpoint = self._discover()["token_endpoint"]
        response = self._http.post(endpoint, data={"grant_type": "password", "client_id": self.client_id, "client_secret": self.client_secret, "username": username, "password": password, "scope": self.scope})
        if response.status_code in (400, 401):
            raise ValueError("invalid credentials")
        response.raise_for_status()
        data = response.json()
        access_token, id_token = data.get("access_token"), data.get("id_token")
        if not access_token or not id_token:
            raise ValueError("token response missing access_token/id_token")
        claims = self._decode_id_token(id_token)
        principal = {"id": str(claims["sub"]), "name": str(claims.get("name") or claims.get("preferred_username") or claims["sub"]), "email": str(claims.get("email") or ""), "roles": list((claims.get("realm_access") or {}).get("roles", []))}
        return TokenSet(access_token=access_token, principal=principal)
