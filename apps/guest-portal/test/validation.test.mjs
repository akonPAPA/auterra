import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, normalizePhone, validateLead } from '../src/validation.mjs';

const valid = {
  email: '  Ivan.Petrov@Example.KZ ',
  company: '  ТОО   «Ромашка» ',
  position: '  Коммерческий   директор ',
  phone: '+7 (701) 123-45-67',
  consent: true,
};

test('valid lead is normalized', () => {
  const result = validateLead(valid);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    email: 'ivan.petrov@example.kz',
    company: 'ТОО «Ромашка»',
    position: 'Коммерческий директор',
    phone: '+77011234567',
    consent: true,
  });
});

test('all requested fields are required', () => {
  const result = validateLead({ consent: true });
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['company', 'email', 'phone', 'position']);
});

test('email typos and oversized values are rejected', () => {
  for (const email of ['name@company', 'not-an-email', 'a b@example.kz', 'a@@example.kz']) {
    const result = validateLead({ ...valid, email });
    assert.equal(result.ok, false, email);
    assert.ok(result.errors.email, email);
  }
  assert.ok(validateLead({ ...valid, email: 'a'.repeat(250) + '@b.kz' }).errors.email);
  assert.ok(validateLead({ ...valid, company: 'a'.repeat(121) }).errors.company);
  assert.ok(validateLead({ ...valid, position: 'a'.repeat(101) }).errors.position);
});

test('phone accepts common formatting and rejects wrong digit counts', () => {
  assert.equal(validateLead({ ...valid, phone: '8 701 000 00 00' }).ok, true);
  assert.equal(validateLead({ ...valid, phone: '+7-701-000-00-00' }).ok, true);
  assert.equal(validateLead({ ...valid, phone: '+7 701 000 00 00 доб. 5' }).errors.phone !== undefined, true);
  assert.equal(validateLead({ ...valid, phone: '+7 701 000' }).errors.phone !== undefined, true);
  assert.equal(validateLead({ ...valid, phone: '1234567890123456' }).errors.phone !== undefined, true);
  assert.equal(normalizePhone('  +7 (777) 111-22-33 '), '+77771112233');
});

test('consent must be an explicit boolean true', () => {
  for (const consent of [false, 'true', 1, undefined, null]) {
    assert.ok(validateLead({ ...valid, consent }).errors.consent);
  }
});

test('non-object input and non-string fields do not throw', () => {
  assert.equal(validateLead(null).ok, false);
  assert.equal(validateLead([]).ok, false);
  assert.equal(cleanText({}), '');
  assert.equal(normalizePhone(123), '');
  assert.equal(validateLead({ ...valid, company: ['x'] }).ok, false);
  assert.equal(validateLead({ ...valid, email: { toString: () => 'x@y.kz' } }).ok, false);
});
