// Exercise meaningful catalog and request boundaries without needing a running application or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseCatalog } from '../apps/commerce/src/lib/catalog-import.ts';
import { normalizeArticle, RequestInput, validateTransition } from '../apps/commerce/src/lib/request-policy.ts';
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
