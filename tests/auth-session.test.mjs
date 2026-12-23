// Session sealing must reject tampering, wrong purposes and open redirects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { flowFingerprint, pkceChallenge, safeReturnTo, sameSecret, seal, subjectHash, unseal } from '../apps/storefront/src/lib/session-seal.ts';

const SECRET = 'a'.repeat(48);

test('a sealed payload round-trips and is not readable in plaintext', () => {
  const value = seal({ sub: 'user-1', email: 'qa@example.com' }, 'session', SECRET);
  assert.ok(!value.includes('user-1'));
  assert.deepEqual(unseal(value, 'session', SECRET), { sub: 'user-1', email: 'qa@example.com' });
});

test('a modified byte or truncated payload is rejected', () => {
  const value = seal({ sub: 'user-1' }, 'session', SECRET);
  const [iv, tag, body] = value.split('.');
  assert.equal(unseal(`${iv}.${tag}.${body.slice(0, -2)}AA`, 'session', SECRET), null);
  assert.equal(unseal(`${iv}.${tag}`, 'session', SECRET), null);
  assert.equal(unseal('', 'session', SECRET), null);
  assert.equal(unseal(undefined, 'session', SECRET), null);
});

test('a flow cookie cannot be replayed as a session cookie', () => {
  const value = seal({ state: 'x' }, 'flow', SECRET);
  assert.equal(unseal(value, 'session', SECRET), null);
  assert.deepEqual(unseal(value, 'flow', SECRET), { state: 'x' });
});

test('a different secret cannot open the payload', () => {
  const value = seal({ sub: 'user-1' }, 'session', SECRET);
  assert.equal(unseal(value, 'session', 'b'.repeat(48)), null);
});

test('return paths stay same-origin', () => {
  assert.equal(safeReturnTo('/account/requests'), '/account/requests');
  assert.equal(safeReturnTo('//evil.example'), '/account');
  assert.equal(safeReturnTo('https://evil.example'), '/account');
  assert.equal(safeReturnTo('/\\evil'), '/account');
  assert.equal(safeReturnTo('/a\r\nLocation: x'), '/account');
  assert.equal(safeReturnTo(null), '/account');
  assert.equal(safeReturnTo(''), '/account');
});

test('subjects are hashed deterministically and never stored raw', () => {
  const hash = subjectHash('kc-user-1');
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, subjectHash('kc-user-1'));
  assert.notEqual(hash, subjectHash('kc-user-2'));
  assert.ok(!hash.includes('kc-user-1'));
});

test('PKCE challenge is the unpadded base64url of the SHA-256 digest', () => {
  // RFC 7636 Appendix B vector.
  assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('a session carrying an ID token still fits in one cookie and stays sealed', () => {
  // Measured against Keycloak 26.4: id_token ~1.2 kB, sealed session ~2.0 kB. The 4 kB cookie limit is the constraint.
  const idToken = `eyJ${'a'.repeat(1200)}.${'b'.repeat(300)}.${'c'.repeat(300)}`;
  const session = { sub: 'f'.repeat(36), email: 'qa@example.com', name: 'QA Клиент', company: 'ТОО QA', phone: '+7 700 000 00 00', whatsapp: '+7 700 000 00 00', expires_at: Math.floor(Date.now() / 1000) + 2592000, id_token: idToken };
  const sealed = seal(session, 'session', SECRET);
  assert.ok(sealed.length < 4000, `sealed session must fit a cookie, got ${sealed.length}`);
  // The token must not be readable in the cookie value.
  assert.ok(!sealed.includes('eyJ'));
  assert.equal(unseal(sealed, 'session', SECRET).id_token, idToken);
});

test('a session with a valid ID token is still rejected when tampered', () => {
  const sealed = seal({ sub: 'u', id_token: 'x'.repeat(100) }, 'session', SECRET);
  const [iv, tag, body] = sealed.split('.');
  assert.equal(unseal(`${iv}.${tag}.${body.slice(0, -2)}AA`, 'session', SECRET), null);
});

test('constant-time comparison rejects different lengths and empty values', () => {
  assert.equal(sameSecret('abc', 'abc'), true);
  assert.equal(sameSecret('abc', 'abd'), false);
  assert.equal(sameSecret('abc', 'abcd'), false);
  assert.equal(sameSecret('', ''), false);
});

test('flow fingerprints are stable per secret and short enough for a header', () => {
  const fingerprint = flowFingerprint('state-1', SECRET);
  assert.equal(fingerprint, flowFingerprint('state-1', SECRET));
  assert.notEqual(fingerprint, flowFingerprint('state-2', SECRET));
  assert.equal(fingerprint.length, 16);
});
