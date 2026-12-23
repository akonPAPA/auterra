// Business rules for customer accounts and their discount, shared by HTTP routes and tests.
import { createHash } from 'node:crypto';
import { z } from 'zod';

/** Maximum discount a manager may grant; a higher value is a policy violation, not a rounding case. */
export const MAX_DISCOUNT_PERCENT = 50;

/** Public registration input. Email, name and password are the only required values. */
export const RegistrationInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(160).default(''),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/, 'Укажите корректный телефон').default(''),
  whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/, 'Укажите корректный WhatsApp').default(''),
  password: z.string().min(10).max(128),
  consent: z.literal(true),
}).strict();

/** Fields a customer may change about themselves. Email and discount are deliberately absent. */
export const ProfileUpdateInput = z.object({
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(160).default(''),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/, 'Укажите корректный телефон').default(''),
  whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/, 'Укажите корректный WhatsApp').default(''),
}).strict();

/** Manager-only discount change; the version guards against a lost update between two managers. */
export const DiscountUpdateInput = z.object({
  discount_percent: z.number().int().min(0).max(MAX_DISCOUNT_PERCENT),
  version: z.number().int().min(1),
  status: z.enum(['pending', 'active', 'blocked']).optional(),
}).strict();

/** Clamp any stored value into the legal range so a corrupt row cannot produce an absurd price. */
export function clampDiscount(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(MAX_DISCOUNT_PERCENT, Math.max(0, Math.trunc(numeric)));
}

/** Apply a percent discount to a base price, rounding to whole tenge and never inventing a price for "on request". */
export function effectivePrice(base: number | null, percent: number) {
  if (base === null || !Number.isFinite(base) || base <= 0) return null;
  const clamped = clampDiscount(percent);
  if (!clamped) return Math.round(base);
  return Math.round((base * (100 - clamped)) / 100);
}

/** Hash a verified subject so business rows never store the raw Keycloak identifier. */
export function hashSubject(subject: string) {
  return createHash('sha256').update(`auterra-subject:${subject}`).digest('hex');
}

/** Only the subject hash is accepted from the trusted gateway header; a malformed value is treated as a guest. */
export function readSubjectHeader(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

/** Project an account for its owner: no Keycloak identifiers, no audit actor ids. */
export function publicAccountView(account: Record<string, any> | null | undefined) {
  if (!account) return null;
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  return {
    email: text(account.email, 200),
    name: text(account.name, 120),
    company: text(account.company, 160),
    phone: text(account.phone, 40),
    whatsapp: text(account.whatsapp, 40),
    discount_percent: clampDiscount(account.discount_percent),
    status: ['pending', 'active', 'blocked'].includes(account.status) ? account.status : 'pending',
    version: Number.isInteger(account.version) ? account.version : 1,
    created_at: account.created_at ?? null,
  };
}

/** Project an account for the manager queue, which needs contact details but not identity internals. */
export function adminAccountView(account: Record<string, any>) {
  return {
    id: account.id,
    ...publicAccountView(account),
    history: Array.isArray(account.history) ? account.history.slice(-20) : [],
  };
}
