// Read or update the signed-in customer's own profile through the trusted commerce boundary.
import { z } from 'zod';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

const Profile = z.object({
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(160).default(''),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/).default(''),
  whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/).default(''),
}).strict();

/** Return the owner projection or 401 when there is no verified session. */
export async function GET() {
  try {
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    return Response.json(await commerce('/auterra/account', { headers: accountHeaders(session) }), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return apiError(e); }
}

/** Accept only display fields; email, discount and status are never forwarded from the browser. */
export async function PATCH(request: Request) {
  try {
    await checkOrigin(request);
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    const parsed = Profile.safeParse(await request.json());
    if (!parsed.success) return Response.json({ message: 'Проверьте имя, компанию и телефоны.', errors: parsed.error.flatten() }, { status: 400 });
    return Response.json(await commerce('/auterra/account', { method: 'PATCH', headers: accountHeaders(session), body: JSON.stringify(parsed.data) }));
  } catch (e) { return apiError(e); }
}
