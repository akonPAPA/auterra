import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLeadStore } from '../src/lead-store.mjs';
import { createPortalHandler } from '../src/app.mjs';

const publicDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'public');
const NOW = Date.UTC(2026, 11, 21, 6, 0, 0);
const payload = {
  email: '  Anna@Example.KZ ',
  company: '  ТОО   «Вектор» ',
  position: '  Коммерческий   директор ',
  phone: '+7 (701) 555-01-02',
  consent: true,
};

async function startPortal(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'auterra-guest-portal-test-'));
  const store = openLeadStore(join(dir, 'leads.sqlite'));
  const handler = createPortalHandler({ store, publicDir, now: () => NOW, rateLimitMax: 100, ...options });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { baseUrl, store };
}

function post(baseUrl, body, headers = {}) {
  return fetch(baseUrl + '/api/leads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('serves the branded page and assets with strict headers', async (t) => {
  const { baseUrl } = await startPortal(t);
  const page = await fetch(baseUrl + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await page.text();
  assert.match(html, /AUTERRA/);
  assert.match(html, /id="guest-form"/);
  for (const field of ['email', 'company', 'position', 'phone']) assert.match(html, new RegExp(`name="${field}"`));
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/, 'page must not depend on external resources');

  for (const [path, type] of [['/portal.css', /text\/css/], ['/portal.js', /javascript/], ['/logo.svg', /image\/svg\+xml/], ['/privacy.html', /text\/html/], ['/favicon.svg', /image\/svg\+xml/]]) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), type, path);
    assert.ok((await response.text()).length > 20, path);
  }

  const health = await fetch(baseUrl + '/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: 'auterra-guest-portal' });

  for (const path of ['/server.mjs', '/package.json', '/../server.mjs', '/%2e%2e%2fserver.mjs', '/data/leads.sqlite', '/api/leads']) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status === 404 || response.status === 405, true, `${path} should not be served (${response.status})`);
    assert.doesNotMatch(await response.text(), /guest_leads|createPortalHandler/);
  }
});

test('stores a valid lead and returns no personal data in the response', async (t) => {
  const { baseUrl, store } = await startPortal(t);
  const response = await post(baseUrl, payload);
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.match(body.id, /^[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(body).includes('Anna'), false);
  assert.equal(store.countLeads(), 1);
  const [lead] = store.listLeads();
  assert.deepEqual({ ...lead, id: undefined }, {
    id: undefined,
    created_at: '2026-12-21T06:00:00.000Z',
    email: 'anna@example.kz',
    company: 'ТОО «Вектор»',
    position: 'Коммерческий директор',
    phone: '+77015550102',
    consent_at: '2026-12-21T06:00:00.000Z',
  });
});

test('invalid submissions return field errors and are not stored', async (t) => {
  const { baseUrl, store } = await startPortal(t);
  const response = await post(baseUrl, { email: 'bad', company: '', position: '', phone: '123', consent: false });
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'VALIDATION_FAILED');
  assert.deepEqual(Object.keys(body.errors).sort(), ['company', 'consent', 'email', 'phone', 'position']);
  assert.equal(store.countLeads(), 0);
});

test('honeypot and cross-origin requests are rejected without storing', async (t) => {
  const { baseUrl, store } = await startPortal(t);
  const bot = await post(baseUrl, { ...payload, website: 'https://spam.example' });
  assert.equal(bot.status, 200);
  assert.deepEqual(await bot.json(), { ok: true });

  const evil = await post(baseUrl, payload, { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).error, 'ORIGIN_NOT_ALLOWED');

  const sameOrigin = await post(baseUrl, payload, { origin: baseUrl });
  assert.equal(sameOrigin.status, 201);
  assert.equal(store.countLeads(), 1);
});

test('rejects unsupported content types, malformed JSON and oversized bodies', async (t) => {
  const { baseUrl, store } = await startPortal(t);

  const formPost = await fetch(baseUrl + '/api/leads', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a%40b.kz' });
  assert.equal(formPost.status, 415);

  const malformed = await post(baseUrl, '{"email":');
  assert.equal(malformed.status, 400);

  const huge = await post(baseUrl, JSON.stringify({ ...payload, padding: 'x'.repeat(17 * 1024) }));
  assert.equal(huge.status, 413);
  assert.equal((await huge.json()).error, 'PAYLOAD_TOO_LARGE');
  assert.equal(store.countLeads(), 0);

  const getLeads = await fetch(baseUrl + '/api/leads');
  assert.equal(getLeads.status, 405);
  assert.equal(store.countLeads(), 0);
});

test('rate limiter returns 429 with Retry-After after the configured maximum', async (t) => {
  const { baseUrl, store } = await startPortal(t, { rateLimitMax: 2 });
  assert.equal((await post(baseUrl, payload)).status, 201);
  assert.equal((await post(baseUrl, payload)).status, 201);
  const limited = await post(baseUrl, payload);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '600');
  assert.equal((await limited.json()).error, 'TOO_MANY_REQUESTS');
  assert.equal(store.countLeads(), 2);
});
