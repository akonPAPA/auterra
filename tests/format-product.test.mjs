import assert from 'node:assert/strict';
import test from 'node:test';
import { formatProductLabel } from '../apps/storefront/src/lib/format-product.ts';

test('joins name, article, model and brand with pipes', () => {
  assert.equal(formatProductLabel({ title: 'Фильтр', article: 'W712', model: 'Camry', brand: 'MANN' }), 'Фильтр | W712 | Camry | MANN');
});

test('omits empty segments and duplicates', () => {
  assert.equal(formatProductLabel({ title: 'Диск', article: '', brand: 'Диск' }), 'Диск');
  assert.equal(formatProductLabel({ title: 'Колодки', article: 'P85150', brand: 'BREMBO' }), 'Колодки | P85150 | BREMBO');
});
