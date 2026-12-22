// Import (idempotently) the separate AUTERRA corporate realm using the local Keycloak admin API.
// Prerequisite: scripts/keycloak.mjs start is running on http://127.0.0.1:8080.
// Secrets are generated/stored only under git-ignored data/ and never printed.
import { readFile, writeFile, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const root = process.cwd();
const base = process.env.KEYCLOAK_BASE || 'http://127.0.0.1:8080';
const configPath = path.join(root, 'data/local-config.json');
const templatePath = path.join(root, 'infra/keycloak/corporate-realm.json');
const envPath = path.join(root, 'data/portal.env');
const config = JSON.parse(await readFile(configPath, 'utf8'));
if (!config.keycloakAdmin || !config.keycloakAdminPassword) throw new Error('local Keycloak admin credentials are missing; run scripts/keycloak.mjs first');
if (!config.corporatePortalSecret) {
  config.corporatePortalSecret = randomBytes(32).toString('base64url');
  await writeFile(configPath, JSON.stringify(config, null, 2));
}
const template = await readFile(templatePath, 'utf8');
if (template.includes('__CORPORATE_CLIENT_SECRET__')) {
  // Only the placeholder is substituted; no real secret is placed in the tracked template.
}
const realm = template.replaceAll('__CORPORATE_CLIENT_SECRET__', config.corporatePortalSecret);
if (/__[A-Z_]+__/.test(realm)) throw new Error('unresolved realm placeholder');

const tokenResponse = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: config.keycloakAdmin, password: config.keycloakAdminPassword }),
});
if (!tokenResponse.ok) throw new Error(`Keycloak admin sign-in failed (${tokenResponse.status})`);
const token = (await tokenResponse.json()).access_token;
const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const realmName = JSON.parse(realm).realm;
const existing = await fetch(`${base}/admin/realms/${realmName}`, { headers: auth });
if (existing.status === 404) {
  const created = await fetch(`${base}/admin/realms`, { method: 'POST', headers: auth, body: realm });
  if (!created.ok) throw new Error(`corporate realm creation failed (${created.status})`);
  console.log(`created realm ${realmName}`);
} else if (existing.ok) {
  console.log(`realm ${realmName} already exists; no destructive overwrite`);
} else {
  throw new Error(`could not inspect corporate realm (${existing.status})`);
}
const discovery = await fetch(`${base}/realms/${realmName}/.well-known/openid-configuration`);
if (!discovery.ok) throw new Error(`corporate realm discovery failed (${discovery.status})`);
const doc = await discovery.json();
if (doc.issuer !== `${base}/realms/${realmName}`) throw new Error('unexpected corporate issuer');
await writeFile(envPath, [
  `AUTERRA_PORTAL_OIDC_ISSUER=${doc.issuer}`,
  'AUTERRA_PORTAL_CLIENT_ID=auterra-corporate-portal',
  `AUTERRA_PORTAL_CLIENT_SECRET=${config.corporatePortalSecret}`,
  'AUTERRA_PORTAL_REDIRECT_URI=http://127.0.0.1:3100/auth/callback',
  'AUTERRA_PORTAL_COOKIE_SECURE=false',
  `AUTERRA_BRAIN_OIDC_ISSUER=${doc.issuer}`,
  'AUTERRA_BRAIN_OIDC_AUDIENCE=auterra-corporate-portal',
  'AUTERRA_BRAIN_DATABASE_URL=postgresql://auterra:' + encodeURIComponent(config.password) + '@127.0.0.1:55432/auterra_brain_dev',
  '',
].join('\n'));
try { await access(envPath); console.log(`corporate realm ready; portal/Brain OIDC env written to ${path.relative(root, envPath)} (git-ignored)`); }
catch { throw new Error('failed to persist git-ignored portal env'); }
