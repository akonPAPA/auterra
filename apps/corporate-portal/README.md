# AUTERRA Corporate Portal — separate employee app

**Current preflight build: AI inference is OFF** (`AUTERRA_BRAIN_INFERENCE_ENABLED=false`).
Portal `/settings` shows the AI Gateway as disabled and the future Qwen4/Mac Mini
contract. The live smoke defaults to asserting controlled `model_unavailable`,
no assistant message and no fabricated analysis. Set
`AUTERRA_VERIFY_EXPECT_INFERENCE=1` only for a separately approved future
inference-enabled test.

Shipped separately from the public storefront and Brain API. It has its own
OIDC login flow (Authorization Code + PKCE S256) against the corporate Keycloak
realm, its own opaque server-side session cookie, and calls Brain API with the
signed-in employee's access token (never a shared browser-visible service
token).

Implemented pages: overview/dashboard, agents, chats with durable messages,
tasks create/list, document upload/extract/publish/review/retire/search UI,
BI/KPI overview (NO_DATA shown honestly when no verified business events), role
catalog, automation modes with warning checkboxes and reason, and **Memory**.
Brain is the authority for RBAC/scopes and resource ACLs; the portal only
renders what Brain returns and escapes all dynamic text.

### Portal customization

`/app/settings` → «Интерфейс» stores per-user, server-side preferences: light /
dark / system theme, accent color (presets or custom `#RRGGBB`), density, start
page (including `/memory`), sidebar collapse, corner radius, text scale 12–18,
content width and working-area background (plain / tint / grid). Values are
strictly validated by Brain, versioned optimistically, applied live as CSS
variables and survive reload/other devices. Users can reset appearance without
resetting notifications, start page or sidebar. Existing dashboard layout
customization remains available on the dashboard itself.

### Obsidian memory

`/app/memory` shows the signed-in person's own Obsidian Markdown note and, for
department heads / CEO / platform admins, the accessible team notes. Notes are
plain `.md` files with YAML frontmatter in the Obsidian vault configured by
`AUTERRA_OBSIDIAN_VAULT` (default for the PostgreSQL/reference run:
`data/obsidian-vault`; README inside the vault explains the layout). They can
be edited directly in Obsidian, in the portal editor, or by AI agents through
the allowlisted `memory.person_read` / `memory.person_write` tools. The vault is
the source of truth: refreshes pick up direct Obsidian edits; stale portal
saves get HTTP 409 instead of overwriting them. A department head sees notes
whose department is one of their departments; CEO/admin see the whole tenant;
other employees see only their own. Agents can create memory for the current
person, or a manager's agent can create it for a person in their department
(admins may target any employee or external `user` subject).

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
OIDC. It never prints secrets. For loopback HTTP only it sets that local realm's
`sslRequired=none`, while the tracked template remains `external`. It also
ensures the portal client has access-token mappers for `realm_access.roles`,
audience `auterra-corporate-portal`, `tenant_id`, `department_ids`, and
`clearance`.

With Brain (`python -m auterra_brain`) and Portal (`python -m auterra_portal`)
running using `data/portal.env`, run the full live smoke:

```powershell
python scripts\verify-corporate-login.py
```

It creates a temporary CEO user via Admin API, submits the real Keycloak login
form with PKCE, checks the portal dashboard/roles/BI/documents upload+publish+
search/task creation through Brain with the user's Keycloak JWT, checks logout
revocation, and deletes the temporary user. For local HTTP, the script clears the Secure flag
only on its own loopback cookie jar because Keycloak 26 marks SSO cookies Secure
even on loopback HTTP; production must use HTTPS. Verified live on 2026-12-22:
all live checks PASS (including real document upload -> extract READY -> publish -> searchable).
The live smoke was also run with Brain wired to a real local Ollama model: Portal
chat created a conversation, POSTed a message through Brain RunService, got a
durable assistant reply, and the conversation page displayed both USER and
AGENT messages. Portal Brain HTTP timeout defaults to 60s and is configurable
via `AUTERRA_BRAIN_HTTP_TIMEOUT` for slower local inference.

Portal responses also set a strict CSP (`script-src 'none'`, no framing),
`nosniff`, no-referrer, no-store and HSTS only over HTTPS. Brain API likewise
enforces per-credential/IP rate limits, declared body-size limit, disabled
Swagger/OpenAPI and safe headers; shared multi-worker deploys should add an
edge/WAF limiter.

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
