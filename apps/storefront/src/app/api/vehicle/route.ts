// Keep VINs in POST bodies and within AUTERRA; no external decoder or public URL receives the identifier.
import { apiError, checkOrigin, commerce } from '@/lib/commerce';
/** Forward a bounded local structure-check request after enforcing the storefront origin. */
export async function POST(request: Request) {
  try { await checkOrigin(request); const text = await request.text(); if (text.length > 2000) return Response.json({ message: 'Слишком большой запрос' }, { status: 400 }); return Response.json(await commerce('/auterra/vehicle', { method: 'POST', body: text }), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return apiError(error); }
}
