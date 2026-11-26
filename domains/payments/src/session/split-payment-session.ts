import {
  decimalStringToMinorUnits,
  type MoneyMinor,
  type PaymentOrderIdSchema,
  type PaymentTenantIdSchema,
} from '@spareparts/contracts/payments';
import type { z } from 'zod';

/** Order obligation input used for deterministic payment-session splitting. */
export interface PaymentSessionOrderObligation {
  orderId: z.infer<typeof PaymentOrderIdSchema>;
  tenantId: z.infer<typeof PaymentTenantIdSchema>;
  totalAmount: string;
  currency: string;
}

/** Deterministic per-tenant split before persistence identifiers are assigned. */
export interface ComputedPaymentSessionSplit {
  orderId: string;
  tenantId: string;
  amount: MoneyMinor;
}

/**
 * Computes deterministic per-tenant payment-session splits.
 *
 * @remarks The current order persistence model creates one order per seller
 * tenant. Therefore each input order is already one tenant obligation. This
 * function intentionally rejects duplicate tenants because collapsing them
 * would make obligation attribution ambiguous in the current schema.
 *
 * @throws {Error} When currencies differ, a tenant appears twice, an amount is
 * invalid, or the obligation set is empty.
 */
export function computePaymentSessionSplits(
  obligations: readonly PaymentSessionOrderObligation[],
): ComputedPaymentSessionSplit[] {
  if (obligations.length === 0) {
    throw new Error('Payment session requires at least one order obligation');
  }

  const currencies = new Set(obligations.map((obligation) => obligation.currency));
  if (currencies.size !== 1) {
    throw new Error('Payment session obligations must use one currency');
  }

  const tenants = new Set<string>();
  const splits = obligations.map((obligation) => {
    if (tenants.has(obligation.tenantId)) {
      throw new Error(`Duplicate tenant obligation in payment session: ${obligation.tenantId}`);
    }
    tenants.add(obligation.tenantId);
    return {
      orderId: obligation.orderId,
      tenantId: obligation.tenantId,
      amount: {
        amountMinor: decimalStringToMinorUnits(obligation.totalAmount, obligation.currency),
        currency: obligation.currency,
      },
    };
  });

  return splits.sort((left, right) =>
    left.tenantId === right.tenantId
      ? left.orderId.localeCompare(right.orderId)
      : left.tenantId.localeCompare(right.tenantId),
  );
}

/** Returns the exact minor-unit sum of deterministic session splits. */
export function sumPaymentSessionSplits(splits: readonly ComputedPaymentSessionSplit[]): number {
  return splits.reduce((total, split) => total + split.amount.amountMinor, 0);
}
