import { api } from '../api';
import {
  CreatePaymentSessionResponseViewSchema,
  PaymentSessionListViewSchema,
  type CreatePaymentSessionResponseView,
  type PaymentMethodView,
  type PaymentSessionListView,
} from '../contracts/payment.views';
import { ensureCartSession } from '../cart/server-cart';

/**
 * Customer payment client.
 *
 * @remarks Payment initiation is attached to server-created order obligations
 * through one customer-facing payment session. Amounts are never sent by the
 * browser; the API derives them from order snapshots and deterministic
 * per-tenant splits. Guest possession uses the same cart-session token
 * boundary as checkout.
 */
async function paymentHeaders(idempotencyKey?: string): Promise<Record<string, string>> {
  const session = await ensureCartSession();
  const headers: Record<string, string> = session ? { 'x-cart-session': session } : {};
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  return headers;
}

/** Initiates or replays one customer-facing payment session across order obligations. */
export async function initiatePaymentSession(input: {
  orderIds: string[];
  method: PaymentMethodView;
  idempotencyKey: string;
}): Promise<CreatePaymentSessionResponseView> {
  return api.post(
    '/payments/sessions',
    {
      orderIds: input.orderIds,
      method: input.method,
      idempotencyKey: input.idempotencyKey,
    },
    { headers: await paymentHeaders(input.idempotencyKey) },
    CreatePaymentSessionResponseViewSchema,
  );
}

/** Reads customer-safe payment sessions covering one order. */
export async function fetchOrderPaymentSessions(orderId: string): Promise<PaymentSessionListView> {
  return api.get(
    `/payments/sessions/order/${encodeURIComponent(orderId)}`,
    { headers: await paymentHeaders() },
    PaymentSessionListViewSchema,
  );
}

/** Builds the deterministic initial payment-session key for one checkout conversion. */
export function paymentSessionKey(checkoutKey: string): string {
  return `pay-session-${checkoutKey}`.slice(0, 255);
}
