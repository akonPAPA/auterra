# Local Keycloak for AUTERRA customer identity

Start with `npm run auth:start`, stop with `npm run auth:stop`, inspect with `npm run auth:status`.

The script picks a runtime automatically:

| Runtime | When | Where data lives |
|---|---|---|
| Docker Compose | Docker CLI is installed | `compose.yml` + named volume `keycloak-db` |
| Native distribution | Docker is absent (Windows/Linux) | `data/keycloak-dist` + `data/keycloak-dist/data` |

Both runtimes import the same realm template, so the application contract does not depend on the choice.
The native distribution is downloaded once (about 160 MB) into `data/keycloak-dist`, which git ignores.

## Realm `auterra`

- Public PKCE client `auterra-storefront` -> `http://127.0.0.1:3000/api/auth/callback`
- Confidential service client `auterra-backend` with `manage-users`, `view-users`, `query-users`
- Realm role `customer`, assigned to every account through the default role
- Custom profile attributes: `company_name`, `whatsapp`, `phone`

Secrets are generated into `data/local-config.json` and rendered into `data/keycloak.env` and
`data/keycloak-realm.json`. All three files are git-ignored and never printed to the terminal.

## Boundaries

This stack is development infrastructure:

- `start-dev`, plain HTTP, `verifyEmail: false`, no SMTP.
- The issuer is pinned to `http://127.0.0.1:8080` so tokens validate against one exact value.
- It must not be exposed beyond the loopback interface and must not be used as production identity.

## Known limitation

The storefront keeps the customer session in one sealed cookie **and** registers every issued session in
the commerce database (`customer_session`). Because of the registry:

- Logging out revokes the session server-side, so a copied cookie stops working immediately.
- "End other sessions" in the account cabinet revokes every other session for that customer.
- A password change revokes the sessions left open elsewhere, keeping only the current one.
- At most `MAX_SESSIONS_PER_CUSTOMER` sessions are kept per customer; the oldest are revoked as `replaced`.

Validation fails closed: if the commerce service is unreachable, a session is treated as inactive rather
than trusted. That means a commerce outage logs customers out of privileged views instead of leaving them
with unverifiable authority.

Still not implemented: a full device list with browser/OS labels, and rate limiting on session creation.
