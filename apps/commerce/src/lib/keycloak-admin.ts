// Minimal Keycloak Admin REST client used only to provision and update customer identities.
// The service account token is cached in memory and never logged, returned or written to disk.
type Token = { access_token: string; expires_at: number };
let cached: Token | null = null;

/** Read the service-account configuration; a missing value is a configuration fault, not a client error. */
function config() {
  const url = (process.env.KEYCLOAK_URL || '').replace(/\/$/, '');
  const realm = process.env.KEYCLOAK_REALM;
  const clientId = process.env.KEYCLOAK_BACKEND_CLIENT_ID;
  const clientSecret = process.env.KEYCLOAK_BACKEND_CLIENT_SECRET;
  if (!url || !realm || !clientId || !clientSecret) throw Object.assign(new Error('KEYCLOAK_NOT_CONFIGURED'), { status: 503 });
  return { url, realm, clientId, clientSecret };
}

/** Obtain a short-lived service-account token using the client credentials grant. */
async function token() {
  if (cached && cached.expires_at > Date.now() + 30000) return cached.access_token;
  const { url, realm, clientId, clientSecret } = config();
  const response = await fetch(`${url}/realms/${realm}/protocol/openid-connect/token`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  });
  if (!response.ok) throw Object.assign(new Error('KEYCLOAK_UNAVAILABLE'), { status: 503 });
  const body = await response.json();
  if (typeof body.access_token !== 'string') throw Object.assign(new Error('KEYCLOAK_UNAVAILABLE'), { status: 503 });
  cached = { access_token: body.access_token, expires_at: Date.now() + Math.max(30, Number(body.expires_in) || 60) * 1000 };
  return cached.access_token;
}

/** Call the realm admin API and translate upstream failures into bounded status codes. */
async function admin(path: string, init: RequestInit = {}) {
  const { url, realm } = config();
  const response = await fetch(`${url}/admin/realms/${realm}${path}`, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...init.headers },
  });
  return response;
}

export type ProvisionInput = {
  email: string;
  name: string;
  company: string;
  phone: string;
  whatsapp: string;
  password: string;
};

/** True when Keycloak is configured; lets routes degrade explicitly instead of throwing opaque errors. */
export function keycloakConfigured() {
  try { config(); return true; } catch { return false; }
}

/** Create a realm user with permanent credentials and the customer's profile attributes. */
export async function createCustomer(input: ProvisionInput) {
  const response = await admin('/users', {
    method: 'POST',
    body: JSON.stringify({
      username: input.email,
      email: input.email,
      firstName: input.name.split(/\s+/)[0].slice(0, 60),
      lastName: input.name.split(/\s+/).slice(1).join(' ').slice(0, 60) || '—',
      enabled: true,
      emailVerified: false,
      attributes: {
        company_name: [input.company].filter(Boolean),
        phone: [input.phone].filter(Boolean),
        whatsapp: [input.whatsapp].filter(Boolean),
      },
      credentials: [{ type: 'password', value: input.password, temporary: false }],
    }),
  });
  if (response.status === 409) throw Object.assign(new Error('EMAIL_TAKEN'), { status: 409 });
  if (!response.ok) throw Object.assign(new Error('KEYCLOAK_WRITE_FAILED'), { status: 503 });
  const location = response.headers.get('location') || '';
  const id = location.split('/').pop();
  if (!id) throw Object.assign(new Error('KEYCLOAK_WRITE_FAILED'), { status: 503 });
  return id;
}

/** Read a realm user by id, including the profile attributes mirrored locally. */
export async function readCustomer(userId: string) {
  const response = await admin(`/users/${encodeURIComponent(userId)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error('KEYCLOAK_READ_FAILED'), { status: 503 });
  return response.json();
}

/** Update the mutable profile attributes after a customer edits their own record. */
export async function updateCustomerProfile(userId: string, input: { name: string; company: string; phone: string; whatsapp: string }) {
  const current = await readCustomer(userId);
  if (!current) return false;
  const response = await admin(`/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      firstName: input.name.split(/\s+/)[0].slice(0, 60),
      lastName: input.name.split(/\s+/).slice(1).join(' ').slice(0, 60) || current.lastName || '—',
      attributes: {
        ...(current.attributes || {}),
        company_name: [input.company].filter(Boolean),
        phone: [input.phone].filter(Boolean),
        whatsapp: [input.whatsapp].filter(Boolean),
      },
    }),
  });
  if (!response.ok) throw Object.assign(new Error('KEYCLOAK_WRITE_FAILED'), { status: 503 });
  return true;
}

/** Clear the cached service token; used by tests and after a realm change. */
export function resetKeycloakTokenCache() {
  cached = null;
}
