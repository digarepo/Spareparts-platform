import { api } from '../api';
import {
  CreatePaymentSessionResponseViewSchema,
  PaymentMethodsViewSchema,
  PaymentSessionListViewSchema,
  type CreatePaymentSessionResponseView,
  type PaymentMethodsView,
  type PaymentMethodView,
  type PaymentSessionListView,
} from '../contracts/payment.views';
import { ensureCartSession } from '../cart/server-cart';
import { ROUTES } from '../../shell/nav';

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
      ...browserPaymentNavigationUrls(input.orderIds),
    },
    { headers: await paymentHeaders(input.idempotencyKey) },
    CreatePaymentSessionResponseViewSchema,
  );
}

/** Builds same-origin browser-return targets for hosted-checkout providers. */
export function buildPaymentNavigationUrls(
  orderIds: string[],
  origin: string,
): { returnUrl: string; cancelUrl: string } {
  const query = `orders=${encodeURIComponent(orderIds.join(','))}&payment=1`;
  return {
    returnUrl: new URL(`${ROUTES.checkoutSuccess}?${query}`, origin).toString(),
    cancelUrl: new URL(`${ROUTES.checkoutFailure}?${query}`, origin).toString(),
  };
}

function browserPaymentNavigationUrls(
  orderIds: string[],
): { returnUrl: string; cancelUrl: string } | Record<string, never> {
  if (typeof window === 'undefined') return {};
  return buildPaymentNavigationUrls(orderIds, window.location.origin);
}

/** Reads customer-safe payment sessions covering one order. */
export async function fetchOrderPaymentSessions(orderId: string): Promise<PaymentSessionListView> {
  return api.get(
    `/payments/sessions/order/${encodeURIComponent(orderId)}`,
    { headers: await paymentHeaders() },
    PaymentSessionListViewSchema,
  );
}

/** Reads the online payment methods enabled by the configured provider. */
export async function fetchPaymentMethods(signal?: AbortSignal): Promise<PaymentMethodsView> {
  return api.get(
    '/payments/methods',
    { headers: await paymentHeaders(), signal },
    PaymentMethodsViewSchema,
  );
}

/** Builds the deterministic initial payment-session key for one checkout conversion. */
export function paymentSessionKey(checkoutKey: string): string {
  return `pay-session-${checkoutKey}`.slice(0, 255);
}
