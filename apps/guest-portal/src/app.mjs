// HTTP application for the AUTERRA guest portal: static branded page + lead intake API.
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { validateLead } from './validation.mjs';
import {
  WISPR_DEFAULT_TTL_MS,
  WISPR_SESSION_COOKIE,
  WISPR_SESSION_FIELD,
  buildGatewayLoginUrl,
  gatewayCredentials,
  hashToken,
  hasGatewayParams,
  newSessionToken,
  parseAllowedLoginHosts,
  parseCookies,
  parseGatewayParams,
  renderPortalHtml,
  sessionCookie,
} from './wispr.mjs';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
});

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Load the small, explicitly bounded set of public files once at startup. */
function loadStaticFiles(publicDir) {
  const files = new Map();
  for (const entry of readdirSync(publicDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const type = MIME_TYPES[extname(entry.name).toLowerCase()] || 'application/octet-stream';
    files.set('/' + entry.name, { content: readFileSync(join(publicDir, entry.name)), type });
  }
  if (!files.has('/index.html')) throw new Error('public/index.html is missing');
  return files;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, extraHeaders = {}) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // curl / native forms / server-side checks
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Read a JSON body with a hard byte cap. Distinguishes the error cases for the HTTP response. */
function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (type !== 'application/json') {
      const error = new Error('unsupported media type');
      error.code = 'UNSUPPORTED_MEDIA_TYPE';
      reject(error);
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (code) => {
      if (settled) return;
      settled = true;
      const error = new Error(code);
      error.code = code;
      reject(error);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail('PAYLOAD_TOO_LARGE');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const error = new Error('invalid json');
        error.code = 'INVALID_JSON';
        reject(error);
      }
    });
    req.on('error', () => fail('REQUEST_ERROR'));
    req.on('aborted', () => fail('REQUEST_ERROR'));
  });
}

/**
 * Build an http.RequestListener.
 * Options are injectable so the tests can use a temporary database and a deterministic clock.
 */
export function createPortalHandler({
  store,
  publicDir,
  maxBodyBytes = 16 * 1024,
  rateLimitMax = 12,
  rateLimitWindowMs = 10 * 60 * 1000,
  allowedLoginHosts = [],
  wisprTtlMs = WISPR_DEFAULT_TTL_MS,
  wisprAuthMode = 'none',
  wisprLocalUsername = '',
  wisprLocalPassword = '',
  secureCookies = false,
  now = () => Date.now(),
  log = () => {},
} = {}) {
  if (!store) throw new Error('store is required');
  if (!publicDir) throw new Error('publicDir is required');
  const authMode = String(wisprAuthMode).toLowerCase();
  if (!['none', 'local', 'off'].includes(authMode)) {
    throw new Error('WISPR_AUTH_MODE must be one of: none, local, off');
  }
  if (authMode === 'local' && (!wisprLocalUsername || !wisprLocalPassword)) {
    throw new Error('WISPR_AUTH_MODE=local requires WISPR_LOCAL_USERNAME and WISPR_LOCAL_PASSWORD');
  }
  const trustedGatewayHosts = parseAllowedLoginHosts(allowedLoginHosts);
  const files = loadStaticFiles(publicDir);
  const recentSubmissions = new Map();

  function allowSubmission(ip) {
    const t = now();
    const cutoff = t - rateLimitWindowMs;
    const kept = (recentSubmissions.get(ip) || []).filter((stamp) => stamp > cutoff);
    if (kept.length >= rateLimitMax) {
      recentSubmissions.set(ip, kept);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((kept[0] + rateLimitWindowMs - t) / 1000)) };
    }
    kept.push(t);
    recentSubmissions.set(ip, kept);
    // Bound memory: stale IPs are pruned once the map grows unusually large.
    if (recentSubmissions.size > 2048) {
      for (const [key, stamps] of recentSubmissions) {
        if (!stamps.some((stamp) => stamp > cutoff)) recentSubmissions.delete(key);
      }
    }
    return { allowed: true };
  }

  async function handleLead(req, res) {
    if (!sameOrigin(req)) {
      sendJson(res, 403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
      log('lead_rejected', { reason: 'origin' });
      return;
    }

    const ip = req.socket.remoteAddress || 'unknown';
    const limit = allowSubmission(ip);
    if (!limit.allowed) {
      sendJson(res, 429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(limit.retryAfterSeconds) });
      log('lead_rejected', { reason: 'rate_limit' });
      return;
    }

    let input;
    try {
      input = await readJsonBody(req, maxBodyBytes);
    } catch (error) {
      const status = error.code === 'PAYLOAD_TOO_LARGE' ? 413 : error.code === 'UNSUPPORTED_MEDIA_TYPE' ? 415 : 400;
      sendJson(res, status, {
        ok: false,
        error: error.code === 'PAYLOAD_TOO_LARGE' ? 'PAYLOAD_TOO_LARGE' : error.code === 'UNSUPPORTED_MEDIA_TYPE' ? 'UNSUPPORTED_MEDIA_TYPE' : 'INVALID_JSON',
      });
      log('lead_rejected', { reason: error.code || 'body' });
      return;
    }

    // Honeypot: a bot fills a field hidden from people. Return a neutral success and store nothing.
    if (input && typeof input === 'object' && typeof input.website === 'string' && input.website.trim() !== '') {
      sendJson(res, 200, { ok: true });
      log('lead_rejected', { reason: 'honeypot' });
      return;
    }

    const result = validateLead(input);
    if (!result.ok) {
      sendJson(res, 422, { ok: false, error: 'VALIDATION_FAILED', errors: result.errors });
      log('lead_rejected', { reason: 'validation' });
      return;
    }

    try {
      const submissionTime = new Date(now());
      const bodyToken = input && typeof input[WISPR_SESSION_FIELD] === 'string'
        ? input[WISPR_SESSION_FIELD].trim()
        : '';
      let sessionToken = bodyToken;

      // Cookie is a fallback for browsers that drop the meta value. Ignore a stale
      // cookie for direct visitors; only the explicit body token reports expiry.
      if (!sessionToken && authMode !== 'off') {
        const cookieToken = parseCookies(req.headers.cookie)[WISPR_SESSION_COOKIE] || '';
        if (cookieToken && store.getPortalSession(hashToken(cookieToken), submissionTime)) sessionToken = cookieToken;
      }

      if (sessionToken && authMode !== 'off') {
        const tokenHash = hashToken(sessionToken);
        const session = store.getPortalSession(tokenHash, submissionTime);
        if (!session) {
          sendJson(res, 409, { ok: false, error: 'WISPR_SESSION_EXPIRED' });
          log('wispr_rejected', { reason: 'session_expired' });
          return;
        }
        const credentials = gatewayCredentials(authMode, tokenHash, {
          username: wisprLocalUsername,
          password: wisprLocalPassword,
        });
        if (!credentials) {
          sendJson(res, 503, { ok: false, error: 'WISPR_AUTH_NOT_CONFIGURED' });
          log('wispr_error', { reason: 'credentials' });
          return;
        }
        const redirectUrl = buildGatewayLoginUrl(session, credentials, session.orig_url || '');
        const saved = store.completePortalSession(tokenHash, result.value, submissionTime);
        if (!saved.ok) {
          sendJson(res, 409, { ok: false, error: 'WISPR_SESSION_EXPIRED' });
          log('wispr_rejected', { reason: 'session_expired' });
          return;
        }
        sendJson(
          res,
          201,
          { ok: true, id: saved.id, redirect_url: redirectUrl },
          { 'Set-Cookie': sessionCookie('', { secure: secureCookies, maxAgeSeconds: 0 }) },
        );
        log('lead_saved_wispr', { id: saved.id });
        return;
      }

      const saved = store.createLead(result.value, submissionTime);
      sendJson(res, 201, { ok: true, id: saved.id });
      log('lead_saved', { id: saved.id });
    } catch (error) {
      // Never log the submitted values: they contain personal data.
      log('lead_error', { name: error.name });
      sendJson(res, 500, { ok: false, error: 'STORAGE_ERROR' });
    }
  }

  return async function portalHandler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);

    try {
      const url = new URL(req.url || '/', 'http://portal.local');
      const path = url.pathname;
      const method = req.method || 'GET';

      if (path === '/healthz') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET, HEAD' });
          return;
        }
        const payload = { ok: true, service: 'auterra-guest-portal' };
        if (method === 'HEAD') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end();
        } else sendJson(res, 200, payload);
        return;
      }

      if (path === '/api/leads') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' }, { Allow: 'POST' });
          return;
        }
        await handleLead(req, res);
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendText(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
        return;
      }

      const isPortalPage = path === '/' || path === '/index.html' || path === '/wispr' || path === '/wispr/';
      const file = isPortalPage ? files.get('/index.html') : files.get(path);
      if (!file) {
        sendText(res, 404, 'Not Found');
        return;
      }

      let body = file.content;
      const extraHeaders = {};
      if (isPortalPage) {
        let sessionToken = '';
        if (method === 'GET' && hasGatewayParams(url.searchParams)) {
          if (authMode === 'off') {
            log('wispr_rejected', { reason: 'disabled' });
          } else {
            const gateway = parseGatewayParams(url.searchParams, { allowedLoginHosts: trustedGatewayHosts });
            if (!gateway) {
              log('wispr_rejected', { reason: 'invalid_or_untrusted' });
            } else {
              const token = newSessionToken();
              try {
                store.createPortalSession(
                  { tokenHash: hashToken(token), ...gateway },
                  new Date(now()),
                  wisprTtlMs,
                );
                sessionToken = token;
                extraHeaders['Set-Cookie'] = sessionCookie(token, {
                  secure: secureCookies,
                  maxAgeSeconds: Math.floor(wisprTtlMs / 1000),
                });
                log('wispr_session_created', {});
              } catch (error) {
                log('wispr_error', { name: error?.name });
              }
            }
          }
        }
        body = Buffer.from(renderPortalHtml(file.content.toString('utf8'), sessionToken), 'utf8');
      }
      res.writeHead(200, {
        'Content-Type': file.type,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        ...extraHeaders,
      });
      res.end(method === 'HEAD' ? undefined : body);
    } catch (error) {
      log('request_error', { name: error?.name });
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR' });
      else res.end();
    }
  };
}
