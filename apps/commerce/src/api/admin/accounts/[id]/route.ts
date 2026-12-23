// Manager-only discount and status change with optimistic concurrency and an audit trail.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { DiscountUpdateInput, adminAccountView } from '../../../../lib/account-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Apply one versioned change; a stale version is a conflict, never a silent overwrite. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const parsed = DiscountUpdateInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_UPDATE', errors: parsed.error.flatten() }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const account = await service.retrieveCustomerAccount(req.params.id).catch(() => null);
  if (!account) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  if (account.version !== parsed.data.version) { res.status(409).json({ message: 'VERSION_CONFLICT' }); return; }

  const changes: string[] = [];
  if (account.discount_percent !== parsed.data.discount_percent) changes.push(`discount ${account.discount_percent}% → ${parsed.data.discount_percent}%`);
  if (parsed.data.status && account.status !== parsed.data.status) changes.push(`status ${account.status} → ${parsed.data.status}`);
  if (!changes.length) { res.json({ account: adminAccountView(account) }); return; }

  const history = [
    ...(Array.isArray(account.history) ? account.history : []),
    { at: new Date().toISOString(), actor: 'manager', action: 'updated', detail: changes.join('; '), actor_id: req.auth_context.actor_id },
  ].slice(-50);

  const updated = await service.updateCustomerAccounts({
    id: account.id,
    discount_percent: parsed.data.discount_percent,
    ...(parsed.data.status ? { status: parsed.data.status } : {}),
    version: account.version + 1,
    history,
  });
  res.json({ account: adminAccountView(updated) });
}
