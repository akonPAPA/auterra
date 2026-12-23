// End both the storefront session and the upstream Keycloak session.
import { NextResponse } from 'next/server';
import { clearSession, logoutUrl, readSession, revokeSessions, safeReturnTo } from '@/lib/auth';

/** Prefer the configured public origin so the browser never lands on an unintended host alias. */
function publicOrigin() {
  return process.env.STOREFRONT_ORIGIN?.split(',')[0]?.trim() || 'http://127.0.0.1:3000';
}

/** Clear the sealed cookie first, then hand the browser to Keycloak's logout endpoint. */
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const allowed = (process.env.STOREFRONT_ORIGIN || 'http://127.0.0.1:3000').split(',');
  if (!origin || !allowed.includes(origin)) return NextResponse.json({ message: 'ORIGIN_DENIED' }, { status: 403 });
  const session = await readSession();
  // Revoke server-side before clearing: a copied cookie must stop working immediately.
  if (session) await revokeSessions(session, { sid: session.sid }).catch(() => { /* Logout must still clear locally. */ });
  await clearSession();
  const target = await logoutUrl(safeReturnTo(new URL(request.url).searchParams.get('returnTo'), '/'), session?.id_token);
  // A signed-in user must also leave Keycloak; a guest only needs the local cookie removed.
  return NextResponse.json({ redirect: session ? target : '/' });
}

/** Support a plain link so the account menu can log out without JavaScript. */
export async function GET(request: Request) {
  const session = await readSession();
  if (session) await revokeSessions(session, { sid: session.sid }).catch(() => { /* Logout must still clear locally. */ });
  await clearSession();
  const target = await logoutUrl(safeReturnTo(new URL(request.url).searchParams.get('returnTo'), '/'), session?.id_token);
  // A guest has no upstream session to end, so send them straight home instead of through Keycloak.
  if (!session?.id_token) return NextResponse.redirect(new URL(safeReturnTo(new URL(request.url).searchParams.get('returnTo'), '/'), publicOrigin()), { status: 303 });
  return NextResponse.redirect(target, { status: 303 });
}
