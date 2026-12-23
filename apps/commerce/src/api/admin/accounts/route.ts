// Manager queue for customer accounts and their server-owned discount.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { adminAccountView } from '../../../lib/account-policy';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Escape LIKE wildcards so a search for "50%" matches literally. */
function likeTerm(value: string) {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** List a bounded page; optional status and text filters keep the queue usable as accounts grow. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const requested = typeof req.query.status === 'string' ? req.query.status : '';
  const allowed = ['pending', 'active', 'blocked'];
  if (requested && !allowed.includes(requested)) { res.status(400).json({ message: 'INVALID_STATUS' }); return; }
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';

  const filters: Record<string, unknown> = requested ? { status: requested } : {};
  if (search.length >= 2) {
    const term = likeTerm(search);
    filters.$or = ['email', 'name', 'company', 'phone', 'whatsapp'].map((field) => ({ [field]: { $ilike: term } }));
  }
  const [accounts, count] = await service.listAndCountCustomerAccounts(filters, { take: 50, skip: offset, order: { created_at: 'DESC' } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ accounts: accounts.map(adminAccountView), count, offset, limit: 50 });
}
