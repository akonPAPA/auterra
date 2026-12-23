// Session registry rules: ids must be unguessable, revocation must win, and trimming must stay bounded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SESSIONS_PER_CUSTOMER, SESSION_RATE_LIMIT, SESSION_RATE_WINDOW_MS, isRateLimited, isSessionActive, isSessionId, newSessionId, publicSessionView, recentSessionCount, sessionsToTrim } from '../apps/commerce/src/lib/session-policy.ts';
import { clientFingerprint, describeDevice } from '../apps/storefront/src/lib/device-label.ts';

const now = Date.now();
const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString();
const SECRET = 'a'.repeat(48);

/** Build an active session record for the trimming and projection tests. */
function record(sid, { revoked = null, created = iso() } = {}) {
  return { sid, subject_hash: 'a'.repeat(64), created_at: created, last_seen_at: created, revoked_at: revoked, revoked_reason: revoked ? 'logout' : '' };
}

test('session ids are unguessable and pass their own validator', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newSessionId()));
  assert.equal(ids.size, 50);
  for (const sid of ids) {
    assert.equal(isSessionId(sid), true);
    assert.ok(sid.length >= 40);
  }
});

test('malformed session ids are rejected before touching the database', () => {
  for (const value of ['', 'short', 'has space', 'has.dot', 'a'.repeat(200), null, undefined, 12345, {}]) {
    assert.equal(isSessionId(value), false, `accepted ${JSON.stringify(value)}`);
  }
});

test('a revoked session is never active, regardless of age', () => {
  assert.equal(isSessionActive(record('sid-1', { revoked: iso() })), false);
  assert.equal(isSessionActive(null), false);
  assert.equal(isSessionActive(undefined), false);
});

test('an active session with a sane timestamp is usable', () => {
  assert.equal(isSessionActive(record('sid-1')), true);
});

test('a session created far in the future is rejected as corrupt', () => {
  assert.equal(isSessionActive(record('sid-1', { created: iso(60 * 60 * 1000) })), false);
});

test('trimming keeps only the newest N active sessions', () => {
  const rows = Array.from({ length: MAX_SESSIONS_PER_CUSTOMER + 3 }, (_, n) => record(`sid-${n}`, { created: iso(-n * 1000) }));
  const stale = sessionsToTrim(rows);
  assert.equal(stale.length, 3);
  // The oldest three are the ones dropped.
  assert.deepEqual(stale, [`sid-${MAX_SESSIONS_PER_CUSTOMER}`, `sid-${MAX_SESSIONS_PER_CUSTOMER + 1}`, `sid-${MAX_SESSIONS_PER_CUSTOMER + 2}`]);
});

test('trimming ignores already revoked sessions', () => {
  const rows = [record('a'), record('b', { revoked: iso() }), record('c')];
  assert.deepEqual(sessionsToTrim(rows, 5), []);
});

test('the owner projection hides the full session id and marks the current device', () => {
  const view = publicSessionView(record('full-session-id-value-1234567890'), 'full-session-id-value-1234567890');
  assert.equal(view.id.length, 12);
  assert.ok(!JSON.stringify(view).includes('full-session-id-value-1234567890'));
  assert.equal(view.current, true);

  const other = publicSessionView(record('full-session-id-value-1234567890'), 'different-session-id-000000000000');
  assert.equal(other.current, false);
});

test('the owner projection never claims current without a sid to compare', () => {
  assert.equal(publicSessionView(record('abc-123456789012345')).current, false);
  assert.equal(publicSessionView(record('abc-123456789012345'), '').current, false);
});

test('a burst of new sessions is rate limited inside the window', () => {
  const rows = Array.from({ length: SESSION_RATE_LIMIT }, (_, n) => record(`sid-${n}`, { created: iso(-n * 1000) }));
  assert.equal(isRateLimited(rows), true);
  assert.equal(isRateLimited(rows.slice(1)), false);
});

test('sessions older than the window do not count toward the limit', () => {
  const old = Array.from({ length: SESSION_RATE_LIMIT + 5 }, (_, n) => record(`sid-${n}`, { created: iso(-SESSION_RATE_WINDOW_MS - (n + 1) * 1000) }));
  assert.equal(isRateLimited(old), false);
  assert.equal(recentSessionCount(old), 0);
});

test('revoked sessions still count toward the window, so a retry loop cannot bypass the limit', () => {
  const rows = Array.from({ length: SESSION_RATE_LIMIT }, (_, n) => record(`sid-${n}`, { created: iso(-n * 1000), revoked: iso(-n * 500) }));
  assert.equal(isRateLimited(rows), true);
});

test('the device label is coarse, stable and never echoes the raw user agent', () => {
  const chromeWindows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  assert.equal(describeDevice(chromeWindows), 'Chrome · Windows');
  assert.equal(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'), 'Safari · iOS');
  assert.equal(describeDevice('Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/133.0'), 'Firefox · Linux');
  assert.equal(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Edg/131.0.0.0'), 'Edge · macOS');
  assert.equal(describeDevice(''), 'Неизвестное устройство');
  assert.equal(describeDevice(null), 'Неизвестное устройство');
  assert.ok(!describeDevice(chromeWindows).includes('Mozilla'));
});

test('the client fingerprint is salted, truncated and never the address itself', () => {
  const fingerprint = clientFingerprint('203.0.113.7', SECRET);
  assert.match(fingerprint, /^[a-f0-9]{32}$/);
  assert.equal(fingerprint, clientFingerprint('203.0.113.7', SECRET));
  assert.notEqual(fingerprint, clientFingerprint('203.0.113.8', SECRET));
  assert.notEqual(fingerprint, clientFingerprint('203.0.113.7', 'b'.repeat(48)));
  assert.ok(!fingerprint.includes('203.0.113.7'));
  // A proxy chain uses the first address only.
  assert.equal(clientFingerprint('203.0.113.7, 10.0.0.1', SECRET), fingerprint);
  assert.equal(clientFingerprint(null, SECRET), '');
});

test('the device label is bounded so a hostile user agent cannot amplify storage', () => {
  const label = describeDevice('Mozilla/5.0 ' + 'A'.repeat(5000));
  assert.ok(label.length <= 60, `label too long: ${label.length}`);
  const view = publicSessionView({ ...record('sid-device-000000000'), device_label: 'B'.repeat(500) });
  assert.ok(view.device.length <= 60);
});
