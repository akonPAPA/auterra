// Exercise meaningful catalog and request boundaries without needing a running application or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseCatalog } from '../apps/commerce/src/lib/catalog-import.ts';
import { normalizeArticle, RequestInput, validateTransition } from '../apps/commerce/src/lib/request-policy.ts';
import { DiscountUpdateInput, MAX_DISCOUNT_PERCENT, ProfileUpdateInput, RegistrationInput, adminAccountView, clampDiscount, effectivePrice, publicAccountView, readSubjectHeader } from '../apps/commerce/src/lib/account-policy.ts';
import { CatalogIndex } from '../apps/commerce/src/lib/catalog-search.ts';

test('normalized article search preserves exact matches across punctuation', () => {
  assert.equal(normalizeArticle(' 09.B345-11 '), '09B34511');
  const p = { id: 'disc', title: 'Диск', brand: 'BREMBO', article: '09.B345.11', category: 'brakes', price: null };
  const index = new CatalogIndex([p]);
  assert.equal(index.search({ q: '09b34511' }).count, 1);
  assert.equal(index.search({ q: '09b34511', brand: ['BOSCH'] }).count, 0);
});
test('import reports invalid rows and normalized duplicates without silent success', async () => {
  const result = await parseCatalog('parts.csv', Buffer.from('title,brand,article,category,price\nДиск,BREMBO,09.B345.11,brakes,20000\nДубликат,brembo,09-B34511,brakes,20000\nОшибка,BOSCH,123,wrong,-1\n'));
  assert.equal(result.rows.length, 1); assert.equal(result.errors.length, 2);
});
test('empty prices remain unknown instead of becoming free products', async () => {
  const result = await parseCatalog('parts.csv', Buffer.from('title,brand,article,category,price\nФильтр,MANN-FILTER,W712/95,filters,\n'));
  assert.equal(result.rows[0].price, null);
});
test('XLSX formulas are rejected rather than evaluated or imported as facts', async () => {
  const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Каталог');
  sheet.addRow(['title', 'brand', 'article', 'category', 'price']);
  sheet.addRow(['Фильтр', 'BOSCH', '123', 'filters', { formula: '1+1', result: 2 }]);
  await assert.rejects(parseCatalog('parts.xlsx', Buffer.from(await workbook.xlsx.writeBuffer())), /Формулы/);
});
test('requests reject forged money, missing consent and malformed contact details', () => {
  const base = { cart_id: 'cart_123', quote_version: 'a'.repeat(64), idempotency_key: '123e4567-e89b-42d3-a456-426614174000', customer: { name: 'QA', phone: '+70000000000', city: 'Тест', delivery: 'pickup', consent: true } };
  assert.equal(RequestInput.safeParse(base).success, true);
  assert.equal(RequestInput.safeParse({ ...base, total: 1 }).success, false);
  assert.equal(RequestInput.safeParse({ ...base, customer: { ...base.customer, consent: false } }).success, false);
});
test('stale manager updates and unsupported order conversion are denied', () => {
  assert.throws(() => validateTransition({ status: 'submitted', version: 2 }, 'in_review', 1), /VERSION_CONFLICT/);
  assert.throws(() => validateTransition({ status: 'submitted', version: 1 }, 'converted', 1), /INVALID_TRANSITION/);
  assert.doesNotThrow(() => validateTransition({ status: 'submitted', version: 1 }, 'in_review', 1));
});

test('public request input rejects backend-owned fields including discount and subject', () => {
  const base = { cart_id: 'cart_123', quote_version: 'a'.repeat(64), idempotency_key: '123e4567-e89b-42d3-a456-426614174000', customer: { name: 'QA', phone: '+70000000000', city: 'Тест', delivery: 'pickup', consent: true } };
  for (const injected of [{ discount_percent: 50 }, { subject_hash: 'a'.repeat(64) }, { status: 'converted' }, { total: 1 }]) {
    assert.equal(RequestInput.safeParse({ ...base, ...injected }).success, false, `accepted ${JSON.stringify(injected)}`);
  }
});

test('registration and profile input reject discount, status and email changes', () => {
  const registration = { email: 'qa@example.com', name: 'QA Клиент', company: 'ТОО QA', phone: '+7 700 000 00 00', whatsapp: '+7 700 000 00 00', password: 'correct-horse-battery', consent: true };
  assert.equal(RegistrationInput.safeParse(registration).success, true);
  for (const injected of [{ discount_percent: 20 }, { status: 'active' }, { keycloak_user_id: 'x' }]) {
    assert.equal(RegistrationInput.safeParse({ ...registration, ...injected }).success, false, `accepted ${JSON.stringify(injected)}`);
  }
  assert.equal(RegistrationInput.safeParse({ ...registration, consent: false }).success, false);
  assert.equal(RegistrationInput.safeParse({ ...registration, password: 'short' }).success, false);

  const profile = { name: 'QA Клиент', company: 'ТОО QA', phone: '+7 700 000 00 00', whatsapp: '+7 700 000 00 00' };
  assert.equal(ProfileUpdateInput.safeParse(profile).success, true);
  for (const injected of [{ discount_percent: 20 }, { email: 'other@example.com' }, { status: 'blocked' }, { subject_hash: 'a'.repeat(64) }]) {
    assert.equal(ProfileUpdateInput.safeParse({ ...profile, ...injected }).success, false, `accepted ${JSON.stringify(injected)}`);
  }
});

test('manager discount input is bounded and requires a version', () => {
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 7, version: 1 }).success, true);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 0, version: 1, status: 'active' }).success, true);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 51, version: 1 }).success, false);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: -1, version: 1 }).success, false);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 7 }).success, false);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 7, version: 0 }).success, false);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 7.5, version: 1 }).success, false);
  assert.equal(DiscountUpdateInput.safeParse({ discount_percent: 7, version: 1, status: 'deleted' }).success, false);
});

test('discount clamping and effective price never exceed policy', () => {
  assert.equal(clampDiscount(-10), 0);
  assert.equal(clampDiscount(999), MAX_DISCOUNT_PERCENT);
  assert.equal(effectivePrice(1000, 999), 500);
  assert.equal(effectivePrice(null, 10), null);
});

test('a subject header must be a lowercase sha256 hex digest', () => {
  assert.equal(readSubjectHeader('a'.repeat(64)), 'a'.repeat(64));
  assert.equal(readSubjectHeader('A'.repeat(64)), null);
  assert.equal(readSubjectHeader('a'.repeat(63)), null);
  assert.equal(readSubjectHeader(undefined), null);
  assert.equal(readSubjectHeader(12345), null);
});

test('account projections never expose Keycloak identifiers or the subject hash', () => {
  const account = { id: 'acc_1', keycloak_user_id: 'kc-1', subject_hash: 'a'.repeat(64), email: 'qa@example.com', name: 'QA', company: 'ТОО', phone: '+7', whatsapp: '+7', discount_percent: 7, status: 'active', version: 2, created_at: '2026-12-19T00:00:00.000Z', history: [] };
  const owner = JSON.stringify(publicAccountView(account));
  assert.ok(!owner.includes('kc-1'));
  assert.ok(!owner.includes('a'.repeat(64)));
  assert.ok(owner.includes('"discount_percent":7'));
  const manager = JSON.stringify(adminAccountView(account));
  assert.ok(!manager.includes('kc-1'));
  assert.ok(!manager.includes('a'.repeat(64)));
  assert.ok(manager.includes('acc_1'));
});

test('catalog import reads optional vehicle columns and rejects oversized values', async () => {
  const ok = await parseCatalog('parts.csv', Buffer.from('title,brand,article,category,vehicle_makes,vehicle_models\nКолодки,BREMBO,P85150,brakes,Toyota|Lexus,Camry|RX\n'));
  assert.deepEqual(ok.rows[0].vehicle_makes, ['Toyota', 'Lexus']);
  assert.deepEqual(ok.rows[0].vehicle_models, ['Camry', 'RX']);

  const empty = await parseCatalog('parts.csv', Buffer.from('title,brand,article,category\nКолодки,BREMBO,P85150,brakes\n'));
  assert.deepEqual(empty.rows[0].vehicle_makes, []);

  const tooMany = await parseCatalog('parts.csv', Buffer.from(`title,brand,article,category,vehicle_makes\nКолодки,BREMBO,P85150,brakes,${Array.from({ length: 11 }, (_, n) => `Make${n}`).join('|')}\n`));
  assert.equal(tooMany.errors.length, 1);
});
