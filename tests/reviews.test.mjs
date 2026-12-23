// Review rules: the client sends intent only, the server owns author, status and purchase flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModerationInput, REVIEW_DAILY_LIMIT, ReviewInput, adminReviewView, cleanReviewText, displayAuthor, hasPurchased,
  isReviewRateLimited, ownReviewView, publicReviewView, summarizeRatings,
} from '../apps/commerce/src/lib/review-policy.ts';

const valid = { product: 'brake-disc', rating: 5, text: 'Диски ровные, без биения.' };

test('valid review input is accepted and text is cleaned', () => {
  const parsed = ReviewInput.parse({ ...valid, text: '  Хорошо\u0000 сели\n\n\n\nбез доработок  ' });
  assert.equal(parsed.text, 'Хорошо сели\n\nбез доработок');
});

test('server-owned fields cannot be sent by the client', () => {
  for (const extra of [{ status: 'approved' }, { author_name: 'Admin' }, { verified_purchase: true }, { subject_hash: 'a'.repeat(64) }, { version: 9 }]) {
    assert.equal(ReviewInput.safeParse({ ...valid, ...extra }).success, false, JSON.stringify(extra));
  }
});

test('rating, text length, product handle and links are validated', () => {
  for (const rating of [0, 6, 4.5, '5']) assert.equal(ReviewInput.safeParse({ ...valid, rating }).success, false, String(rating));
  assert.equal(ReviewInput.safeParse({ ...valid, text: 'коротко' }).success, false);
  assert.equal(ReviewInput.safeParse({ ...valid, text: ' \u0001\u0002          ' }).success, false);
  assert.equal(ReviewInput.safeParse({ ...valid, text: 'x'.repeat(2001) }).success, false);
  for (const product of ['', '../etc', 'Brake Disc', 'a'.repeat(201)]) assert.equal(ReviewInput.safeParse({ ...valid, product }).success, false, product);
  for (const text of ['Смотрите https://example.com отлично', 'Пишите на www.example.com всё ок', 'Дешевле на spam-shop.kz точно']) {
    assert.equal(ReviewInput.safeParse({ ...valid, text }).success, false, text);
  }
  assert.equal(ReviewInput.safeParse({ ...valid, text: 'Подошло на Mazda6 2.5 без проблем.' }).success, true);
});

test('moderation needs a known decision and a version', () => {
  assert.equal(ModerationInput.safeParse({ status: 'approved', version: 1 }).success, true);
  assert.equal(ModerationInput.safeParse({ status: 'pending', version: 1 }).success, false);
  assert.equal(ModerationInput.safeParse({ status: 'approved' }).success, false);
  assert.equal(ModerationInput.safeParse({ status: 'rejected', note: 'x'.repeat(301), version: 1 }).success, false);
});

test('display author is derived from the account name', () => {
  assert.equal(displayAuthor('Иван Петров'), 'Иван П.');
  assert.equal(displayAuthor('  Алия  '), 'Алия');
  assert.equal(displayAuthor(''), 'Покупатель');
  assert.equal(displayAuthor(null), 'Покупатель');
});

test('summary averages valid ratings only and keeps a 5..1 distribution', () => {
  assert.deepEqual(summarizeRatings([]), { average: null, count: 0, distribution: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: 0 })) });
  const summary = summarizeRatings([5, 4, 4, 9, 0, 3.5]);
  assert.equal(summary.count, 3);
  assert.equal(summary.average, 4.3);
  assert.deepEqual(summary.distribution.map((row) => row.count), [1, 2, 0, 0, 0]);
});

test('rate limit counts only the customer\'s own writes inside the window', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const recent = new Date(now - 60_000).toISOString();
  const old = new Date(now - 25 * 3600_000).toISOString();
  const writes = (n, at, actor = 'customer') => Array.from({ length: n }, () => ({ at, actor }));
  assert.equal(isReviewRateLimited([{ history: writes(REVIEW_DAILY_LIMIT - 1, recent) }], now), false);
  assert.equal(isReviewRateLimited([{ history: writes(REVIEW_DAILY_LIMIT, recent) }], now), true);
  assert.equal(isReviewRateLimited([{ history: [...writes(REVIEW_DAILY_LIMIT, old), ...writes(5, recent, 'manager')] }], now), false);
  assert.equal(isReviewRateLimited([{ history: 'corrupt' }, {}], now), false);
});

test('verified purchase requires a non-cancelled request with the same variant', () => {
  const requests = [{ status: 'cancelled', items: [{ variant_id: 'v1' }] }, { status: 'submitted', items: [{ variant_id: 'v2' }] }];
  assert.equal(hasPurchased(requests, 'v1'), false);
  assert.equal(hasPurchased(requests, 'v2'), true);
  assert.equal(hasPurchased(requests, null), false);
  assert.equal(hasPurchased([{ status: 'submitted', items: 'bad' }], 'v2'), false);
});

test('projections never leak the subject hash; only the author sees the reason', () => {
  const stored = {
    id: 'rev_1', product_id: 'prod_1', product_handle: 'brake-disc', product_title: 'Диск', subject_hash: 'f'.repeat(64),
    author_name: 'Иван П.', rating: 4, text: 'Хорошо', status: 'rejected', moderation_note: 'Нет информации', verified_purchase: true,
    version: 2, history: [{ at: '2026-12-22T10:00:00Z', actor: 'manager', actor_id: 'user_01' }], created_at: '2026-12-22T09:00:00Z', updated_at: '2026-12-22T10:00:00Z',
  };
  const pub = publicReviewView(stored);
  assert.deepEqual(Object.keys(pub).sort(), ['author', 'created_at', 'id', 'rating', 'text', 'verified_purchase']);
  const own = ownReviewView(stored);
  assert.equal(own.moderation_note, 'Нет информации');
  assert.equal(ownReviewView({ ...stored, status: 'approved' }).moderation_note, '');
  for (const view of [pub, own, adminReviewView(stored)]) assert.equal(JSON.stringify(view).includes('f'.repeat(64)), false);
  assert.equal(JSON.stringify(own).includes('user_01'), false);
});

test('control characters are stripped but line breaks survive', () => {
  assert.equal(cleanReviewText('a\tb\r\nc'), 'ab\nc');
});
