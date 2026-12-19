// Forward real VIN/FRAME decode + catalog lookup through the private Medusa gateway with Origin enforcement.
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

/** Keep VIN identifiers strictly in POST bodies with no-store caching. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const text = await request.text();
    if (text.length > 2000) return Response.json({ message: 'Слишком большой запрос' }, { status: 400 });
    return Response.json(await commerce('/auterra/vehicle/decode', { method: 'POST', body: text }), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return apiError(error);
  }
}
