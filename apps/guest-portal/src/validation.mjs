// Pure validation/normalization shared by the HTTP handler and unit tests.
// No dependencies: the portal must also work on a LAN without internet access.

export const FIELD_LIMITS = Object.freeze({
  email: 254,
  company: 120,
  position: 100,
  phone: 24,
});

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;
const PHONE_CHARS_RE = /^\+?[\d\s().-]+$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Collapse repeated whitespace and trim. Reject non-string values rather than coercing them. */
export function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim();
}

/** Store phone numbers in a compact, comparable form: optional leading + followed by digits. */
export function normalizePhone(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!PHONE_CHARS_RE.test(trimmed)) return '';
  const plus = trimmed.startsWith('+') ? '+' : '';
  return plus + trimmed.replace(/\D/gu, '');
}

/**
 * Validate an untrusted request body.
 * Returns { ok: true, value } or { ok: false, errors: { field: message } }.
 * The honeypot is handled separately by the HTTP layer.
 */
export function validateLead(input) {
  const errors = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { form: 'Некорректные данные формы.' } };
  }

  const emailSource = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const company = cleanText(input.company);
  const position = cleanText(input.position);
  const phone = normalizePhone(input.phone);
  const consent = input.consent === true;

  if (!emailSource) {
    errors.email = 'Укажите email.';
  } else if (emailSource.length > FIELD_LIMITS.email || !EMAIL_RE.test(emailSource)) {
    // The regular expression requires a dot in the domain, which also rejects
    // common typos such as name@company.
    errors.email = 'Проверьте email — например, name@company.kz.';
  }

  if (!company) {
    errors.company = 'Укажите название компании.';
  } else if (company.length > FIELD_LIMITS.company) {
    errors.company = `Не более ${FIELD_LIMITS.company} символов.`;
  }

  if (!position) {
    errors.position = 'Укажите должность.';
  } else if (position.length > FIELD_LIMITS.position) {
    errors.position = `Не более ${FIELD_LIMITS.position} символов.`;
  }

  if (!phone) {
    errors.phone = 'Укажите номер телефона.';
  } else {
    const digits = phone.replace(/\D/gu, '');
    if (digits.length < 10 || digits.length > 15) {
      errors.phone = 'Проверьте номер: нужно от 10 до 15 цифр.';
    }
  }

  if (!consent) {
    errors.consent = 'Нужно согласие на обработку персональных данных.';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: { email: emailSource, company, position, phone, consent: true },
  };
}

/** Return a client-safe identifier only when it is a generated UUID (never trust user input). */
export function isGeneratedId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}
