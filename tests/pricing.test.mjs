// Discount arithmetic and cart projection must never invent a price or exceed policy limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DISCOUNT_PERCENT, cartTotals, clampDiscount, discountView, effectivePrice, formatTenge } from '../apps/storefront/src/lib/pricing.ts';

test('discount is clamped into the legal range instead of being trusted', () => {
  assert.equal(clampDiscount(-5), 0);
  assert.equal(clampDiscount(0), 0);
  assert.equal(clampDiscount(7), 7);
  assert.equal(clampDiscount(MAX_DISCOUNT_PERCENT), MAX_DISCOUNT_PERCENT);
  assert.equal(clampDiscount(100), MAX_DISCOUNT_PERCENT);
  assert.equal(clampDiscount('abc'), 0);
  assert.equal(clampDiscount(7.9), 7);
});

test('an unknown price stays unknown rather than becoming free', () => {
  assert.equal(effectivePrice(null, 10), null);
  assert.equal(effectivePrice(0, 10), null);
  assert.equal(effectivePrice(undefined, 10), null);
  assert.equal(effectivePrice(Number.NaN, 10), null);
});

test('discount rounds to whole tenge and leaves the base price intact at zero percent', () => {
  assert.equal(effectivePrice(20000, 0), 20000);
  assert.equal(effectivePrice(20000, 7), 18600);
  assert.equal(effectivePrice(999, 15), 849);
  assert.equal(effectivePrice(20000, MAX_DISCOUNT_PERCENT), 10000);
});

test('cart totals ignore unknown prices and report the discount separately', () => {
  const items = [{ unit_price: 10000, quantity: 2 }, { unit_price: null, quantity: 1 }];
  assert.deepEqual(cartTotals(items, 0), { base_total: 20000, total: 20000 });
  assert.deepEqual(cartTotals(items, 10), { base_total: 20000, total: 18000 });
  assert.deepEqual(discountView(items, 10), { percent: 10, base_total: 20000, total: 18000 });
});

test('a zero or unusable discount produces no discount block', () => {
  assert.equal(discountView([{ unit_price: 1000, quantity: 1 }], 0), null);
  assert.equal(discountView([{ unit_price: null, quantity: 1 }], 10), null);
  assert.equal(discountView([], 10), null);
});

test('money is formatted as tenge and never invents a number for an unknown price', () => {
  // ru-KZ groups digits with a non-breaking space, so normalize whitespace before comparing.
  assert.equal(formatTenge(12345).replace(/\s/g, ' '), '12 345 ₸');
  assert.equal(formatTenge(null), 'Цена по запросу');
});
