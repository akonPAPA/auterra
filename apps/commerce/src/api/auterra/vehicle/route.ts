// Provide an offline structure check without sending a customer's VIN to third-party services or query-string logs.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { VehicleInput, inspectVehicle } from '../../../lib/vehicle';
/** Return only locally derived fields and explicitly leave manufacturer decoding/fitment unverified. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = VehicleInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'Проверьте данные автомобиля' }); return; }
  try { res.setHeader('Cache-Control', 'no-store'); res.json({ vehicle: inspectVehicle(parsed.data), source: 'local_structure_check', manufacturer_decoded: false }); }
  catch (error) { res.status(400).json({ message: (error as Error).message }); }
}
