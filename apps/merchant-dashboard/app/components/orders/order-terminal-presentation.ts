/**
 * Reconciled terminal-order presentation: one honest banner combining
 * order, fulfillment and payment evidence.
 *
 * @remarks
 * - **Scope:** merchant-dashboard order detail surfaces (mobile and desktop).
 * - **Authority:** physical delivery claims come only from fulfillment
 *   evidence; payment is always shown in its own section and never asserted
 *   by the terminal banner. The order lifecycle is deliberately independent
 *   of fulfillment transitions, so contradictory states exist and must be
 *   presented honestly rather than silently trusted.
 * - **Invariants:** exactly one banner renders; a missing fulfillment record
 *   is distinguished from evidence that exists; recorded terminal states are
 *   never rewritten or hidden.
 */

import type { TenantOrderDetailResponse } from '@spareparts/contracts/checkout';

export interface TerminalPresentation {
  headline: string;
  body: string;
  tone: 'neutral' | 'warning';
}

/**
 * Computes the single reconciled terminal banner for an order, or null when
 * the order is not terminal or its evidence agrees without explanation.
 *
 * @param order - The validated order detail.
 * @returns The banner content, or null when no banner should render.
 */
export function terminalPresentation(
  order: TenantOrderDetailResponse,
): TerminalPresentation | null {
  const live = order.fulfillments.filter((f) => f.status !== 'cancelled');

  if (order.status === 'cancelled') {
    return {
      headline: 'This order was cancelled.',
      body: 'Active inventory reservations were released. No further status changes are possible.',
      tone: 'neutral',
    };
  }

  if (order.status === 'completed') {
    if (live.length === 0) {
      return {
        headline: 'Order marked complete. Delivery record unavailable.',
        body: 'The recorded status stands; whether stock was allocated and handed over cannot be verified, because no fulfillment evidence exists for this order.',
        tone: 'warning',
      };
    }
    if (!live.some((f) => f.status === 'completed')) {
      return {
        headline: 'Order marked complete. Handover cannot be verified.',
        body: 'The recorded status stands; fulfillment evidence exists but none records a completed handover.',
        tone: 'warning',
      };
    }
    return {
      headline: 'This order is complete.',
      body: 'Delivery is recorded as finished in fulfillment evidence. Payment is shown separately. No further status changes are possible.',
      tone: 'neutral',
    };
  }

  if (order.status === 'shipped') {
    if (live.length === 0) {
      return {
        headline: 'Order marked shipped. Delivery record unavailable.',
        body: 'The recorded status stands; the shipment cannot be verified, because no fulfillment evidence exists for this order.',
        tone: 'warning',
      };
    }
    if (!live.some((f) => f.status === 'dispatched' || f.status === 'completed')) {
      return {
        headline: 'Order marked shipped. Dispatch cannot be verified.',
        body: 'The recorded status stands; fulfillment evidence exists but none records a dispatch.',
        tone: 'warning',
      };
    }
    // Shipped with supporting evidence: the operational state speaks for
    // itself through the fulfillment records; no banner is needed.
    return null;
  }

  return null;
}
