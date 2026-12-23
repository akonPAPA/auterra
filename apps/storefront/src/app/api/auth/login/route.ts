// Start the Keycloak Authorization Code + PKCE flow; never trust a caller-supplied identity.
import { NextResponse } from 'next/server';
import { beginLogin, safeReturnTo } from '@/lib/auth';

/** Redirect the browser to Keycloak with a fresh state, nonce and PKCE verifier. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const returnTo = safeReturnTo(params.get('returnTo'));
  const loginHint = params.get('login_hint');
  const action = params.get('action') === 'update_password' ? 'update_password' : 'login';
  // Prefer the configured public origin so the browser never lands on an unintended host alias.
  const origin = process.env.STOREFRONT_ORIGIN?.split(',')[0]?.trim() || new URL(request.url).origin;
  try {
    const url = await beginLogin({ returnTo, loginHint, action, afterRegistration: params.get('intent') === 'register' });
    return NextResponse.redirect(url, { status: 303 });
  } catch (error) {
    const status = (error as { status?: number }).status;
    const target = new URL('/login', origin);
    target.searchParams.set('error', status === 503 ? 'auth_unavailable' : 'auth_failed');
    return NextResponse.redirect(target, { status: 303 });
  }
}
