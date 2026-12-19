// Validate the actual Medusa/PostgreSQL/BFF path, including owner isolation, retries and checkout gates.
import test, { before } from 'node:test';
import { waitForServices } from './wait-services.mjs';
before(waitForServices);
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const base = 'http://127.0.0.1:3000';
const backend = 'http://127.0.0.1:9000';
const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));
let savedRequestId;

/** Maintain a browser-like cookie jar without accepting caller-supplied cart or ownership identities. */
function browserSession() {
  const jar = new Map();
  return async (path, input, origin = base) => {
    const response = await fetch(`${base}${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
    for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(';')[0]; const split = pair.indexOf('='); jar.set(pair.slice(0, split), pair.slice(split + 1)); }
    return { status: response.status, body: await response.json() };
  };
}

test('catalog → Medusa cart → durable quote, replay and owner isolation', async () => {
  const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then(r => r.json());
  assert.ok(catalog.products.length >= 6);
  const a = browserSession(); const b = browserSession();
  assert.equal((await a('/api/cart', { action: 'add', variant_id: catalog.products[0].variant_id, quantity: 1 }, 'https://untrusted.example')).status, 403);
  const added = await a('/api/cart', { action: 'add', variant_id: catalog.products[0].variant_id, quantity: 2 });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.cart.items[0].quantity, 2);
  assert.equal((await b('/api/cart')).body.cart, null);
  assert.equal((await a('/api/cart', { action: 'update', line_id: added.body.cart.items[0].id, quantity: 0 })).status, 400);
  const payload = { idempotency_key: randomUUID(), quote_version: added.body.cart.quote_version, customer: { name: 'QA AUTERRA', phone: '+70000000000', city: 'Тест', delivery: 'pickup', comment: 'Automated integration fixture', consent: true } };
  const [first, replay] = await Promise.all([a('/api/requests', payload), a('/api/requests', payload)]);
  assert.equal(first.status, 201, JSON.stringify(first.body)); assert.equal(replay.status, 201, JSON.stringify(replay.body));
  assert.equal(first.body.request.id, replay.body.request.id);
  const id = first.body.request.id;
  savedRequestId = id;
  assert.equal((await a(`/api/requests/${id}`)).body.request.status, 'submitted');
  assert.equal((await b(`/api/requests/${id}`)).status, 404);
  assert.equal((await a('/api/requests', { ...payload, customer: { ...payload.customer, name: 'Changed' } })).status, 409);
  const store = JSON.parse(await readFile(new URL('../data/store-config.json', import.meta.url), 'utf8'));
  const completion = await fetch(`${backend}/store/carts/${added.body.cart.id}/complete`, { method: 'POST', headers: { 'x-publishable-api-key': store.publishableKey } });
  assert.equal(completion.status, 409);
  assert.equal((await fetch(`${backend}/admin/sales-requests`)).status, 401);
});

test('manager updates are atomic and catalog imports preview, commit and deduplicate', async () => {
  assert.ok(config.adminCreated, 'Run npm run admin:local first');
  const login = await fetch(`${backend}/auth/user/emailpass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }) });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  /** Call authenticated Admin routes without logging the development credentials. */
  async function admin(path, input, method = input === undefined ? 'GET' : 'POST') {
    const response = await fetch(`${backend}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
    return { status: response.status, body: await response.json() };
  }
  const list = await admin('/admin/sales-requests');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const request = list.body.requests.find(r => r.id === savedRequestId);
  assert.ok(request);
  const states = await Promise.all(['in_review', 'cancelled'].map(status => admin(`/admin/sales-requests/${request.id}`, { status, version: request.version })));
  assert.deepEqual(states.map(r => r.status).sort(), [200, 409]);
  const updated = (await admin('/admin/sales-requests')).body.requests.find(r => r.id === request.id);
  assert.equal(updated.version, request.version + 1); assert.equal(updated.history.length, 2);
  const article = `QA${randomUUID().slice(0, 8)}`;
  /** Preview one test product through the same file transport used by the Admin UI. */
  async function preview(price) {
    return admin('/admin/catalog-imports', { filename: 'qa.csv', content: Buffer.from(`title,brand,article,category,price,aliases\nQA Integration Product,QA-IMPORT,${article},filters,${price},народное${article}\n`).toString('base64') });
  }
  const draft = await preview(12500);
  assert.equal(draft.status, 200, JSON.stringify(draft.body)); assert.equal(draft.body.preview.errors.length, 0);
  let createdId;
  try {
    const committed = await admin(`/admin/catalog-imports/${draft.body.preview.id}/confirm`, {});
    assert.equal(committed.status, 200, JSON.stringify(committed.body));
    const replay = await admin(`/admin/catalog-imports/${draft.body.preview.id}/confirm`, {});
    assert.equal(replay.status, 200); assert.deepEqual(replay.body.result, committed.body.result);
    const initialCatalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then(r => r.json());
    const initialProduct = initialCatalog.products.find(p => p.brand === 'QA-IMPORT' && p.article === article);
    createdId = initialProduct.id;
    const alternate = await fetch(`${base}/api/search?${new URLSearchParams({ q: `народное${article}` })}`).then(r => r.json());
    assert.equal(alternate.products[0].id, createdId);
    const buyer = browserSession();
    const beforePriceChange = await buyer('/api/cart', { action: 'add', variant_id: initialProduct.variant_id, quantity: 1 });
    assert.equal(beforePriceChange.status, 200, JSON.stringify(beforePriceChange.body));
    assert.equal(beforePriceChange.body.cart.items[0].unit_price, 12500);
    const second = await preview(13500);
    assert.equal(second.status, 200);
    assert.equal((await admin(`/admin/catalog-imports/${second.body.preview.id}/confirm`, {})).status, 200);
    const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then(r => r.json());
    const matches = catalog.products.filter(p => p.brand === 'QA-IMPORT' && p.article === article);
    assert.equal(matches.length, 1); createdId = matches[0].id;
    assert.equal(matches[0].price, 13500); assert.equal(matches[0].demo, false);
    const staleRequest = { idempotency_key: randomUUID(), quote_version: beforePriceChange.body.cart.quote_version, customer: { name: 'QA AUTERRA PRICE', phone: '+70000000000', city: 'Тест', delivery: 'pickup', consent: true } };
    const changed = await buyer('/api/requests', staleRequest);
    assert.equal(changed.status, 409); assert.equal(changed.body.message, 'PRICE_CHANGED');
    const refreshed = await buyer('/api/cart');
    assert.equal(refreshed.body.cart.items[0].unit_price, 13500);
    const confirmed = await buyer('/api/requests', { ...staleRequest, idempotency_key: randomUUID(), quote_version: refreshed.body.cart.quote_version });
    assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body));
  } finally {
    if (!createdId) {
      const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then(r => r.json());
      createdId = catalog.products.find(p => p.brand === 'QA-IMPORT' && p.article === article)?.id;
    }
    if (createdId) assert.equal((await admin(`/admin/products/${createdId}`, undefined, 'DELETE')).status, 200);
  }
});
