// WISPr-compatible external captive portal helpers.
// Protocol reference: "Reyee EG WISPr Hotspot API Document" (Ruijie, 2024-07-24).
// The gateway redirects an unauthenticated client here with client_mac/login_url/etc.
// After the lead is stored, the browser is sent to login_url with username/password/next_url.
import { createHash, randomBytes } from 'node:crypto';

export const WISPR_SESSION_COOKIE = 'auterra_wispr';
export const WISPR_SESSION_FIELD = 'wispr_session';
export const WISPR_DEFAULT_TTL_MS = 15 * 60 * 1000;
export const WISPR_HTML_SLOT = '<!-- AUTERRA_WISPR_SESSION -->';

const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i;

export function newSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function cleanParam(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Parse comma-separated hosts/IPs from WISPR_ALLOWED_LOGIN_HOSTS. */
export function parseAllowedLoginHosts(raw) {
  if (Array.isArray(raw)) return raw.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  return String(raw || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
}

/**
 * Extract and validate the parameters supplied by the hotspot gateway.
 * Returns null when this is not a valid gateway redirect. In particular, login_url
 * MUST point at an explicitly allowlisted gateway host — this prevents the portal
 * from being used as an open redirect.
 */
export function parseGatewayParams(searchParams, { allowedLoginHosts = [] } = {}) {
  const clientMac = cleanParam(searchParams.get('client_mac'));
  const loginUrl = safeHttpUrl(cleanParam(searchParams.get('login_url')));
  if (!MAC_RE.test(clientMac) || !loginUrl) return null;

  const allowed = new Set(allowedLoginHosts.map((item) => item.toLowerCase()));
  if (!allowed.has(loginUrl.host.toLowerCase()) && !allowed.has(loginUrl.hostname.toLowerCase())) return null;

  const originalRaw = searchParams.get('orig_url') || searchParams.get('url') || '';
  const originalUrl = safeHttpUrl(originalRaw);
  const nasIp = cleanParam(searchParams.get('nas_ip'));
  const nasMac = cleanParam(searchParams.get('nas_mac'));
  const clientIp = cleanParam(searchParams.get('client_ip'));
  const ssid = cleanParam(searchParams.get('ssid'));

  return {
    clientMac: clientMac.toLowerCase(),
    clientIp,
    nasIp,
    nasMac: MAC_RE.test(nasMac) ? nasMac.toLowerCase() : '',
    ssid: ssid.slice(0, 128),
    origUrl: originalUrl ? originalUrl.href : '',
    loginUrl: loginUrl.href,
    logoutUrl: cleanParam(searchParams.get('logout_url')),
  };
}

/** True when a query looks like a gateway redirect, even if validation rejects it. */
export function hasGatewayParams(searchParams) {
  return ['client_mac', 'login_url', 'nas_ip', 'nas_mac'].some((name) => searchParams.has(name));
}

export function parseCookies(header) {
  const result = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

/**
 * Credentials sent to the gateway's login_url. Usernames/passwords are required by
 * the documented /ext_login interface even for the "None" authentication mode.
 *
 * none  — anonymous per-session identity derived from the random session hash;
 *         the hotspot is expected to use Authentication Type "None".
 * local — fixed credentials of a local account created on the gateway (opt-in).
 * radius is intentionally not implemented; it needs a real RADIUS integration.
 */
export function gatewayCredentials(mode, tokenHash, env = {}) {
  if (mode === 'none') {
    return { username: 'guest-' + tokenHash.slice(0, 16), password: tokenHash.slice(16, 48) };
  }
  if (mode === 'local') {
    const username = typeof env.username === 'string' ? env.username : '';
    const password = typeof env.password === 'string' ? env.password : '';
    if (!username || !password) return null;
    return { username, password };
  }
  return null;
}

/** Build the GET back to the gateway that completes authorization. */
export function buildGatewayLoginUrl(session, credentials, nextUrl = '') {
  if (!session || !session.login_url) throw new Error('session.login_url is required');
  if (!credentials || !credentials.username || !credentials.password) throw new Error('gateway credentials are required');
  const target = new URL(session.login_url);
  target.searchParams.set('username', credentials.username);
  target.searchParams.set('password', credentials.password);
  if (nextUrl) target.searchParams.set('next_url', nextUrl);
  return target.href;
}

/** Insert a short-lived session token meta tag (or nothing for a direct visit). */
export function renderPortalHtml(html, sessionToken = '') {
  if (!html.includes(WISPR_HTML_SLOT)) throw new Error('portal HTML is missing the WISPr session slot');
  const meta = sessionToken
    ? `<meta name="auterra-wispr-session" content="${sessionToken}">`
    : '';
  return html.replace(WISPR_HTML_SLOT, meta);
}

export function sessionCookie(token, { secure = false, maxAgeSeconds = 900 } = {}) {
  const parts = [
    `${WISPR_SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
