// List the customer's own active sessions and end the ones they no longer trust.
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

/** Forward only the session handle; the subject identifies the customer on the server. */
export async function GET() {
  try {
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    // The current sid comes from the verified session, never from a query parameter a client could set.
    const query = session.sid ? `?sid=${encodeURIComponent(session.sid.slice(0, 80))}` : '';
    const result = await commerce(`/auterra/account/sessions/list${query}`, { headers: accountHeaders(session) });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return apiError(e); }
}

/** Revoke one session, or every other session when `scope=others` is requested. */
export async function DELETE(request: Request) {
  try {
    await checkOrigin(request);
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    // The browser may choose "others"; it may never choose a target outside its own account.
    const scope = body?.scope === 'others' ? 'others' : 'current';
    const payload = scope === 'others' ? { keep_sid: session.sid, reason: 'revoked' } : { sid: session.sid, reason: 'logout' };
    const result = await commerce('/auterra/account/sessions', { method: 'DELETE', headers: accountHeaders(session), body: JSON.stringify(payload) });
    return Response.json(result);
  } catch (e) { return apiError(e); }
}
