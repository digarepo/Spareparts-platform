import { api } from '../api';
import {
  CreatePaymentIntentResponseViewSchema,
  PaymentListViewSchema,
  type CreatePaymentIntentResponseView,
  type PaymentListView,
  type PaymentMethodView,
} from '../contracts/payment.views';
import { ensureCartSession } from '../cart/server-cart';

/**
 * Customer payment client.
 *
 * @remarks Payment initiation is always attached to one server-created order
 * obligation. Amounts are never sent by the browser; the API derives them
 * from the order snapshot. Guest possession uses the same cart-session token
 * boundary as checkout.
 */
async function paymentHeaders(idempotencyKey?: string): Promise<Record<string, string>> {
  const session = await ensureCartSession();
  const headers: Record<string, string> = session ? { 'x-cart-session': session } : {};
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  return headers;
}

/** Initiates or replays one payment attempt for an order obligation. */
export async function initiatePayment(input: {
  orderId: string;
  tenantId: string;
  method: PaymentMethodView;
  idempotencyKey: string;
}): Promise<CreatePaymentIntentResponseView> {
  return api.post(
    '/payments/intents',
    {
      orderId: input.orderId,
      tenantId: input.tenantId,
      method: input.method,
      idempotencyKey: input.idempotencyKey,
    },
    { headers: await paymentHeaders(input.idempotencyKey) },
    CreatePaymentIntentResponseViewSchema,
  );
}

/** Reads customer-safe payment state for one order. */
export async function fetchOrderPayments(orderId: string): Promise<PaymentListView> {
  return api.get(
    `/payments/order/${encodeURIComponent(orderId)}`,
    { headers: await paymentHeaders() },
    PaymentListViewSchema,
  );
}

/** Builds a bounded unique idempotency key for one order payment attempt. */
export function paymentAttemptKey(checkoutKey: string, orderId: string): string {
  return `pay-${checkoutKey}-${orderId}`.slice(0, 255);
}
