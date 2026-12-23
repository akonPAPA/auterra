// Create a customer identity. The browser sends business intent only; discount and status are server-owned.
import { z } from 'zod';
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

const Registration = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(160).default(''),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/).default(''),
  whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/).default(''),
  password: z.string().min(10).max(128),
  consent: z.literal(true),
}).strict();

/** Validate, forward to commerce, and return the email the browser should prefill at Keycloak. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const parsed = Registration.safeParse(await request.json());
    if (!parsed.success) return Response.json({ message: 'Проверьте имя, email, телефон и пароль (не менее 10 символов).', errors: parsed.error.flatten() }, { status: 400 });
    await commerce('/auterra/accounts', { method: 'POST', body: JSON.stringify(parsed.data) });
    return Response.json({ login_hint: parsed.data.email }, { status: 201 });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403) return Response.json({ message: 'Страница устарела или открыта с другого адреса. Обновите страницу и повторите.' }, { status: 403 });
    if (status === 409) return Response.json({ message: 'Аккаунт с таким email уже существует. Войдите или восстановите доступ.' }, { status: 409 });
    if (status === 503) return Response.json({ message: 'Регистрация временно недоступна. Попробуйте позже.' }, { status: 503 });
    return apiError(error);
  }
}
