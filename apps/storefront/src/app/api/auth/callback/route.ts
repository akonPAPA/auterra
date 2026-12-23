// Finish the Keycloak flow: verify state and nonce, then issue one sealed storefront session cookie.
import { NextResponse } from 'next/server';
import { completeLogin, consumeFlow, logoutUrl, registerSession, revokeSessions, safeReturnTo, sameSecret, sessionContext, writeSession } from '@/lib/auth';

/** Redirect to a same-origin path, preferring the configured public origin so the host never drifts. */
function redirectTo(request: Request, path: string) {
  const origin = process.env.STOREFRONT_ORIGIN?.split(',')[0]?.trim() || new URL(request.url).origin;
  return NextResponse.redirect(new URL(path, origin), { status: 303 });
}

/** Reject anything that is not the exact callback this browser started, then redirect to the intended page. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const flow = await consumeFlow();
  const failed = (reason: string) => redirectTo(request, `/login?error=${reason}`);

  if (!flow) return failed('flow_expired');
  const state = params.get('state') || '';
  if (!sameSecret(state, flow.state)) return failed('state_mismatch');
  if (params.get('error')) return failed('cancelled');
  const code = params.get('code');
  if (!code || code.length > 4096) return failed('missing_code');

  try {
    const identity = await completeLogin(code, flow);
    // After registration only the new account may be signed in; never hand its owner someone else's session.
    // End the other identity's Keycloak session too, otherwise the next sign-in would silently reuse it again.
    if (flow.expected_email && identity.email.toLowerCase() !== flow.expected_email) {
      return redirectTo(request, await logoutUrl('/login?error=account_mismatch', identity.id_token));
    }
    // Register server-side first: a session that cannot be revoked must not be issued at all.
    const sid = await registerSession(identity, await sessionContext());
    if (!sid) return failed('session_unavailable');
    await writeSession({ ...identity, sid });
    // A password change is a good moment to end sessions left open elsewhere.
    if (flow.action === 'update_password') {
      await revokeSessions({ ...identity, sid, expires_at: 0 }, { keepCurrent: true }).catch(() => { /* Best effort; the change already succeeded. */ });
    }
    const target = flow.action === 'update_password' ? '/account/security?updated=1' : safeReturnTo(flow.return_to);
    return redirectTo(request, target);
  } catch {
    return failed('login_failed');
  }
}
