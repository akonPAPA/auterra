// Real VIN/FRAME decoding + catalog parts lookup endpoint.
// Runs official NHTSA vPIC decode (for VIN) with local ISO 3779/JDM fallback and returns matching catalog candidates.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { VehicleInput } from '../../../../lib/vehicle';
import { decodeVehicleReal } from '../../../../lib/vin-decoder';
import { getPublicCatalog } from '../../../../lib/public-catalog';

const DecodeBody = VehicleInput.extend({
  part_query: z.string().trim().max(120).optional().default(''),
  category: z.string().trim().max(80).optional().default(''),
}).strict();

/** Decode the vehicle in real time and return relevant catalog items without ever faking verified OEM fitment. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = DecodeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Проверьте формат VIN / FRAME или параметры поиска' });
    return;
  }

  const { part_query, category, ...vehicleFields } = parsed.data;
  try {
    const result = await decodeVehicleReal(vehicleFields);
    const { index } = await getPublicCatalog(req.scope);

    // Search catalog by explicit part query / category first; otherwise surface top catalog items for quick selection.
    const searched = index.search({
      q: part_query || undefined,
      category: category || undefined,
      limit: 12,
    });

    const makeLower = (result.decoded.make || '').toLowerCase();
    const modelLower = (result.decoded.model || '').toLowerCase();

    const parts = searched.products.map((product) => {
      const modelField = (product.model || '').toLowerCase();
      const descField = `${product.title} ${product.description}`.toLowerCase();
      const exactModelHit = Boolean(modelLower && (modelField.includes(modelLower) || descField.includes(modelLower)));
      const makeHit = Boolean(makeLower && (modelField.includes(makeLower) || descField.includes(makeLower)));
      return {
        ...product,
        fitment_status: exactModelHit
          ? ('model_match' as const)
          : makeHit
            ? ('make_match' as const)
            : ('verify_oem' as const),
      };
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...result,
      parts,
      parts_count: searched.count,
      part_query,
      category,
    });
  } catch (error) {
    res.status(400).json({ message: (error as Error).message });
  }
}
