// Provision one customer identity from the storefront registration form.
// The client sends business intent only: no discount, no status, no subject.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { RegistrationInput, hashSubject, publicAccountView } from '../../../lib/account-policy';
import { createCustomer, keycloakConfigured } from '../../../lib/keycloak-admin';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Create the Keycloak identity first, then the local mirror; a local failure deletes nothing but stays retryable. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = RegistrationInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_REGISTRATION', errors: parsed.error.flatten() }); return; }
  if (!keycloakConfigured()) { res.status(503).json({ message: 'REGISTRATION_UNAVAILABLE' }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const input = parsed.data;
  const existing = await service.listCustomerAccounts({ email: input.email });
  if (existing.length) { res.status(409).json({ message: 'EMAIL_TAKEN' }); return; }

  let keycloakUserId: string;
  try {
    keycloakUserId = await createCustomer(input);
  } catch (error) {
    const status = (error as { status?: number }).status === 409 ? 409 : 503;
    res.status(status).json({ message: status === 409 ? 'EMAIL_TAKEN' : 'REGISTRATION_UNAVAILABLE' });
    return;
  }

  try {
    const account = await service.createCustomerAccounts({
      keycloak_user_id: keycloakUserId,
      subject_hash: hashSubject(keycloakUserId),
      email: input.email,
      name: input.name,
      company: input.company,
      phone: input.phone,
      whatsapp: input.whatsapp,
      discount_percent: 0,
      status: 'pending',
      history: [{ at: new Date().toISOString(), actor: 'customer', action: 'registered' }],
    });
    res.status(201).json({ account: publicAccountView(account) });
  } catch {
    // The identity exists in Keycloak but not locally; report a retryable failure without leaking internals.
    res.status(503).json({ message: 'REGISTRATION_UNAVAILABLE' });
  }
}
