// Read or update the signed-in customer's own profile. The subject comes only from the trusted gateway header.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { ProfileUpdateInput, publicAccountView, readSubjectHeader } from '../../../lib/account-policy';
import { updateCustomerProfile } from '../../../lib/keycloak-admin';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Resolve the account by subject hash; an unknown subject is indistinguishable from a missing account. */
async function resolveAccount(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return null; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [account] = await service.listCustomerAccounts({ subject_hash: subject });
  if (!account) { res.status(404).json({ message: 'ACCOUNT_NOT_FOUND' }); return null; }
  return { service, account };
}

/** Return only the owner projection: no Keycloak ids, no raw subject hash. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const resolved = await resolveAccount(req, res);
  if (!resolved) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ account: publicAccountView(resolved.account) });
}

/** Update display fields only. Email, discount, status and version are never accepted from the customer. */
export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const resolved = await resolveAccount(req, res);
  if (!resolved) return;
  const { service, account } = resolved;
  if (account.status === 'blocked') { res.status(403).json({ message: 'ACCOUNT_BLOCKED' }); return; }
  const parsed = ProfileUpdateInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_PROFILE', errors: parsed.error.flatten() }); return; }

  try {
    await updateCustomerProfile(account.keycloak_user_id, parsed.data);
  } catch {
    // Keep local and remote state consistent: do not record a change the identity provider rejected.
    res.status(503).json({ message: 'PROFILE_UPDATE_UNAVAILABLE' });
    return;
  }

  const history = [...(Array.isArray(account.history) ? account.history : []), { at: new Date().toISOString(), actor: 'customer', action: 'profile_updated' }].slice(-50);
  const updated = await service.updateCustomerAccounts({ id: account.id, ...parsed.data, history });
  res.json({ account: publicAccountView(updated) });
}
