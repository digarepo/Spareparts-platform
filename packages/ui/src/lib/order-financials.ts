/**
 * Honest decomposition of recorded order financials for display.
 *
 * Recorded orders are immutable snapshots: amounts are never recomputed,
 * overwritten or re-derived for presentation. This helper only re-arranges
 * the recorded components into rows whose visible arithmetic is truthful:
 *
 * - Under inclusive treatment the recorded merchandise subtotal contains
 *   the VAT, so the "Subtotal before VAT" row is subtotal minus recorded
 *   tax and the rows sum exactly to the recorded total.
 * - Under exclusive treatment the recorded subtotal is already before tax.
 * - When the rows cannot sum to the recorded total, the record is
 *   inconsistent (legacy double taxation is the known cause) and the
 *   caller must flag it rather than present misleading arithmetic.
 * - Treatment is never inferred from totals: unknown treatment with a
 *   non-zero tax amount is ambiguous and must be flagged for review.
 */

export type OrderFinancialTreatment = 'inclusive' | 'exclusive' | 'unknown';

export interface OrderFinancialsInput {
  subtotalAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
  treatment: OrderFinancialTreatment;
}

export interface RecordedFinancials {
  subtotalAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
}

export type OrderFinancialDecomposition =
  | {
      kind: 'consistent';
      /** Merchandise subtotal before VAT, derived only by rearranging recorded values. */
      subtotalBeforeVat: string;
      vatAmount: string;
      deliveryAmount: string;
      totalAmount: string;
    }
  | {
      kind: 'inconsistent';
      recorded: RecordedFinancials;
      /** What the total would be if the recorded components were consistent. */
      expectedTotalAmount: string;
    }
  | {
      kind: 'ambiguous';
      recorded: RecordedFinancials;
    };

/** Parses a two-decimal-place decimal string into integer minor units, or null when malformed. */
function toMinorUnits(amount: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const minor = major * 100 + Number(fraction);
  if (!Number.isSafeInteger(minor)) return null;
  return minor;
}

function fromMinorUnits(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const absolute = Math.abs(minor);
  const major = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}${major}.${fraction}`;
}

export function decomposeOrderFinancials(
  input: OrderFinancialsInput,
): OrderFinancialDecomposition {
  const recorded: RecordedFinancials = {
    subtotalAmount: input.subtotalAmount,
    taxAmount: input.taxAmount,
    shippingAmount: input.shippingAmount,
    totalAmount: input.totalAmount,
  };
  const subtotal = toMinorUnits(input.subtotalAmount);
  const tax = toMinorUnits(input.taxAmount);
  const shipping = toMinorUnits(input.shippingAmount);
  const total = toMinorUnits(input.totalAmount);
  if (subtotal === null || tax === null || shipping === null || total === null) {
    return { kind: 'ambiguous', recorded };
  }

  // Zero tax makes the treatment arithmetically irrelevant: the rows sum
  // the same way under either reading, so the decomposition is honest
  // even when the recorded treatment is unknown.
  if (tax === 0) {
    const consistent = subtotal + shipping === total;
    if (consistent) {
      return {
        kind: 'consistent',
        subtotalBeforeVat: fromMinorUnits(subtotal),
        vatAmount: fromMinorUnits(0),
        deliveryAmount: fromMinorUnits(shipping),
        totalAmount: fromMinorUnits(total),
      };
    }
    return {
      kind: 'inconsistent',
      recorded,
      expectedTotalAmount: fromMinorUnits(subtotal + shipping),
    };
  }

  if (input.treatment === 'unknown') {
    return { kind: 'ambiguous', recorded };
  }

  const beforeVat = input.treatment === 'inclusive' ? subtotal - tax : subtotal;
  const expectedTotal = beforeVat + tax + shipping;
  if (beforeVat < 0 || expectedTotal !== total) {
    return {
      kind: 'inconsistent',
      recorded,
      expectedTotalAmount: fromMinorUnits(expectedTotal),
    };
  }
  return {
    kind: 'consistent',
    subtotalBeforeVat: fromMinorUnits(beforeVat),
    vatAmount: fromMinorUnits(tax),
    deliveryAmount: fromMinorUnits(shipping),
    totalAmount: fromMinorUnits(total),
  };
}
