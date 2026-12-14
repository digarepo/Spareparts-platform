import { describe, expect, it } from 'vitest';
import { formatDate, formatMoney, formatPhone, EthiopianPhoneSchema } from './format';

describe('shared storefront display conventions', () => {
  it('uses the platform ISO-code money display without accepting malformed decimals', () => {
    expect(formatMoney('1234567.5')).toBe('ETB 1,234,567.50');
    expect(formatMoney('9999999999999999.99')).toBe('ETB 9,999,999,999,999,999.99');
    expect(formatMoney('12garbage')).toBe('Not available');
    expect(formatMoney(null)).toBe('Not available');
  });
  it('formats calendar dates without adding a timezone or inventing missing values', () => {
    expect(formatDate('2026-11-30')).toBe('30 Nov 2026');
    expect(formatDate('2026-02-30')).toBe('Not available');
    expect(formatDate(undefined)).toBe('Not available');
  });
  it.each(['911223344', '0911223344', '+251911223344'])(
    'accepts local phone %s with canonical wire and display forms',
    (input) => {
      expect(EthiopianPhoneSchema.parse(input)).toBe('+251911223344');
      expect(formatPhone(input)).toBe('+251 91 122 3344');
    },
  );
});
