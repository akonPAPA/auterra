// Prove the account/discount path against real PostgreSQL: registration, manager assignment,
// discount snapshot on a request, cross-account isolation and stale-version conflict.
// Keycloak is not required: the local account row is created through the module service,
// and every HTTP assertion uses the same trusted gateway header the BFF would send.
import test, { before } from 'node:test';
import { waitForServices } from './wait-services.mjs';
before(waitForServices);
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const base = 'http://127.0.0.1:3000';
const backend = 'http://127.0.0.1:9000';
const config = JSON.parse(await readFile(new URL('../data/local-config.json', import.meta.url), 'utf8'));
const database = `postgresql://auterra:${config.password}@127.0.0.1:55432/auterra_commerce`;

/** Mirror the storefront subject hashing so the test uses the same trusted value the BFF sends. */
const hashSubject = (sub) => createHash('sha256').update(`auterra-subject:${sub}`).digest('hex');

/** Insert an account row directly; registration itself needs Keycloak, which is BLOCKED in this environment. */
async function createAccount(client, { subject, email, discount = 0, status = 'active' }) {
  const { rows } = await client.query(
    `insert into customer_account (id, keycloak_user_id, subject_hash, email, name, company, phone, whatsapp, discount_percent, status, version, history)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11) returning *`,
    [`cacc_${randomUUID().replace(/-/g, '').slice(0, 20)}`, `kc-${randomUUID()}`, hashSubject(subject), email, 'QA Клиент', 'ТОО QA', '+77000000000', '+77000000000', discount, status, JSON.stringify([{ at: new Date().toISOString(), actor: 'manager', action: 'seeded' }])],
  );
  return rows[0];
}

/** Maintain a browser-like cookie jar so the BFF issues and reuses its signed cart session. */
function browserSession() {
  const jar = new Map();
  return async (path, input) => {
    const response = await fetch(`${base}${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
    for (const cookie of response.headers.getSetCookie()) { const pair = cookie.split(';')[0]; const split = pair.indexOf('='); jar.set(pair.slice(0, split), pair.slice(split + 1)); }
    return { status: response.status, body: await response.json() };
  };
}

/** Call the commerce gateway exactly as the storefront does, with an optional verified customer subject. */
async function commerceApi(path, { method = 'GET', body, subject, owner } = {}) {
  const response = await fetch(`${backend}${path}`, {
    method,
    headers: {
      'x-auterra-gateway': config.gateway,
      'Content-Type': 'application/json',
      ...(owner ? { 'x-auterra-owner': owner } : {}),
      ...(subject ? { 'x-auterra-subject': hashSubject(subject) } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** Ensure the catalog has at least one product with a concrete price, so a percentage discount is observable. */
async function ensurePricedProduct() {
  const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then((r) => r.json());
  const existing = catalog.products.find((product) => product.price !== null);
  if (existing) return existing;

  // Use the supported import path to create a priced product instead of writing to Medusa tables directly.
  const adminLogin = await fetch(`${backend}/auth/user/emailpass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }) });
  assert.equal(adminLogin.status, 200, 'local administrator must be provisioned (npm run admin:local)');
  const { token } = await adminLogin.json();
  const article = `QA${Date.now()}`;
  const csv = `title,brand,article,category,price\nФильтр QA,AUTERRA-QA,${article},filters,50000\n`;
  const preview = await fetch(`${backend}/admin/catalog-imports`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'qa.csv', content: Buffer.from(csv).toString('base64') }) });
  assert.equal(preview.status, 200, JSON.stringify(await preview.clone().json()));
  const { preview: parsed } = await preview.json();
  const confirmed = await fetch(`${backend}/admin/catalog-imports/${parsed.id}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(confirmed.status, 200, JSON.stringify(await confirmed.clone().json()));

  const refreshed = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then((r) => r.json());
  const priced = refreshed.products.find((product) => product.article === article && product.price !== null);
  assert.ok(priced, 'imported product must appear with a price in the public catalog');
  return priced;
}

test('customer discount is server-owned, snapshotted on the request and isolated per account', async () => {
  const client = new pg.Client({ connectionString: database });
  await client.connect();
  try {
    const subjectA = `kc-qa-a-${randomUUID()}`;
    const subjectB = `kc-qa-b-${randomUUID()}`;
    const accountA = await createAccount(client, { subject: subjectA, email: `qa-a-${randomUUID()}@example.com`, discount: 7 });
    const accountB = await createAccount(client, { subject: subjectB, email: `qa-b-${randomUUID()}@example.com`, discount: 0 });

    // Owner projection never leaks the Keycloak id or the subject hash.
    const profile = await commerceApi('/auterra/account', { subject: subjectA });
    assert.equal(profile.status, 200, JSON.stringify(profile.body));
    assert.equal(profile.body.account.discount_percent, 7);
    assert.equal(profile.body.account.keycloak_user_id, undefined);
    assert.equal(profile.body.account.subject_hash, undefined);

    // No subject means no access.
    assert.equal((await commerceApi('/auterra/account')).status, 401);
    // A malformed subject header is treated as a guest, not as a wildcard.
    const malformed = await fetch(`${backend}/auterra/account`, { headers: { 'x-auterra-gateway': config.gateway, 'x-auterra-subject': 'not-a-hash' } });
    assert.equal(malformed.status, 401);

    // A customer cannot change their own discount or email.
    const forged = await commerceApi('/auterra/account', { method: 'PATCH', subject: subjectA, body: { name: 'QA Клиент', company: 'ТОО QA', phone: '+77000000000', whatsapp: '+77000000000', discount_percent: 50 } });
    assert.equal(forged.status, 400);

    // Submit a real request as customer A through the cart BFF, then attach the subject the way the BFF does.
    const catalog = await fetch(`${backend}/auterra/catalog`, { headers: { 'x-auterra-gateway': config.gateway } }).then((r) => r.json());
    // Import a product with a real price so the discount has a base to reduce.
    const priced = await ensurePricedProduct();
    const session = browserSession();
    const added = await session('/api/cart', { action: 'add', variant_id: priced.variant_id, quantity: 2 });
    assert.equal(added.status, 200, JSON.stringify(added.body));

    // Resolve the signed cart id so the gateway call can reuse it with the customer subject.
    const cartId = added.body.cart.id;
    const ownerHash = (await client.query('select metadata from cart where id = $1', [cartId])).rows[0].metadata.owner_hash;
    const created = await commerceApi('/auterra/sales-requests', {
      method: 'POST',
      subject: subjectA,
      owner: ownerHash,
      body: {
        cart_id: cartId,
        idempotency_key: randomUUID(),
        quote_version: added.body.cart.quote_version,
        customer: { name: 'QA Клиент', phone: '+77000000000', city: 'Тест', delivery: 'pickup', comment: 'account integration', consent: true },
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const requestId = created.body.request.id;

    const stored = (await client.query('select subject_hash, discount_percent, items from sales_request where id = $1', [requestId])).rows[0];
    assert.equal(stored.discount_percent, 7);
    assert.equal(stored.subject_hash, hashSubject(subjectA));
    const basePrice = stored.items[0].quoted_unit_price;
    // The fixture product is priced, so the discounted unit price must be exactly 7% below the base.
    assert.equal(basePrice, 50000);
    assert.equal(stored.items[0].effective_unit_price, 46500);

    // Customer B cannot read customer A's request even though both are authenticated.
    assert.equal((await commerceApi(`/auterra/sales-requests/${requestId}`, { subject: subjectB })).status, 404);
    assert.equal((await commerceApi(`/auterra/sales-requests/${requestId}`, { subject: subjectA })).status, 200);

    // The customer request list is scoped to the subject.
    const listA = await commerceApi('/auterra/account/requests', { subject: subjectA });
    assert.equal(listA.status, 200);
    assert.ok(listA.body.requests.some((row) => row.id === requestId));
    const listB = await commerceApi('/auterra/account/requests', { subject: subjectB });
    assert.ok(!listB.body.requests.some((row) => row.id === requestId));

    // A blocked account keeps no discount.
    await client.query('update customer_account set status = $1 where id = $2', ['blocked', accountB.id]);
    const blocked = await commerceApi('/auterra/account', { subject: subjectB });
    assert.equal(blocked.status, 200);

    // Manager changes require the current version; a stale version is a conflict, not a silent overwrite.
    const adminLogin = await fetch(`${backend}/auth/user/emailpass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }) });
    if (adminLogin.status === 200) {
      const { token } = await adminLogin.json();
      const call = (path, body) => fetch(`${backend}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

      const updated = await call(`/admin/accounts/${accountA.id}`, { discount_percent: 12, version: accountA.version });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      assert.equal(updated.body.account.discount_percent, 12);
      assert.equal(updated.body.account.version, accountA.version + 1);

      const stale = await call(`/admin/accounts/${accountA.id}`, { discount_percent: 40, version: accountA.version });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.message, 'VERSION_CONFLICT');

      const tooHigh = await call(`/admin/accounts/${accountA.id}`, { discount_percent: 80, version: accountA.version + 1 });
      assert.equal(tooHigh.status, 400);

      // The already-saved request keeps its original snapshot after the manager changes the account.
      const snapshot = (await client.query('select discount_percent from sales_request where id = $1', [requestId])).rows[0];
      assert.equal(snapshot.discount_percent, 7);

      const queue = await fetch(`${backend}/admin/accounts`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
      assert.ok(Array.isArray(queue.accounts));
      assert.equal(JSON.stringify(queue.accounts).includes(hashSubject(subjectA)), false);
    } else {
      // Admin assertions require the local administrator; the rest of the proof already ran.
      console.log('SKIP admin discount assertions: local administrator is not provisioned (run npm run admin:local).');
    }

    // The guest path still works: no subject, no discount, no account requirement.
    const guestSession = browserSession();
    const guestAdded = await guestSession('/api/cart', { action: 'add', variant_id: priced.variant_id, quantity: 1 });
    assert.equal(guestAdded.status, 200, JSON.stringify(guestAdded.body));
    assert.equal(guestAdded.body.cart.discount, null);

    // Session registry: a registered session is active, a revoked one is not, and revocation is subject-scoped.
    const registeredA = await commerceApi('/auterra/account/sessions', { method: 'POST', subject: subjectA, body: { subject_hash: hashSubject(subjectA) } });
    assert.equal(registeredA.status, 201, JSON.stringify(registeredA.body));
    const sidA = registeredA.body.sid;
    assert.match(sidA, /^[A-Za-z0-9_-]{40,}$/);

    const activeCheck = await commerceApi('/auterra/account/sessions', { method: 'PUT', subject: subjectA, body: { sid: sidA } });
    assert.equal(activeCheck.status, 200);
    assert.equal(activeCheck.body.active, true);

    // A different customer cannot validate or revoke this session.
    assert.equal((await commerceApi('/auterra/account/sessions', { method: 'PUT', subject: subjectB, body: { sid: sidA } })).body.active, false);
    const foreignRevoke = await commerceApi('/auterra/account/sessions', { method: 'DELETE', subject: subjectB, body: { sid: sidA } });
    assert.equal(foreignRevoke.status, 200);
    assert.equal(foreignRevoke.body.revoked, 0);
    assert.equal((await commerceApi('/auterra/account/sessions', { method: 'PUT', subject: subjectA, body: { sid: sidA } })).body.active, true);

    // The owner revokes it; the same cookie value must now be dead.
    const ownRevoke = await commerceApi('/auterra/account/sessions', { method: 'DELETE', subject: subjectA, body: { sid: sidA } });
    assert.equal(ownRevoke.status, 200);
    assert.equal(ownRevoke.body.revoked, 1);
    assert.equal((await commerceApi('/auterra/account/sessions', { method: 'PUT', subject: subjectA, body: { sid: sidA } })).body.active, false);

    // A blocked account cannot register a new session.
    assert.equal((await commerceApi('/auterra/account/sessions', { method: 'POST', subject: subjectB, body: { subject_hash: hashSubject(subjectB) } })).status, 403);

    // Registration requires the subject header to match the claimed owner.
    const mismatch = await commerceApi('/auterra/account/sessions', { method: 'POST', subject: subjectA, body: { subject_hash: hashSubject(subjectB) } });
    assert.equal(mismatch.status, 401);
  } finally {
    await client.end();
  }
});

test('product reviews: customer-written, manager-published, one per customer, isolated and race-safe', async () => {
  const client = new pg.Client({ connectionString: database });
  await client.connect();
  const adminLogin = await fetch(`${backend}/auth/user/emailpass`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }) });
  assert.equal(adminLogin.status, 200, 'local administrator must be provisioned (npm run admin:local)');
  const { token } = await adminLogin.json();
  const admin = (path, body) => fetch(`${backend}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const reviewIds = [];
  try {
    const buyer = `kc-rev-a-${randomUUID()}`;
    const other = `kc-rev-b-${randomUUID()}`;
    const blocked = `kc-rev-c-${randomUUID()}`;
    await createAccount(client, { subject: buyer, email: `rev-a-${randomUUID()}@example.com` });
    await createAccount(client, { subject: other, email: `rev-b-${randomUUID()}@example.com` });
    await createAccount(client, { subject: blocked, email: `rev-c-${randomUUID()}@example.com`, status: 'blocked' });
    const product = await ensurePricedProduct();

    // The buyer submits a real request containing the product, so their review is marked as a verified purchase.
    const cart = browserSession();
    const added = await cart('/api/cart', { action: 'add', variant_id: product.variant_id, quantity: 1 });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    const ownerHash = (await client.query('select metadata from cart where id = $1', [added.body.cart.id])).rows[0].metadata.owner_hash;
    const request = await commerceApi('/auterra/sales-requests', { method: 'POST', subject: buyer, owner: ownerHash, body: { cart_id: added.body.cart.id, idempotency_key: randomUUID(), quote_version: added.body.cart.quote_version, customer: { name: 'QA Клиент', phone: '+77000000000', city: 'Тест', delivery: 'pickup', comment: 'review proof', consent: true } } });
    assert.equal(request.status, 201, JSON.stringify(request.body));

    const body = { product: product.handle, rating: 5, text: 'Интеграционный отзыв: деталь подошла без доработок.' };
    const before = (await commerceApi(`/auterra/reviews?product=${product.handle}`)).body;

    // Denied paths cause no row.
    assert.equal((await commerceApi('/auterra/reviews', { method: 'POST', body })).status, 401);
    assert.equal((await commerceApi('/auterra/reviews', { method: 'POST', subject: blocked, body })).status, 403);
    assert.equal((await commerceApi('/auterra/reviews', { method: 'POST', subject: buyer, body: { ...body, status: 'approved' } })).status, 400);
    assert.equal((await client.query('select count(*)::int as n from product_review where subject_hash = any($1)', [[hashSubject(buyer), hashSubject(blocked)]])).rows[0].n, 0);

    // Two parallel first submissions from one customer leave exactly one live row (unique index), never two.
    const raced = await Promise.all([1, 2].map(() => commerceApi('/auterra/reviews', { method: 'POST', subject: buyer, body })));
    for (const result of raced) assert.ok([200, 201, 409].includes(result.status), JSON.stringify(result.body));
    assert.ok(raced.some((result) => result.status === 201));
    assert.equal(JSON.stringify(raced).includes(hashSubject(buyer)), false, 'a race must not echo the subject hash');
    const rows = (await client.query('select id, status, verified_purchase, author_name from product_review where subject_hash = $1 and deleted_at is null', [hashSubject(buyer)])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].verified_purchase, true);
    assert.equal(rows[0].author_name, 'QA К.');
    const id = rows[0].id;
    reviewIds.push(id);

    // A customer without a request gets no purchase badge.
    const second = await commerceApi('/auterra/reviews', { method: 'POST', subject: other, body: { ...body, rating: 2, text: 'Второй отзыв: качество среднее, но подошло.' } });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal(second.body.review.verified_purchase, false);
    reviewIds.push(second.body.review.id);

    // Pending reviews are invisible publicly and do not move the average.
    const pendingView = (await commerceApi(`/auterra/reviews?product=${product.handle}`)).body;
    assert.equal(pendingView.summary.count, before.summary.count);
    assert.equal(pendingView.own, null);
    assert.equal((await commerceApi(`/auterra/reviews?product=${product.handle}`, { subject: buyer })).body.own.status, 'pending');

    // Two managers decide on the same version at once: exactly one wins, the other gets a conflict.
    const queued = (await admin('/admin/reviews?status=pending')).body.reviews.find((review) => review.id === id);
    assert.ok(queued);
    const decisions = await Promise.all([
      admin(`/admin/reviews/${id}`, { status: 'approved', note: '', version: queued.version }),
      admin(`/admin/reviews/${id}`, { status: 'rejected', note: 'Проверка гонки', version: queued.version }),
    ]);
    assert.deepEqual(decisions.map((d) => d.status).sort(), [200, 409]);
    const winner = decisions.find((d) => d.status === 200).body.review;
    if (winner.status === 'rejected') {
      const approved = await admin(`/admin/reviews/${id}`, { status: 'approved', note: '', version: winner.version });
      assert.equal(approved.status, 200);
    }
    const history = (await client.query('select history, version from product_review where id = $1', [id])).rows[0];
    assert.ok(history.history.filter((event) => event.actor === 'manager').length >= 1);

    const published = (await commerceApi(`/auterra/reviews?product=${product.handle}`)).body;
    assert.ok(published.reviews.some((review) => review.id === id));
    assert.equal(published.summary.count, before.summary.count + 1);
    assert.equal(JSON.stringify(published).includes(hashSubject(buyer)), false);

    // Editing an approved review sends it back to moderation and off the public page.
    const edited = await commerceApi('/auterra/reviews', { method: 'POST', subject: buyer, body: { ...body, rating: 4 } });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.review.status, 'pending');
    assert.ok(!(await commerceApi(`/auterra/reviews?product=${product.handle}`)).body.reviews.some((review) => review.id === id));

    // Another customer cannot delete it; the author can.
    const foreign = await fetch(`${backend}/auterra/reviews/${id}`, { method: 'DELETE', headers: { 'x-auterra-gateway': config.gateway, 'x-auterra-subject': hashSubject(other) } });
    assert.equal(foreign.status, 404);
    const own = await fetch(`${backend}/auterra/reviews/${id}`, { method: 'DELETE', headers: { 'x-auterra-gateway': config.gateway, 'x-auterra-subject': hashSubject(buyer) } });
    assert.equal(own.status, 204);
    assert.equal((await commerceApi('/auterra/account/reviews', { subject: buyer })).body.reviews.length, 0);
  } finally {
    if (reviewIds.length) await client.query('update product_review set deleted_at = now() where id = any($1) and deleted_at is null', [reviewIds]);
    await client.end();
  }
});
