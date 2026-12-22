# AUTERRA Corporate Portal — separate employee app

Shipped separately from the public storefront and Brain API. It has its own
OIDC login flow (Authorization Code + PKCE S256) against the corporate Keycloak
realm, its own opaque server-side session cookie, and calls Brain API with the
signed-in employee's access token (never a shared browser-visible service
token).

Implemented pages: overview/dashboard, agents, chats with durable messages,
tasks create/list, document list, BI/KPI overview (NO_DATA shown honestly when
no verified business events), role catalog, automation modes with warning
checkboxes and reason. Brain is the authority for RBAC/scopes and resource ACLs; the portal
only renders what Brain returns and escapes all dynamic text.

Configure environment and start locally (no secrets in source):

- `AUTERRA_PORTAL_OIDC_ISSUER=https://<keycloak>/realms/auterra-corporate`
- `AUTERRA_PORTAL_CLIENT_ID=auterra-corporate-portal`
- `AUTERRA_PORTAL_CLIENT_SECRET=...`
- `AUTERRA_PORTAL_REDIRECT_URI=http://127.0.0.1:3100/auth/callback`
- `AUTERRA_PORTAL_COOKIE_SECURE=false` only for localhost HTTP development

When local Keycloak (`scripts/keycloak.mjs start`) is running, run
`node scripts/keycloak-corporate-import.mjs`: it creates the separate
`auterra-corporate` realm idempotently via the Keycloak Admin API, generates the
confidential client secret only under git-ignored `data/`, verifies the issuer
discovery document, and writes git-ignored `data/portal.env` for Portal/Brain
OIDC. It never prints secrets.

```powershell
cd apps\corporate-portal
python -m auterra_portal
```

Tests use an injected OIDC provider and Brain client: they exercise PKCE login
state/single-use/expiry, session cookie/server-side revocation, HTML escaping,
task/chat creation, automation warning rejection/ack, and Brain 401 redirect.
No real Keycloak, browser or production data is touched by the tests.

Limits: the Keycloak local runner/compose import wiring for
`infra/keycloak/corporate-realm.json` is not yet changed here (other agent had
uncommitted edits); the portal has no separate admin UI for user creation yet
(users are managed in Keycloak); rich dashboard charts/KPI reports, document
center and local inference/Telegram UI are subsequent MVP slices.
