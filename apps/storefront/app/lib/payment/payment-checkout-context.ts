import type { PaymentMethodView } from '../contracts/payment.views';

/**
 * Same-browser checkout payment context used only as a fallback when an
 * initiation request fails before payment state becomes queryable.
 *
 * @remarks Contains no payment secrets, amounts, provider references, or raw
 * method details. Server payment state remains authoritative whenever present.
 */
export interface PaymentCheckoutContext {
  orderId: string;
  method: PaymentMethodView;
  sessionKey: string;
}

const STORAGE_KEY = 'sf.checkoutPaymentContexts';

type StoredContexts = Record<string, PaymentCheckoutContext>;

function readAll(): StoredContexts {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as StoredContexts;
  } catch {
    return {};
  }
}

/** Stores order→tenant/method context for post-commit payment recovery. */
export function storePaymentCheckoutContexts(contexts: PaymentCheckoutContext[]): void {
  if (typeof window === 'undefined' || contexts.length === 0) return;
  try {
    const next = { ...readAll() };
    for (const context of contexts) next[context.orderId] = context;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage is a convenience fallback only; server payment state is authoritative.
  }
}

/** Reads fallback context for one order, when available in this browser session. */
export function readPaymentCheckoutContext(orderId: string): PaymentCheckoutContext | undefined {
  return readAll()[orderId];
}
