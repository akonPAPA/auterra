// Proxy only public search parameters; the browser never receives the commerce gateway credential.
import { apiError, commerce } from '@/lib/commerce';
/** Return a small autocomplete page; complete result pages are rendered on the server. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get('q') || '';
  if (q.length > 120) return Response.json({ message: 'Поиск ограничен 120 символами' }, { status: 400 });
  const allowed = new URLSearchParams({ q, limit: '6' });
  try { return Response.json(await commerce(`/auterra/search?${allowed}`), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return apiError(error); }
}
