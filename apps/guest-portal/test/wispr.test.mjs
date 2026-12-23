import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLeadStore } from '../src/lead-store.mjs';
import { createPortalHandler } from '../src/app.mjs';
import {
  WISPR_HTML_SLOT,
  WISPR_SESSION_COOKIE,
  buildGatewayLoginUrl,
  gatewayCredentials,
  hasGatewayParams,
  hashToken,
  parseGatewayParams,
  parseCookies,
  renderPortalHtml,
  sessionCookie,
} from '../src/wispr.mjs';

const publicDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'public');
const GATEWAY_HOST = '192.168.177.1';
const GATEWAY_LOGIN = `http://${GATEWAY_HOST}:2060/ext_login`;
const lead = {
  email: 'wispr.guest@example.kz',
  company: 'ТОО «WISPr Тест»',
  position: 'Гость',
  phone: '+7 701 000 00 00',
  consent: true,
};

function gatewayQuery(overrides = {}) {
  return new URLSearchParams({
    nas_mac: '00:d0:f8:19:20:1a',
    client_mac: '08:00:27:49:f1:fb',
    client_ip: '192.168.177.20',
    url: 'http://example.com/start?from=portal',
    nas_ip: GATEWAY_HOST,
    login_url: GATEWAY_LOGIN,
    logout_url: `http://${GATEWAY_HOST}:2060/ext_logout`,
    ssid: 'Guest',
    ...overrides,
  });
}

async function startPortal(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'auterra-wispr-test-'));
  const store = openLeadStore(join(dir, 'leads.sqlite'));
  const handler = createPortalHandler({
    store,
    publicDir,
    allowedLoginHosts: [GATEWAY_HOST],
    wisprTtlMs: 60_000,
    rateLimitMax: 100,
    ...options,
  });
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

function tokenFromHtml(html) {
  return (html.match(/<meta name="auterra-wispr-session" content="([^"]+)">/) || [])[1];
}

function tokenFromCookie(setCookie) {
  return (String(setCookie || '').match(new RegExp(`${WISPR_SESSION_COOKIE}=([^;]+)`)) || [])[1];
}

function postLead(baseUrl, body, headers = {}) {
  return fetch(baseUrl + '/api/leads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('WISPr gateway parameters are validated and login_url must be allowlisted', () => {
  const parsed = parseGatewayParams(gatewayQuery(), { allowedLoginHosts: [GATEWAY_HOST] });
  assert.equal(parsed.clientMac, '08:00:27:49:f1:fb');
  assert.equal(parsed.clientIp, '192.168.177.20');
  assert.equal(parsed.nasIp, GATEWAY_HOST);
  assert.equal(parsed.ssid, 'Guest');
  assert.equal(parsed.loginUrl, GATEWAY_LOGIN);
  assert.equal(parsed.origUrl, 'http://example.com/start?from=portal');

  assert.equal(parseGatewayParams(gatewayQuery({ orig_url: 'http://example.org/original' }), { allowedLoginHosts: [GATEWAY_HOST] }).origUrl, 'http://example.org/original');
  assert.equal(parseGatewayParams(gatewayQuery({ orig_url: 'javascript:alert(1)' }), { allowedLoginHosts: [GATEWAY_HOST] }).origUrl, '');
  assert.equal(parseGatewayParams(gatewayQuery({ login_url: 'http://evil.example/ext_login' }), { allowedLoginHosts: [GATEWAY_HOST] }), null);
  assert.equal(parseGatewayParams(gatewayQuery({ login_url: 'ftp://192.168.177.1/ext_login' }), { allowedLoginHosts: [GATEWAY_HOST] }), null);
  assert.equal(parseGatewayParams(gatewayQuery({ login_url: 'http://user:pass@192.168.177.1/ext_login' }), { allowedLoginHosts: [GATEWAY_HOST] }), null);
  assert.equal(parseGatewayParams(gatewayQuery({ client_mac: 'not-a-mac' }), { allowedLoginHosts: [GATEWAY_HOST] }), null);
  assert.equal(parseGatewayParams(gatewayQuery({ login_url: GATEWAY_LOGIN }), { allowedLoginHosts: [] }), null);
  assert.equal(hasGatewayParams(gatewayQuery({ login_url: 'http://evil.example/' })), true);
  assert.equal(hasGatewayParams(new URLSearchParams('q=hello')), false);
});

test('per-session credentials, login redirect and browser cookie are well-formed', () => {
  const tokenHash = 'a'.repeat(64);
  const creds = gatewayCredentials('none', tokenHash);
  assert.equal(creds.username, 'guest-' + 'a'.repeat(16));
  assert.equal(creds.password.length, 32);
  assert.notDeepEqual(gatewayCredentials('none', 'b'.repeat(64)), creds);
  assert.deepEqual(gatewayCredentials('local', tokenHash, { username: 'local-guest', password: 'secret' }), { username: 'local-guest', password: 'secret' });
  assert.equal(gatewayCredentials('local', tokenHash, {}), null);
  assert.equal(gatewayCredentials('radius', tokenHash), null);

  const url = new URL(buildGatewayLoginUrl({ login_url: GATEWAY_LOGIN + '?k=v' }, creds, 'http://example.com/start'));
  assert.equal(url.pathname, '/ext_login');
  assert.equal(url.searchParams.get('k'), 'v');
  assert.equal(url.searchParams.get('username'), creds.username);
  assert.equal(url.searchParams.get('password'), creds.password);
  assert.equal(url.searchParams.get('next_url'), 'http://example.com/start');
  assert.equal(new URL(buildGatewayLoginUrl({ login_url: GATEWAY_LOGIN }, creds)).searchParams.has('next_url'), false);

  const token = 'abc_DEF-123';
  const html = renderPortalHtml(`<head>${WISPR_HTML_SLOT}</head>`, token);
  assert.match(html, /<meta name="auterra-wispr-session" content="abc_DEF-123">/);
  assert.doesNotMatch(renderPortalHtml(`<head>${WISPR_HTML_SLOT}</head>`), /auterra-wispr-session/);
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashToken(token), token);

  const cookie = sessionCookie(token, { secure: true, maxAgeSeconds: 900 });
  assert.match(cookie, /auterra_wispr=abc_DEF-123/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);
  assert.equal(parseCookies('x=1; auterra_wispr=abc; other=2').auterra_wispr, 'abc');
});

test('full WISPr flow: gateway redirect -> lead -> gateway login_url with one-time credentials', async (t) => {
  const { baseUrl, store } = await startPortal(t);
  const page = await fetch(`${baseUrl}/wispr?${gatewayQuery()}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  const token = tokenFromHtml(html);
  const cookieToken = tokenFromCookie(page.headers.get('set-cookie'));
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(cookieToken, token);
  assert.match(page.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(store.countPortalSessions(), 1);
  // No personal data exists yet.
  assert.equal(store.countLeads(), 0);

  const response = await postLead(baseUrl, { ...lead, wispr_session: token });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(JSON.stringify(body).includes('wispr.guest'), false);
  assert.match(body.redirect_url, /^http:\/\/192\.168\.177\.1:2060\/ext_login\?/);
  const redirect = new URL(body.redirect_url);
  assert.equal(redirect.searchParams.get('next_url'), 'http://example.com/start?from=portal');
  assert.match(redirect.searchParams.get('username'), /^guest-[0-9a-f]{16}$/);
  assert.match(redirect.searchParams.get('password'), /^[0-9a-f]{32}$/);
  assert.equal(store.countLeads(), 1);
  assert.equal(store.listLeads()[0].email, 'wispr.guest@example.kz');
  assert.equal(store.countPortalSessions(), 0);
  // The token was random and is not stored in plaintext.
  assert.equal(store.getPortalSession(hashToken(token)), null);

  const replay = await postLead(baseUrl, { ...lead, wispr_session: token });
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error, 'WISPR_SESSION_EXPIRED');
  assert.equal(store.countLeads(), 1);
});

test('HttpOnly cookie is accepted as a fallback and token is single-use under concurrency', async (t) => {
  const { baseUrl, store } = await startPortal(t);
  const page = await fetch(`${baseUrl}/wispr?${gatewayQuery()}`);
  const html = await page.text();
  const token = tokenFromHtml(html);
  assert.ok(token);

  const cookieOnly = await postLead(baseUrl, lead, { cookie: `${WISPR_SESSION_COOKIE}=${token}` });
  assert.equal(cookieOnly.status, 201);
  assert.ok((await cookieOnly.json()).redirect_url);
  assert.equal(store.countLeads(), 1);

  const page2 = await fetch(`${baseUrl}/wispr?${gatewayQuery()}`);
  const token2 = tokenFromHtml(await page2.text());
  const [a, b] = await Promise.all([
    postLead(baseUrl, { ...lead, email: 'race@example.kz', wispr_session: token2 }),
    postLead(baseUrl, { ...lead, email: 'race@example.kz', wispr_session: token2 }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(store.countLeads(), 2);
  assert.equal(store.countPortalSessions(), 0);
});

test('expired WISPr session returns 409 and does not store the lead', async (t) => {
  let clock = Date.UTC(2026, 11, 21, 10, 0, 0);
  const { baseUrl, store } = await startPortal(t, { now: () => clock, wisprTtlMs: 1000 });
  const page = await fetch(`${baseUrl}/wispr?${gatewayQuery()}`);
  const token = tokenFromHtml(await page.text());
  clock += 1001;
  const response = await postLead(baseUrl, { ...lead, wispr_session: token });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'WISPR_SESSION_EXPIRED');
  assert.equal(store.countLeads(), 0);
  assert.equal(store.countPortalSessions(), 0);
});

test('untrusted login_url is ignored: page still works but never yields a redirect', async (t) => {
  const { baseUrl, store } = await startPortal(t, { allowedLoginHosts: [] });
  const query = gatewayQuery({ login_url: 'http://evil.example/ext_login' });
  const page = await fetch(`${baseUrl}/wispr?${query}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('set-cookie'), null);
  assert.equal(tokenFromHtml(await page.text()), undefined);
  const response = await postLead(baseUrl, lead);
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal('redirect_url' in body, false);
  assert.equal(store.countLeads(), 1);
  assert.equal(store.countPortalSessions(), 0);
});

test('local-account mode passes configured gateway credentials; off mode disables gateway handoff', async (t) => {
  const local = await startPortal(t, { wisprAuthMode: 'local', wisprLocalUsername: 'portal-guest', wisprLocalPassword: 'LocalPassword123!' });
  const page = await fetch(`${local.baseUrl}/wispr?${gatewayQuery()}`);
  const token = tokenFromHtml(await page.text());
  const response = await postLead(local.baseUrl, { ...lead, wispr_session: token });
  assert.equal(response.status, 201);
  const redirect = new URL((await response.json()).redirect_url);
  assert.equal(redirect.searchParams.get('username'), 'portal-guest');
  assert.equal(redirect.searchParams.get('password'), 'LocalPassword123!');

  const off = await startPortal(t, { wisprAuthMode: 'off' });
  const pageOff = await fetch(`${off.baseUrl}/wispr?${gatewayQuery()}`);
  assert.equal(pageOff.headers.get('set-cookie'), null);
  const responseOff = await postLead(off.baseUrl, lead);
  assert.equal(responseOff.status, 201);
  assert.equal('redirect_url' in (await responseOff.json()), false);
});

test('end-to-end against a mock WISPr gateway: browser lands on login_url and is returned to original URL', async (t) => {
  // A mock gateway records the final /ext_login request exactly as a real hotspot would receive it.
  let received = null;
  const gateway = http.createServer((req, res) => {
    received = new URL(req.url, 'http://127.0.0.1');
    const next = received.searchParams.get('next_url');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<script>window.location.href=' + JSON.stringify(next || '') + ';</script>');
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => gateway.close(resolve)));
  const gatewayPort = gateway.address().port;
  const loginUrl = `http://127.0.0.1:${gatewayPort}/ext_login`;

  const { baseUrl, store } = await startPortal(t, { allowedLoginHosts: ['127.0.0.1'] });
  const query = gatewayQuery({
    nas_ip: '127.0.0.1',
    login_url: loginUrl,
    logout_url: `http://127.0.0.1:${gatewayPort}/ext_logout`,
    url: 'http://example.com/original',
  });
  const portalPage = await fetch(`${baseUrl}/wispr?${query}`);
  const html = await portalPage.text();
  const token = tokenFromHtml(html);
  const submit = await postLead(baseUrl, { ...lead, wispr_session: token });
  assert.equal(submit.status, 201);
  const redirectUrl = (await submit.json()).redirect_url;

  // This is the navigation a real phone makes after the form is accepted.
  const gatewayResponse = await fetch(redirectUrl);
  assert.equal(gatewayResponse.status, 200);
  assert.equal(received.pathname, '/ext_login');
  assert.equal(received.searchParams.get('username'), new URL(redirectUrl).searchParams.get('username'));
  assert.equal(received.searchParams.get('password'), new URL(redirectUrl).searchParams.get('password'));
  assert.equal(received.searchParams.get('next_url'), 'http://example.com/original');
  assert.equal(store.countLeads(), 1);
  assert.equal(store.countPortalSessions(), 0);
});
