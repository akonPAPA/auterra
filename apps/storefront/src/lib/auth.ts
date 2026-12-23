// Server-only OpenID Connect client for the AUTERRA storefront.
// The browser never sees a token: it receives one sealed, HttpOnly cookie and nothing else.
// Authority (subject, discount, price) is resolved from that cookie on the server, never from request JSON.
import 'server-only';
import { cookies, headers } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { cache } from 'react';
import { base64url, claimText, pkceChallenge, safeReturnTo, seal, sameSecret, subjectHash, unseal } from './session-seal';
import { clientFingerprint, describeDevice } from './device-label';

export { safeReturnTo, sameSecret, subjectHash };

export const SESSION_COOKIE = 'auterra_auth';
const FLOW_COOKIE = 'auterra_auth_flow';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const FLOW_TTL_SECONDS = 60 * 10;

/** Identity that the storefront is allowed to rely on for one request. */
export type Session = {
  sub: string;
  email: string;
  name: string;
  company: string;
  phone: string;
  whatsapp: string;
  expires_at: number;
  /** Server-side session id, checked against the registry so a cookie can be revoked before expiry. */
  sid?: string;
  /** Verified ID token, kept only to hand Keycloak an `id_token_hint` at logout. Never sent to the browser as JSON. */
  id_token?: string;
};

export type FlowState = {
  state: string;
  nonce: string;
  verifier: string;
  return_to: string;
  action: 'login' | 'update_password';
  /** Set after registration: the callback must authenticate exactly this account, not a lingering SSO identity. */
  expected_email?: string;
  created_at: number;
};

/** Read required Keycloak configuration once; a missing value is a configuration fault, not a client error. */
function config() {
  const issuer = process.env.KEYCLOAK_ISSUER;
  const clientId = process.env.KEYCLOAK_CLIENT_ID;
  const redirectUri = process.env.KEYCLOAK_REDIRECT_URI;
  if (!issuer || !clientId || !redirectUri) throw Object.assign(new Error('KEYCLOAK_NOT_CONFIGURED'), { status: 503 });
  return { issuer: issuer.replace(/\/$/, ''), clientId, redirectUri };
}

/** Read the current identity. Returns null for guests, expired sessions and tampered cookies. */
export async function readSession(): Promise<Session | null> {
  const jar = await cookies();
  const payload = unseal<Session>(jar.get(SESSION_COOKIE)?.value);
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
  if (!Number.isFinite(payload.expires_at) || payload.expires_at < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

/** True when the session was registered server-side and is still active; unregistered legacy cookies are rejected. */
export async function isSessionLive(session: Session): Promise<boolean> {
  if (!session.sid) return false;
  try {
    const response = await fetch(`${commerceUrl()}/auterra/account/sessions`, {
      method: 'PUT',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'x-auterra-gateway': gatewaySecret(), 'x-auterra-subject': subjectHash(session.sub) },
      body: JSON.stringify({ sid: session.sid }),
    });
    if (!response.ok) return false;
    const body = await response.json();
    return body?.active === true;
  } catch {
    // A registry outage must fail closed: an unverifiable session is not trusted for privileged reads.
    return false;
  }
}

/** Read a session and confirm it is still active server-side. This is the only trusted identity source.
 * Memoized per server render so one page does not query the registry once per component. */
export const readVerifiedSession = cache(async (): Promise<Session | null> => {
  const session = await readSession();
  if (!session) return null;
  return (await isSessionLive(session)) ? session : null;
});

/** Register a new session server-side and return its id; the caller stores it in the sealed cookie. */
export async function registerSession(session: Omit<Session, 'expires_at' | 'sid'>, context: { deviceLabel?: string; clientFingerprint?: string } = {}): Promise<string | null> {
  try {
    const response = await fetch(`${commerceUrl()}/auterra/account/sessions`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'x-auterra-gateway': gatewaySecret(), 'x-auterra-subject': subjectHash(session.sub) },
      // The label and fingerprint are computed server-side from request headers, never sent by the browser.
      body: JSON.stringify({
        subject_hash: subjectHash(session.sub),
        device_label: (context.deviceLabel || '').slice(0, 60),
        client_fingerprint: (context.clientFingerprint || '').slice(0, 64),
      }),
    });
    if (!response.ok) return null;
    const body = await response.json();
    return typeof body?.sid === 'string' ? body.sid : null;
  } catch {
    return null;
  }
}

/** Derive the coarse device label and address fingerprint from the incoming request headers. */
export async function sessionContext() {
  const incoming = await headers();
  const userAgent = incoming.get('user-agent');
  const forwarded = incoming.get('x-forwarded-for') || incoming.get('x-real-ip');
  return {
    deviceLabel: describeDevice(userAgent),
    clientFingerprint: clientFingerprint(forwarded),
  };
}

/** Revoke this session (or every other session) through the trusted gateway. */
export async function revokeSessions(session: Session, options: { sid?: string; keepCurrent?: boolean } = {}) {
  const response = await fetch(`${commerceUrl()}/auterra/account/sessions`, {
    method: 'DELETE',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'x-auterra-gateway': gatewaySecret(), 'x-auterra-subject': subjectHash(session.sub) },
    body: JSON.stringify(options.keepCurrent ? { keep_sid: session.sid } : { sid: options.sid ?? session.sid }),
  });
  if (!response.ok) throw Object.assign(new Error('SESSION_REVOKE_FAILED'), { status: 503 });
  return response.json();
}

/** Commerce base URL and gateway secret, read once from the server environment. */
function commerceUrl() {
  return process.env.COMMERCE_URL || 'http://127.0.0.1:9000';
}

function gatewaySecret() {
  const secret = process.env.GATEWAY_SECRET;
  if (!secret) throw Object.assign(new Error('COMMERCE_GATEWAY_NOT_CONFIGURED'), { status: 503 });
  return secret;
}

/** Persist a verified identity; only route handlers may call this because it writes cookies. */
export async function writeSession(session: Omit<Session, 'expires_at'>, ttl = SESSION_TTL_SECONDS) {
  const jar = await cookies();
  const expires_at = Math.floor(Date.now() / 1000) + ttl;
  jar.set(SESSION_COOKIE, seal({ ...session, expires_at }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ttl,
  });
}

/** Remove the storefront session without touching the upstream Keycloak session. */
export async function clearSession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

/** Build a short-lived sealed flow cookie; state and nonce prevent CSRF and token replay. */
export async function writeFlow(flow: Omit<FlowState, 'created_at'>) {
  const jar = await cookies();
  jar.set(FLOW_COOKIE, seal({ ...flow, created_at: Math.floor(Date.now() / 1000) }, 'flow'), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: FLOW_TTL_SECONDS,
  });
}

/** Read and clear the pending flow so a callback cannot be replayed. */
export async function consumeFlow(): Promise<FlowState | null> {
  const jar = await cookies();
  const flow = unseal<FlowState>(jar.get(FLOW_COOKIE)?.value, 'flow');
  jar.delete(FLOW_COOKIE);
  if (!flow) return null;
  const age = Math.floor(Date.now() / 1000) - Number(flow.created_at || 0);
  if (!Number.isFinite(age) || age < 0 || age > FLOW_TTL_SECONDS) return null;
  return flow;
}

/** Cache the discovery document for an hour; it changes only when Keycloak is reconfigured. */
let discoveryCache: { issuer: string; document: Record<string, any>; at: number } | null = null;

/** Fetch and cache the realm discovery document, including the JWKS endpoint. */
export async function discovery() {
  const { issuer } = config();
  if (discoveryCache && discoveryCache.issuer === issuer && Date.now() - discoveryCache.at < 60 * 60 * 1000) return discoveryCache.document;
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Object.assign(new Error('KEYCLOAK_UNAVAILABLE'), { status: 503 });
  const document = await response.json();
  if (document.issuer !== issuer) throw Object.assign(new Error('KEYCLOAK_ISSUER_MISMATCH'), { status: 503 });
  discoveryCache = { issuer, document, at: Date.now() };
  return document;
}

/** Begin the Authorization Code flow with PKCE and return the URL the browser must visit. */
export async function beginLogin(options: { returnTo?: string | null; loginHint?: string | null; action?: 'login' | 'update_password'; afterRegistration?: boolean } = {}) {
  const { clientId, redirectUri, issuer } = config();
  const document = await discovery();
  const state = base64url(randomBytes(32));
  const nonce = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(48));
  const returnTo = safeReturnTo(options.returnTo);
  const hint = claimText(options.loginHint, 200);
  const expectedEmail = options.afterRegistration && hint ? hint.toLowerCase() : undefined;
  await writeFlow({ state, nonce, verifier, return_to: returnTo, action: options.action === 'update_password' ? 'update_password' : 'login', expected_email: expectedEmail });

  const url = new URL(document.authorization_endpoint);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile email');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', pkceChallenge(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  if (hint) url.searchParams.set('login_hint', hint);
  if (options.action === 'update_password') url.searchParams.set('kc_action', 'UPDATE_PASSWORD');
  // login_hint alone does not stop Keycloak from reusing a lingering SSO identity; a new account must authenticate itself.
  if (expectedEmail) url.searchParams.set('prompt', 'login');
  // Force account choice on HTTPS realms so a shared browser cannot silently reuse the last identity.
  else if (new URL(issuer).protocol === 'https:') url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

/** Claims the storefront is willing to trust after signature, issuer, audience and nonce verification. */
type IdTokenClaims = {
  sub?: unknown;
  email?: unknown;
  name?: unknown;
  preferred_username?: unknown;
  given_name?: unknown;
  nonce?: unknown;
  company_name?: unknown;
  phone?: unknown;
  whatsapp?: unknown;
};

/** Exchange an authorization code for tokens and verify the ID token against the realm JWKS. */
export async function completeLogin(code: string, flow: FlowState) {
  const { clientId, redirectUri, issuer } = config();
  const document = await discovery();
  const response = await fetch(document.token_endpoint, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code,
      code_verifier: flow.verifier,
    }),
  });
  if (!response.ok) throw Object.assign(new Error('LOGIN_FAILED'), { status: 401 });
  const tokens = await response.json();
  if (typeof tokens.id_token !== 'string') throw Object.assign(new Error('LOGIN_FAILED'), { status: 401 });

  const { createRemoteJWKSet, jwtVerify } = await import('jose');
  const jwks = createRemoteJWKSet(new URL(document.jwks_uri));
  const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer, audience: clientId });
  const claims = payload as IdTokenClaims;

  // A nonce mismatch means the token was minted for a different authorization request.
  if (typeof claims.nonce !== 'string' || claims.nonce !== flow.nonce) throw Object.assign(new Error('LOGIN_FAILED'), { status: 401 });
  if (typeof claims.sub !== 'string' || !claims.sub) throw Object.assign(new Error('LOGIN_FAILED'), { status: 401 });

  return {
    sub: claims.sub,
    email: claimText(claims.email, 200),
    name: claimText(claims.name, 120) || claimText(claims.preferred_username, 120) || claimText(claims.given_name, 120),
    company: claimText(claims.company_name, 160),
    phone: claimText(claims.phone, 40),
    whatsapp: claimText(claims.whatsapp, 40),
    // Retained so logout can present a valid hint; Keycloak then skips its confirmation screen.
    id_token: tokens.id_token.slice(0, 4000),
  } satisfies Omit<Session, 'expires_at'>;
}

/** Build the Keycloak logout URL so the upstream session ends too, not only the local cookie. */
export async function logoutUrl(returnTo = '/', idToken?: string) {
  try {
    const document = await discovery();
    if (!document.end_session_endpoint) return safeReturnTo(returnTo, '/');
    const url = new URL(document.end_session_endpoint);
    url.searchParams.set('client_id', config().clientId);
    url.searchParams.set('post_logout_redirect_uri', new URL(safeReturnTo(returnTo, '/'), process.env.STOREFRONT_ORIGIN || 'http://127.0.0.1:3000').toString());
    // A verified hint removes Keycloak's "do you want to log out?" interstitial; without it the user sees a dead end.
    if (idToken) url.searchParams.set('id_token_hint', idToken);
    return url.toString();
  } catch {
    // Logging out locally must still work when Keycloak is unreachable.
    return safeReturnTo(returnTo, '/');
  }
}

/** Headers that tell commerce which verified customer is calling; absent for guests. */
export function accountHeaders(session: Session | null): Record<string, string> {
  if (!session) return {};
  return { 'x-auterra-subject': subjectHash(session.sub) };
}
