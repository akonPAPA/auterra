// Create a real request through the storefront BFF and print the rendered status page for visual QA.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:3000';
const backend = 'http://127.0.0.1:9000';
const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));
const jar = new Map();

async function call(path, input) {
  const response = await fetch(`${base}${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
  for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(';')[0]; const split = pair.indexOf('='); jar.set(pair.slice(0, split), pair.slice(split + 1)); }
  const type = response.headers.get('content-type') || '';
  return { status: response.status, body: type.includes('json') ? await response.json() : await response.text() };
}

const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then((r) => r.json());
const added = await call('/api/cart', { action: 'add', variant_id: catalog.products[0].variant_id, quantity: 2 });
if (added.status !== 200) throw new Error(`cart add failed: ${JSON.stringify(added.body)}`);
console.log('CART_ITEM', JSON.stringify(added.body.cart.items[0]));

const created = await call('/api/requests', { idempotency_key: randomUUID(), quote_version: added.body.cart.quote_version, customer: { name: 'QA RENDER', phone: '+70000000000', city: 'Алматы', delivery: 'pickup', comment: '', consent: true } });
if (created.status !== 201) throw new Error(`request failed: ${JSON.stringify(created.body)}`);
const id = created.body.request.id;
console.log('REQUEST_ID', id);

const page = await call(`/requests/${id}`);
if (page.status !== 200) throw new Error(`status page failed: ${page.status}`);
const html = page.body;
const timeline = [...html.matchAll(/data-state="(done|current|todo)"[^>]*><strong>([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`);
console.log('TIMELINE', JSON.stringify(timeline));
console.log('HAS_HISTORY', html.includes('История'));
console.log('ITEM_LINE', (html.match(/checkout-items[\s\S]{0,300}/) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160));
console.log('LEAK_PHONE', html.includes('+70000000000'));
console.log('LEAK_HASH', /[a-f0-9]{64}/.test(html));
