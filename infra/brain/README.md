# AUTERRA Brain — zero-trust / edge deployment baseline

This directory is a deployment baseline, not a claim that a production cloud account
or VPN was provisioned. The local stack is verified by tests and
`scripts/check-zero-trust.py`; Cloudflare/WireGuard/Tailscale resources must be
created by the operator with real domains and credentials.

## Target topology

```text
Internet / employees
   -> Cloudflare Access + WAF/rate limit (MFA, IdP, service tokens)
   -> Cloudflare Tunnel (outbound-only cloudflared, no inbound 80/443)
   -> loopback listeners: Portal 127.0.0.1:3100, Brain 127.0.0.1:8090,
      corporate Keycloak 127.0.0.1:8080
   -> PostgreSQL 127.0.0.1:5432 (not exposed)
VPN (WireGuard/Tailscale) -> SSH/admin, Keycloak admin, database administration
```

- Never bind Brain/Portal/Keycloak/PostgreSQL to `0.0.0.0` on a public host.
- `cloudflared/config.yml` is outbound-only; replace `TUNNEL_UUID` and example
  hostnames. Keep credentials JSON outside git (mode 0600).
- Configure Cloudflare Access policies in the dashboard:
  - `portal.auterra.example`: corporate IdP + MFA, allowed groups;
  - `api.auterra.example`: Access service token or mTLS for integrations; no
    anonymous public API; add WAF rate limiting;
  - `auth.auterra.example`: OIDC endpoints must be reachable for login; protect
    Keycloak admin console via Access/VPN and never leave a default admin.
- Ensure Cloudflare forwards `X-Forwarded-Proto: https`; Brain/Portal then emit
  HSTS. Applications already emit nosniff, DENY framing, no-referrer, no-store,
  restrictive CSP and a per-worker rate limit. Add the shared edge limiter for
  multi-worker deployments.
- Keycloak production: `KC_HOSTNAME=https://auth.auterra.example`,
  `KC_PROXY_HEADERS=xforwarded`, HTTPS-only browser flow; update realm client
  redirect URIs/web origins to the real portal hostname. The tracked corporate
  template stays `sslRequired=external` (the local loopback importer relaxes it
  only for http://127.0.0.1 development).
- Use a dedicated DB role with least privilege; secrets only in root-owned
  `/etc/auterra/*.env` mode 0600. Never commit real `.env` files.

## systemd units

Copy units from `systemd/` to `/etc/systemd/system/`, create `auterra` user,
directories `/opt/auterra`, `/var/lib/auterra/{brain/documents,portal}`,
`/var/backups/auterra`, and install `env.example` / `env.portal.example` as
`/etc/auterra/brain.env` and `/etc/auterra/portal.env` (mode 0600).

```bash
systemctl daemon-reload
systemctl enable --now auterra-brain auterra-portal
systemctl enable --now auterra-backup.timer
```

Units use `ProtectSystem=strict`, `NoNewPrivileges=true`, `PrivateTmp=true`,
disabled capabilities, `UMask=0077`, and explicit writable paths. Brain needs
`AUTERRA_BRAIN_DOCUMENTS_DIR=/var/lib/auterra/brain/documents`; Portal needs
`AUTERRA_PORTAL_DATA_DIR=/var/lib/auterra/portal` and `AUTERRA_BRAIN_URL`.

The backup timer runs daily at 02:30 with `Persistent=true`. Backups contain
business data: store `/var/backups/auterra` on encrypted, access-controlled
storage and periodically run a restore drill into an isolated database:
`python -m auterra_brain.backup verify <backup-dir>` then `restore` with
`AUTERRA_BRAIN_RESTORE_DATABASE_URL` pointing to an empty test database.

## VPN-ready firewall checklist

- Deny all inbound by default; allow SSH/admin only through WireGuard/Tailscale
  private interface or an allowlisted bastion. No inbound 5432/8080/8090/3100.
- Postgres `listen_addresses='127.0.0.1'` (or private VPN interface only);
  require scram-sha-256 and per-service roles.
- Native Keycloak launch for loopback-only local verification:
  `bin/kc.bat start-dev --import-realm --http-port=8080 --http-host=127.0.0.1 --hostname=http://127.0.0.1:8080`
  (or equivalent `kc.sh`). Do not expose dev mode publicly.
- Users access the portal through Cloudflare Access/VPN; no split tunnels to
  arbitrary public ports; MFA required in Keycloak corporate realm.

## Local readiness check

With local services running:

```powershell
python scripts\check-zero-trust.py
```

It checks Brain/Portal/Keycloak/PostgreSQL listeners are loopback-only
(`--allow-private` allows RFC1918/Tailscale CGNAT binds for VPN deployments),
verifies health and security headers, and checks corporate realm discovery.
The check is read-only and does not prove Cloudflare/VPN resources exist;
those require operator provisioning and a separate external verification.
