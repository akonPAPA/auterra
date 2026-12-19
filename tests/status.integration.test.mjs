// Live contract check: owner-only status timeline, no internal hashes, and a real 404 for unknown IDs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:3000';
const backend = 'http://127.0.0.1:9000';
const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));

/** Keep the browser cookie jar so ownership is established by the server, not the request body. */
function session() {
  const jar = new Map();
  return async (path, input) => {
    const response = await fetch(`${base}${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
    for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(';')[0]; const split = pair.indexOf('='); jar.set(pair.slice(0, split), pair.slice(split + 1)); }
    return { status: response.status, body: await response.json() };
  };
}

test('status endpoint returns safe timeline, vehicle and 404 for unknown ids', async () => {
  const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then(r => r.json());
  const buyer = session();
  const added = await buyer('/api/cart', { action: 'add', variant_id: catalog.products[0].variant_id, quantity: 1 });
  assert.equal(added.status, 200);
  const created = await buyer('/api/requests', { idempotency_key: randomUUID(), quote_version: added.body.cart.quote_version, customer: { name: 'QA STATUS', phone: '+70000000000', city: 'Тест', delivery: 'pickup', comment: '', consent: true } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.request.id;

  const view = await buyer(`/api/requests/${id}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  const request = view.body.request;
  assert.equal(request.status, 'submitted');
  assert.equal(request.request_type, 'cart');
  assert.equal(request.history.length, 1);
  assert.equal(request.history[0].actor, 'customer');
  assert.ok(Array.isArray(request.items) && request.items.length === 1);
  assert.ok(request.items[0].article, 'cart lines must carry the article for the pipe label');
  const json = JSON.stringify(request);
  for (const leaked of ['owner_hash', 'idempotency_key', 'input_hash', '"phone"', '"customer":', 'consent']) {
    assert.equal(json.includes(leaked), false, `owner projection leaked ${leaked}`);
  }

  const unknown = await buyer(`/api/requests/${randomUUID()}`);
  assert.equal(unknown.status, 404);
});
