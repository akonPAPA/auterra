// Exercise public discovery and persisted VIN inquiries through the real Next BFF and Medusa database.
import test, { before } from 'node:test';
import { waitForServices } from './wait-services.mjs';
before(waitForServices);
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const base = 'http://127.0.0.1:3000'; const backend = 'http://127.0.0.1:9000';
/** Keep session cookies per synthetic browser without logging any local administration credential. */
function browser() {
  const cookies = new Map();
  return async (path, body, origin = base) => {
    const response = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; ') }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(';')[0]; const at = pair.indexOf('='); cookies.set(pair.slice(0, at), pair.slice(at + 1)); }
    return { status: response.status, body: await response.json() };
  };
}
test('public suggestions correct layout/slang/typos and enforce query bounds', async () => {
  for (const [q, title] of [['ЛНИ', 'Амортизатор'], ['каяба', 'Амортизатор'], ['блины', 'Диск тормозной передний'], ['амортизатро', 'Амортизатор']]) {
    const response = await fetch(`${base}/api/search?${new URLSearchParams({ q })}`); assert.equal(response.status, 200); const result = await response.json(); assert.equal(result.products[0].title, title); assert.ok(result.products.length <= 6);
  }
  assert.equal((await fetch(`${base}/api/search?q=${'a'.repeat(121)}`)).status, 400);
  assert.equal((await fetch(`${backend}/auterra/search?q=KYB`)).status, 401);
});
test('VIN/frame validation stays unverified and inquiries are durable, replay-safe and owner isolated', async () => {
  const a = browser(); const b = browser();
  assert.equal((await a('/api/vehicle', { identifier: '1M8GDM9AXKP042788' }, 'https://untrusted.example')).status, 403);
  const inspected = await a('/api/vehicle', { identifier: '1M8GDM9AXKP042788' }); assert.equal(inspected.status, 200, JSON.stringify(inspected.body)); assert.equal(inspected.body.vehicle.checksum, 'matches'); assert.equal(inspected.body.manufacturer_decoded, false); assert.equal(inspected.body.vehicle.fitment, 'unverified');
  assert.equal((await a('/api/vehicle', { identifier: '1M8GDM9AIKP042788' })).status, 400);
  assert.equal((await a('/api/vehicle', { kind: 'frame', identifier: 'NZE141-1234567' })).status, 200);
  const payload = { idempotency_key: randomUUID(), vehicle: { identifier: '1M8GDM9AXKP042788', make: 'QA', model: 'Fixture', year: '1989', engine: 'test' }, part: 'QA VIN передние стойки', customer: { name: 'QA VIN', phone: '+70000000000', city: 'Тест', delivery: 'pickup', consent: true } };
  assert.equal((await a('/api/fitment-requests', { ...payload, customer: { ...payload.customer, consent: false } })).status, 400);
  const first = await a('/api/fitment-requests', payload); assert.equal(first.status, 201, JSON.stringify(first.body));
  const replay = await a('/api/fitment-requests', payload); assert.equal(replay.status, 201); assert.equal(replay.body.request.id, first.body.request.id);
  assert.equal((await a('/api/fitment-requests', { ...payload, part: 'Changed' })).status, 409);
  assert.equal((await a(`/api/requests/${first.body.request.id}`)).status, 200); assert.equal((await b(`/api/requests/${first.body.request.id}`)).status, 404);
  const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));
  const login = await fetch(`${backend}/auth/user/emailpass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }) }); assert.equal(login.status, 200); const { token } = await login.json();
  const list = await fetch(`${backend}/admin/sales-requests`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()); const saved = list.requests.find(r => r.id === first.body.request.id); assert.ok(saved); assert.equal(saved.customer.vehicle.identifier, payload.vehicle.identifier); assert.equal(saved.customer.vehicle.fitment, 'unverified'); assert.equal(saved.customer.requested_part, payload.part); assert.deepEqual(saved.items, []);
});
test('parallel cart writes respect the 99-item limit for an established browser cart', async () => {
  const client = browser(); const products = await fetch(`${base}/api/search?q=KYB`).then(r => r.json()); const variant_id = products.products[0].variant_id;
  const initial = await client('/api/cart', { action: 'add', variant_id, quantity: 98 }); assert.equal(initial.status, 200, JSON.stringify(initial.body));
  const results = await Promise.all([client('/api/cart', { action: 'add', variant_id, quantity: 1 }), client('/api/cart', { action: 'add', variant_id, quantity: 1 })]); assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  const final = await client('/api/cart'); assert.equal(final.body.cart.items[0].quantity, 99);
});
