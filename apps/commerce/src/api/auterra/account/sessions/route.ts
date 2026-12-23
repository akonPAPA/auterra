// Server-side session registry: the storefront registers each issued session, validates it on use,
// and can revoke every other session when the customer asks for it.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { readSubjectHeader } from '../../../../lib/account-policy';
import { isSessionId, isSessionActive, isRateLimited, newSessionId, SESSION_RATE_WINDOW_MS, sessionsToTrim } from '../../../../lib/session-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

const RegisterInput = z.object({
  subject_hash: z.string().regex(/^[a-f0-9]{64}$/),
  /** Coarse label computed by the storefront from the User-Agent; optional so older clients keep working. */
  device_label: z.string().trim().max(60).optional().default(''),
  /** Salted address hash computed by the storefront; never a raw address. */
  client_fingerprint: z.string().trim().max(64).optional().default(''),
}).strict();
const ValidateInput = z.object({ sid: z.string().min(20).max(80) }).strict();

/** Register a freshly issued session and return the opaque id the cookie must carry. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = RegisterInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_SESSION' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);

  // Only a verified subject may register, and only for itself.
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject || subject !== parsed.data.subject_hash) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }

  const [account] = await service.listCustomerAccounts({ subject_hash: subject });
  if (!account) { res.status(404).json({ message: 'ACCOUNT_NOT_FOUND' }); return; }
  if (account.status === 'blocked') { res.status(403).json({ message: 'ACCOUNT_BLOCKED' }); return; }

  // Reject a burst before it is stored: a login loop must not fill the registry.
  const recent = await service.listCustomerSessions({ subject_hash: subject }, { order: { created_at: 'DESC' }, take: 50 });
  if (isRateLimited(recent as any[])) {
    res.status(429).json({ message: 'TOO_MANY_SESSIONS', retry_after_seconds: Math.ceil(SESSION_RATE_WINDOW_MS / 1000) });
    return;
  }

  const now = new Date();
  const sid = newSessionId();
  await service.createCustomerSessions({
    sid,
    subject_hash: subject,
    last_seen_at: now,
    revoked_at: null,
    revoked_reason: '',
    device_label: parsed.data.device_label.slice(0, 60),
    client_fingerprint: parsed.data.client_fingerprint.slice(0, 64),
  });

  // Keep the registry bounded: revoke the oldest sessions beyond the limit.
  for (const stale of sessionsToTrim(recent as any[])) {
    // Medusa updates by primary key, so resolve the row first rather than passing the natural key.
    const [row] = await service.listCustomerSessions({ sid: stale });
    if (row) await service.updateCustomerSessions({ id: row.id, revoked_at: now, revoked_reason: 'replaced' });
  }

  res.status(201).json({ sid, active: true });
}

/** Validate a session on each request; a revoked or unknown session is not active. */
export async function PUT(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ValidateInput.safeParse(req.body);
  if (!parsed.success || !isSessionId(parsed.data.sid)) { res.status(400).json({ message: 'INVALID_SESSION' }); return; }
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [record] = await service.listCustomerSessions({ sid: parsed.data.sid, subject_hash: subject });
  const active = isSessionActive(record as any);
  // Touch last_seen only for a live session, so a revoked cookie cannot keep itself alive.
  if (active && record) await service.updateCustomerSessions({ id: record.id, last_seen_at: new Date() });

  res.setHeader('Cache-Control', 'no-store');
  res.json({ active });
}

/** Revoke sessions for the caller: one specific session, or every session except the current one. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);

  const body = z.object({ sid: z.string().min(20).max(80).optional(), keep_sid: z.string().min(20).max(80).optional(), reason: z.string().max(40).optional() }).strict().safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ message: 'INVALID_REQUEST' }); return; }
  const { sid, keep_sid, reason } = body.data;

  // Always scope by subject: a customer can never revoke someone else's session.
  const sessions = await service.listCustomerSessions({ subject_hash: subject }, { take: 100 });
  const now = new Date();
  const targets = sessions.filter((record: any) => {
    if (!isSessionActive(record)) return false;
    if (sid) return record.sid === sid;
    if (keep_sid) return record.sid !== keep_sid;
    return false;
  });

  for (const record of targets) {
    // Medusa updates by primary key; the natural key only locates the row.
    await service.updateCustomerSessions({ id: (record as any).id, revoked_at: now, revoked_reason: (reason || (sid ? 'logout' : 'revoked')).slice(0, 40) });
  }

  res.json({ revoked: targets.length });
}
