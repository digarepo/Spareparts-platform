import { describe, expect, it } from 'vitest';

import { decomposeOrderFinancials } from './order-financials';

describe('decomposeOrderFinancials', () => {
  it('decomposes the directive ETB 200 inclusive vector into summing rows', () => {
    // 200 inclusive at 15%: 173.91 + 26.09 + 50 delivery = 250 total.
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '26.09',
      shippingAmount: '50.00',
      totalAmount: '250.00',
      treatment: 'inclusive',
    });
    expect(result).toEqual({
      kind: 'consistent',
      subtotalBeforeVat: '173.91',
      vatAmount: '26.09',
      deliveryAmount: '50.00',
      totalAmount: '250.00',
    });
  });

  it('decomposes the directive ETB 150 inclusive vector', () => {
    // 150 inclusive at 15%: 130.43 + 19.57 + 50 = 200.
    const result = decomposeOrderFinancials({
      subtotalAmount: '150.00',
      taxAmount: '19.57',
      shippingAmount: '50.00',
      totalAmount: '200.00',
      treatment: 'inclusive',
    });
    expect(result).toMatchObject({
      kind: 'consistent',
      subtotalBeforeVat: '130.43',
      totalAmount: '200.00',
    });
  });

  it('decomposes the directive ETB 200 before-VAT vector', () => {
    // 200 exclusive at 15%: 200 + 30 + 50 = 280.
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '30.00',
      shippingAmount: '50.00',
      totalAmount: '280.00',
      treatment: 'exclusive',
    });
    expect(result).toEqual({
      kind: 'consistent',
      subtotalBeforeVat: '200.00',
      vatAmount: '30.00',
      deliveryAmount: '50.00',
      totalAmount: '280.00',
    });
  });

  it('decomposes the directive ETB 1,250 inclusive vector', () => {
    // 1250 inclusive at 15%: 1086.96 + 163.04 + 50 = 1300.
    const result = decomposeOrderFinancials({
      subtotalAmount: '1250.00',
      taxAmount: '163.04',
      shippingAmount: '50.00',
      totalAmount: '1300.00',
      treatment: 'inclusive',
    });
    expect(result).toMatchObject({
      kind: 'consistent',
      subtotalBeforeVat: '1086.96',
      totalAmount: '1300.00',
    });
  });

  it('flags legacy double-taxed records instead of presenting misleading arithmetic', () => {
    // M7E8BM shape: inclusive treatment but total carries the VAT twice.
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '26.09',
      shippingAmount: '50.00',
      totalAmount: '276.09',
      treatment: 'inclusive',
    });
    expect(result).toEqual({
      kind: 'inconsistent',
      recorded: {
        subtotalAmount: '200.00',
        taxAmount: '26.09',
        shippingAmount: '50.00',
        totalAmount: '276.09',
      },
      expectedTotalAmount: '250.00',
    });
  });

  it('never infers treatment from totals: unknown treatment with tax is ambiguous', () => {
    // A record whose rows would sum under one treatment still must not be
    // relabeled; the treatment is a fact about how the price was quoted.
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '26.09',
      shippingAmount: '50.00',
      totalAmount: '250.00',
      treatment: 'unknown',
    });
    expect(result.kind).toBe('ambiguous');
  });

  it('treats zero-tax records as consistent regardless of treatment knowledge', () => {
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '0.00',
      shippingAmount: '50.00',
      totalAmount: '250.00',
      treatment: 'unknown',
    });
    expect(result).toMatchObject({ kind: 'consistent', subtotalBeforeVat: '200.00' });
  });

  it('flags zero-tax records whose rows do not sum', () => {
    const result = decomposeOrderFinancials({
      subtotalAmount: '200.00',
      taxAmount: '0.00',
      shippingAmount: '50.00',
      totalAmount: '255.00',
      treatment: 'unknown',
    });
    expect(result).toMatchObject({ kind: 'inconsistent', expectedTotalAmount: '250.00' });
  });

  it('treats malformed amounts as ambiguous rather than throwing', () => {
    const result = decomposeOrderFinancials({
      subtotalAmount: 'abc',
      taxAmount: '26.09',
      shippingAmount: '50.00',
      totalAmount: '250.00',
      treatment: 'inclusive',
    });
    expect(result.kind).toBe('ambiguous');
  });

  it('flags inclusive records whose tax exceeds the subtotal', () => {
    const result = decomposeOrderFinancials({
      subtotalAmount: '20.00',
      taxAmount: '26.09',
      shippingAmount: '50.00',
      totalAmount: '96.09',
      treatment: 'inclusive',
    });
    expect(result.kind).toBe('inconsistent');
  });
});
