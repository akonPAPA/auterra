import assert from 'node:assert/strict';
import test from 'node:test';
import { adminRequestView, publicRequestView, publicHistory, vehicleView } from '../apps/commerce/src/lib/request-view.ts';

const stored = {
  id: 'req_1',
  owner_hash: 'a'.repeat(64),
  idempotency_key: 'b'.repeat(64),
  input_hash: 'c'.repeat(64),
  status: 'in_review',
  version: 2,
  created_at: '2026-12-19T10:00:00.000Z',
  customer: { name: 'Иван', phone: '+70000000000', city: 'Алматы', delivery: 'pickup', comment: '', consent: true, request_type: 'fitment', requested_part: 'Фильтр масляный', vehicle: { kind: 'vin', identifier: 'JT2BF22K1W0123456', make: 'Toyota', model: 'Camry', year: '2008', engine: '2.4' } },
  items: [{ variant_id: 'var_1', title: 'Фильтр', article: 'W712', brand: 'MANN', model: 'Camry', quantity: 2, quoted_unit_price: 3000, price_confirmed: false }],
  history: [{ status: 'submitted', at: '2026-12-19T10:00:00.000Z', actor: 'customer' }, { status: 'in_review', at: '2026-12-19T10:05:00.000Z', actor: 'user_01HXYZ' }],
};

test('owner projection exposes status, vehicle and lines but no internal hashes', () => {
  const view = publicRequestView(stored);
  const json = JSON.stringify(view);
  assert.equal(view.status, 'in_review');
  assert.equal(view.request_type, 'fitment');
  assert.equal(view.vehicle.identifier, 'JT2BF22K1W0123456');
  assert.equal(view.items[0].article, 'W712');
  assert.equal(view.items[0].quoted_unit_price, 3000);
  assert.equal(json.includes('a'.repeat(64)), false);
  assert.equal(json.includes('b'.repeat(64)), false);
  assert.equal(json.includes('c'.repeat(64)), false);
  assert.equal(json.includes('owner_hash'), false);
  assert.equal(json.includes('idempotency'), false);
  assert.equal(json.includes('phone'), false);
});

test('manager projection keeps contact details but hides hashes and internal actor ids', () => {
  const view = adminRequestView(stored);
  const json = JSON.stringify(view);
  assert.equal(view.customer.phone, '+70000000000');
  assert.equal(view.history[1].actor, 'manager');
  assert.equal(json.includes('a'.repeat(64)), false);
  assert.equal(json.includes('owner_hash'), false);
  assert.equal(json.includes('user_01HXYZ'), false);
});

test('history and vehicle projections reject malformed data', () => {
  assert.deepEqual(publicHistory('not-an-array'), []);
  assert.deepEqual(publicHistory([{ status: 'unknown', at: 'not-a-date' }]), []);
  assert.deepEqual(publicHistory([{ status: 'unknown', at: '2026-12-19T10:00:00.000Z' }]), [{ status: 'submitted', at: '2026-12-19T10:00:00.000Z', actor: 'manager' }]);
  assert.equal(vehicleView({ identifier: '' }), null);
  assert.equal(vehicleView({ identifier: 'NZE141-1234567', kind: 'frame' }).kind, 'frame');
});

test('item quantities and prices are bounded against corrupt rows', () => {
  const view = publicRequestView({ ...stored, items: [{ variant_id: 'v', title: 'x'.repeat(500), quantity: 100000, quoted_unit_price: -5 }] });
  assert.equal(view.items[0].quantity, 99);
  assert.equal(view.items[0].quoted_unit_price, null);
  assert.equal(view.items[0].title.length, 200);
});
