import { describe, expect, it } from 'vitest';

import {
  convertPriceEntryMode,
  decomposeEntryPrice,
  decomposeStoredPrice,
  resolveStoredPrice,
} from './vat-price';

// Directive test vectors under the 15% inclusive sample policy with a
// separate ETB 50 delivery fee: 200 inclusive gives 173.91 + 26.09;
// 150 inclusive gives 130.43 + 19.57; 200 before VAT gives 200 + 30;
// 1250 inclusive gives 1086.96 + 163.04.
describe('decomposeStoredPrice directive vectors', () => {
  it('decomposes ETB 200 inclusive into 173.91 + 26.09', () => {
    expect(decomposeStoredPrice('200.00', 'inclusive', '0.15')).toEqual({
      beforeVatAmount: '173.91',
      vatAmount: '26.09',
      customerPrice: '200.00',
    });
  });

  it('decomposes ETB 150 inclusive into 130.43 + 19.57', () => {
    expect(decomposeStoredPrice('150.00', 'inclusive', '0.15')).toEqual({
      beforeVatAmount: '130.43',
      vatAmount: '19.57',
      customerPrice: '150.00',
    });
  });

  it('decomposes ETB 1,250 inclusive into 1086.96 + 163.04', () => {
    expect(decomposeStoredPrice('1250.00', 'inclusive', '0.15')).toEqual({
      beforeVatAmount: '1086.96',
      vatAmount: '163.04',
      customerPrice: '1250.00',
    });
  });

  it('decomposes ETB 200 exclusive into 200 + 30 customer 230', () => {
    expect(decomposeStoredPrice('200.00', 'exclusive', '0.15')).toEqual({
      beforeVatAmount: '200.00',
      vatAmount: '30.00',
      customerPrice: '230.00',
    });
  });
});

describe('resolveStoredPrice', () => {
  it('stores inclusive entries unchanged under inclusive treatment', () => {
    expect(resolveStoredPrice('200.00', 'includes-vat', 'inclusive', '0.15')).toBe('200.00');
  });

  it('converts before-VAT entries into the inclusive representation for storage', () => {
    // Merchant thinks in net terms: 173.91 before VAT means the customer
    // price stored inclusively is 200.00.
    expect(resolveStoredPrice('173.91', 'before-vat', 'inclusive', '0.15')).toBe('200.00');
  });

  it('stores before-VAT entries unchanged under exclusive treatment', () => {
    expect(resolveStoredPrice('200.00', 'before-vat', 'exclusive', '0.15')).toBe('200.00');
  });

  it('converts inclusive entries into the exclusive representation for storage', () => {
    expect(resolveStoredPrice('230.00', 'includes-vat', 'exclusive', '0.15')).toBe('200.00');
  });

  it('never applies tax twice when entry mode matches treatment', () => {
    expect(resolveStoredPrice('1250.00', 'includes-vat', 'inclusive', '0.15')).toBe('1250.00');
    expect(resolveStoredPrice('1086.96', 'before-vat', 'exclusive', '0.15')).toBe('1086.96');
  });

  it('rejects malformed input instead of coercing it', () => {
    expect(resolveStoredPrice('abc', 'includes-vat', 'inclusive', '0.15')).toBeNull();
    expect(resolveStoredPrice('12.345', 'includes-vat', 'inclusive', '0.15')).toBeNull();
    expect(resolveStoredPrice('-5', 'includes-vat', 'inclusive', '0.15')).toBeNull();
  });
});

describe('convertPriceEntryMode drift prevention', () => {
  it('survives repeated mode switches without drift', () => {
    // Full-precision chaining: after many switches the value must return
    // to exactly the original amount.
    let value = '200.00';
    let mode: 'includes-vat' | 'before-vat' = 'includes-vat';
    for (let i = 0; i < 20; i += 1) {
      const next = mode === 'includes-vat' ? 'before-vat' : 'includes-vat';
      const converted = convertPriceEntryMode(value, mode, next, '0.15');
      expect(converted).not.toBeNull();
      value = converted as string;
      mode = next;
    }
    expect(Number(value)).toBeCloseTo(200, 8);
  });

  it('converts the displayed input preserving the intended selling price', () => {
    const beforeVat = convertPriceEntryMode('200.00', 'includes-vat', 'before-vat', '0.15');
    expect(Number(beforeVat)).toBeCloseTo(173.913043, 4);
    const back = convertPriceEntryMode(beforeVat as string, 'before-vat', 'includes-vat', '0.15');
    expect(Number(back)).toBeCloseTo(200, 8);
  });
});

describe('decomposeEntryPrice', () => {
  it('shows entry consequences immediately in includes-vat mode', () => {
    expect(decomposeEntryPrice('200.00', 'includes-vat', '0.15')).toEqual({
      beforeVatAmount: '173.91',
      vatAmount: '26.09',
      customerPrice: '200.00',
    });
  });

  it('shows entry consequences immediately in before-vat mode', () => {
    expect(decomposeEntryPrice('200.00', 'before-vat', '0.15')).toEqual({
      beforeVatAmount: '200.00',
      vatAmount: '30.00',
      customerPrice: '230.00',
    });
  });
});
