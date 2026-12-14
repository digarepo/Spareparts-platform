import { describe, expect, it } from 'vitest';
import { EthiopianPhoneSchema, normalizeEthiopianPhone } from './value-objects';

describe('Ethiopian mobile phone contract', () => {
  it.each(['911223344', '0911223344', '+251911223344', '+251 91 122 3344', '091-122-3344'])(
    'normalizes %s into E.164',
    (input) => {
      expect(EthiopianPhoneSchema.parse(input)).toBe('+251911223344');
    },
  );
  it('supports Safaricom mobile numbers', () => {
    expect(EthiopianPhoneSchema.parse('0711223344')).toBe('+251711223344');
  });
  it.each([
    '',
    '91122334',
    '09112233445',
    '+2510911223344',
    '+254911223344',
    '123456789',
    'call 0911223344',
    '9e11223344',
    '++251911223344',
  ])('rejects malformed or unsupported phone %s', (input) => {
    expect(normalizeEthiopianPhone(input)).toBeUndefined();
    expect(EthiopianPhoneSchema.safeParse(input).success).toBe(false);
  });
});
