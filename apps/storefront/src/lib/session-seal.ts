// Framework-free cryptographic primitives for the storefront session.
// Kept separate from next/headers so the invariants can be tested without a Next runtime.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Derive one 32-byte key per purpose so a flow cookie can never be replayed as a session cookie. */
function key(purpose: string, secret: string | undefined = process.env.SESSION_SECRET) {
  if (!secret || secret.length < 32) throw Object.assign(new Error('SESSION_SECRET_NOT_CONFIGURED'), { status: 503 });
  return createHash('sha256').update(`${purpose}:${secret}`).digest();
}

/** Seal a payload as iv.tag.ciphertext (base64url) so its contents are unreadable and tamper-evident. */
export function seal(payload: unknown, purpose = 'session', secret?: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose, secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.');
}

/** Open a sealed payload; any modification, wrong purpose or malformed input returns null instead of throwing. */
export function unseal<T>(value: string | undefined, purpose = 'session', secret?: string): T | null {
  // A session may carry a verified ID token for logout, so the bound is larger than a bare profile cookie.
  if (!value || value.length > 8000) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  try {
    const [iv, tag, body] = parts.map((part) => Buffer.from(part, 'base64url'));
    if (iv.length !== 12 || tag.length !== 16 || !body.length) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(purpose, secret), iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** Hash the subject so commerce matches accounts without ever storing a raw Keycloak identifier. */
export function subjectHash(sub: string) {
  return createHash('sha256').update(`auterra-subject:${sub}`).digest('hex');
}

/** Base64url without padding, as required by RFC 7636. */
export function base64url(buffer: Buffer) {
  return buffer.toString('base64url');
}

/** PKCE S256 challenge for the generated verifier. */
export function pkceChallenge(verifier: string) {
  return base64url(createHash('sha256').update(verifier).digest());
}

/** Accept only same-origin relative paths so a crafted return_to cannot become an open redirect. */
export function safeReturnTo(value: string | null | undefined, fallback = '/account') {
  if (!value) return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  if (/[\r\n\t]/.test(value) || value.length > 300) return fallback;
  return value;
}

/** Constant-time comparison for opaque callback values. */
export function sameSecret(a: string, b: string) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Bound a claim to a display-safe string so a hostile IdP cannot amplify the payload. */
export function claimText(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** HMAC fingerprint used to correlate a flow without exposing its contents. */
export function flowFingerprint(value: string, secret?: string) {
  return createHmac('sha256', key('flow', secret)).update(value).digest('hex').slice(0, 16);
}
