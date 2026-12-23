// Session lifecycle rules shared by the HTTP routes and tests.
// A sealed cookie proves the browser was authenticated; this registry proves the session was not ended.
import { randomBytes } from 'node:crypto';

/** Maximum sessions kept per customer; older ones are revoked so the list stays bounded. */
export const MAX_SESSIONS_PER_CUSTOMER = 10;

/** New sessions allowed per customer in a sliding window; a burst usually means a retry loop or abuse. */
export const SESSION_RATE_LIMIT = 5;
export const SESSION_RATE_WINDOW_MS = 10 * 60 * 1000;

/** Opaque session id: 32 random bytes, base64url, no structure a client could guess or forge. */
export function newSessionId() {
  return randomBytes(32).toString('base64url');
}

/** Reject anything that is not a plausible session id before touching the database. */
export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 20 && value.length <= 80 && /^[A-Za-z0-9_-]+$/.test(value);
}

export type SessionRecord = {
  sid: string;
  subject_hash: string;
  created_at: string | Date;
  last_seen_at: string | Date;
  revoked_at: string | Date | null;
  revoked_reason?: string;
  device_label?: string;
};

/** A session is usable only while it has not been revoked and is not older than the cookie itself. */
export function isSessionActive(record: SessionRecord | null | undefined, now = Date.now()) {
  if (!record) return false;
  if (record.revoked_at) return false;
  const created = new Date(record.created_at).getTime();
  if (!Number.isFinite(created) || created > now + 60000) return false;
  return true;
}

/** Session ids that must be revoked to keep only the newest N active sessions for one customer. */
export function sessionsToTrim(records: SessionRecord[], limit = MAX_SESSIONS_PER_CUSTOMER) {
  const active = records.filter((record) => isSessionActive(record));
  return active.slice(limit).map((record) => record.sid);
}

/** Count sessions created inside the sliding window; used to reject a burst before it is stored. */
export function recentSessionCount(records: SessionRecord[], windowMs = SESSION_RATE_WINDOW_MS, now = Date.now()) {
  const since = now - windowMs;
  return records.filter((record) => {
    const created = new Date(record.created_at).getTime();
    return Number.isFinite(created) && created >= since;
  }).length;
}

/** True when one more session would exceed the allowed burst for this customer. */
export function isRateLimited(records: SessionRecord[], windowMs = SESSION_RATE_WINDOW_MS, limit = SESSION_RATE_LIMIT, now = Date.now()) {
  return recentSessionCount(records, windowMs, now) >= limit;
}

/** Project a session for its owner: a short display handle, never the full session id. */
export function publicSessionView(record: SessionRecord, currentSid?: string) {
  const iso = (value: string | Date | null) => (value ? new Date(value).toISOString() : null);
  return {
    id: String(record.sid).slice(0, 12),
    created_at: iso(record.created_at),
    last_seen_at: iso(record.last_seen_at),
    revoked_at: iso(record.revoked_at),
    revoked_reason: typeof record.revoked_reason === 'string' ? record.revoked_reason.slice(0, 40) : '',
    device: typeof record.device_label === 'string' ? record.device_label.slice(0, 60) : '',
    // Compare the full ids before truncating, otherwise the "this device" flag never matches.
    current: typeof currentSid === 'string' && currentSid.length > 0 ? record.sid === currentSid : false,
  };
}
