import { api } from '../api';
import { peekCartSessionToken } from '../cart/server-cart';
import {
  ConfirmOrderReceiptResponseViewSchema,
  OrderTrackingViewSchema,
  type ConfirmOrderReceiptResponseView,
  type OrderTrackingView,
} from '../contracts/tracking.views';

/**
 * Customer/guest order-access client boundary.
 *
 * @remarks
 * - **Authority:** signed-in customers authenticate through HttpOnly session
 *   cookies; guests authenticate through the cart-session possession token
 *   that already proves ownership of the checkout that produced the order.
 * - **Invariants:** this boundary never mints a fresh guest session for
 *   order reads — a newly minted token owns no orders, so minting one here
 *   would only fabricate an empty order history. When no credential exists
 *   the caller renders a sign-in/post-checkout recovery state instead.
 * - **Possession scope:** the guest token only ever reaches the orders
 *   placed under its own synthetic customer context; the API enforces
 *   ownership per-query and again at RLS.
 */

/** Returns possession headers for order access when the visitor is a guest. */
export function orderAccessHeaders(isAuthenticated: boolean): Record<string, string> {
  if (isAuthenticated) return {};
  const token = peekCartSessionToken();
  return token ? { 'x-cart-session': token } : {};
}

/** True when any credential exists that could own orders for this browser. */
export function hasOrderAccess(isAuthenticated: boolean): boolean {
  return isAuthenticated || Boolean(peekCartSessionToken());
}

/** Reads customer-safe order-level logistics tracking evidence. */
export async function fetchOrderTracking(
  orderId: string,
  isAuthenticated: boolean,
): Promise<OrderTrackingView> {
  return api.get(
    `/orders/${encodeURIComponent(orderId)}/tracking`,
    { headers: orderAccessHeaders(isAuthenticated) },
    OrderTrackingViewSchema,
  );
}

/**
 * Confirms buyer receipt of a fully delivered order.
 *
 * @remarks This is the explicit escrow-release signal: once recorded it is
 * immutable and payment is released to the seller under platform policy.
 * The server re-validates complete fulfillment and delivery evidence; a
 * 409 means the seller handover is not complete yet and nothing was recorded.
 */
export async function confirmOrderReceipt(input: {
  orderId: string;
  isAuthenticated: boolean;
  note?: string;
}): Promise<ConfirmOrderReceiptResponseView> {
  return api.post(
    `/orders/${encodeURIComponent(input.orderId)}/receipt-confirmation`,
    input.note ? { note: input.note } : {},
    { headers: orderAccessHeaders(input.isAuthenticated) },
    ConfirmOrderReceiptResponseViewSchema,
  );
}
