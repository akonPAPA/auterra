// Standalone entrypoint: `node server.mjs` (or `npm start` from this directory).
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { openLeadStore } from './src/lead-store.mjs';
import { createPortalHandler } from './src/app.mjs';

const appRoot = dirname(fileURLToPath(import.meta.url));

function positiveInt(name, fallback, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new Error(`${name} must be an integer from 1 to ${max}`);
  }
  return value;
}

let store;
try {
  const host = process.env.HOST || '0.0.0.0';
  const port = positiveInt('PORT', 4173, 65535);
  const dbPath = process.env.GUEST_PORTAL_DB || join(appRoot, 'data', 'leads.sqlite');
  const wisprTtlSeconds = positiveInt('WISPR_SESSION_TTL_SECONDS', 900, 86400);
  const allowedLoginHosts = process.env.WISPR_ALLOWED_LOGIN_HOSTS || '';
  const wisprAuthMode = (process.env.WISPR_AUTH_MODE || 'none').toLowerCase();
  const secureCookies = /^(1|true|yes)$/i.test(process.env.GUEST_PORTAL_SECURE_COOKIES || '');
  store = openLeadStore(dbPath);

  const handler = createPortalHandler({
    store,
    publicDir: join(appRoot, 'public'),
    rateLimitMax: positiveInt('GUEST_PORTAL_RATE_LIMIT', 12, 10000),
    allowedLoginHosts,
    wisprTtlMs: wisprTtlSeconds * 1000,
    wisprAuthMode,
    wisprLocalUsername: process.env.WISPR_LOCAL_USERNAME || '',
    wisprLocalPassword: process.env.WISPR_LOCAL_PASSWORD || '',
    secureCookies,
  });
  const server = http.createServer(handler);

  server.listen(port, host, () => {
    const shownHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    console.log(`AUTERRA guest portal: http://${shownHost}:${port}`);
    console.log(`Listening on ${host}:${port}; leads DB: ${resolve(dbPath)}`);
    const hosts = allowedLoginHosts.split(',').map((item) => item.trim()).filter(Boolean);
    console.log(`WISPr endpoint: /wispr; auth mode: ${wisprAuthMode}; trusted gateway hosts: ${hosts.length ? hosts.join(', ') : 'not configured (gateway redirects ignored)'}`);
  });

  const shutdown = () => {
    server.close(() => {
      try { store.close(); } catch { /* already closed */ }
      process.exit(0);
    });
    // Do not leave a captive browser hanging indefinitely during a restart.
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  console.error('AUTERRA guest portal failed to start:', error.message);
  try { store?.close(); } catch { /* ignore */ }
  process.exit(1);
}
