import { api } from '../api';
import { hasActiveCustomerSession } from '../auth/session-storage';
import {
  CartSessionResponseSchema,
  CartValidationReportSchema,
  ServerCartViewSchema,
  SyncCartResponseSchema,
  type CartValidationReport,
  type ServerCartView,
  type SyncCartResponse,
  type ValidationLine,
} from '../contracts/cart.views';
import {
  CheckoutQuoteViewSchema,
  OrderViewSchema,
  type AddressView,
  type CheckoutQuoteView,
  type OrderView,
} from '../contracts/checkout.views';
import { z } from 'zod';
import type { CartLine, StaleLineDiff } from './cart-model';

/**
 * Server-cart client: session bootstrap, sync, validation, and checkout.
 *
 * @remarks
 * - **Scope:** storefront cart feature.
 * - **Authority:** the server cart is the checkout authority; the local
 *   cart remains mutable client intent that is explicitly synced.
 * - **Session model:** guests bootstrap a possession token once via
 *   `POST /carts/session` and send it as `x-cart-session` on every
 *   cart/checkout call. Signed-in customers authenticate through HttpOnly
 *   session cookies instead — the API ignores the guest token when a
 *   customer credential is present.
 * - **Invariants (Domain N):** validation never mutates; checkout requires
 *   a clean validation pass after the most recent sync.
 */

const SESSION_TOKEN_KEY = 'sf.cartSession';
const SESSION_EXPIRY_KEY = 'sf.cartSession.expiresAt';

function storageGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage unavailable — session falls back to per-load minting
  }
}

/**
 * Returns a valid guest session token, minting one when absent or expired.
 *
 * @returns The possession token, or null when the customer is signed in
 *   (cookie-session auth makes the guest token unnecessary).
 */
export async function ensureCartSession(): Promise<string | null> {
  // Customer sessions are the stronger identity; minting a guest token in
  // that context is unnecessary and the API intentionally returns no token.
  if (hasActiveCustomerSession()) return null;

  const existing = storageGet(SESSION_TOKEN_KEY);
  const expiry = storageGet(SESSION_EXPIRY_KEY);
  if (existing && expiry && new Date(expiry).getTime() > Date.now() + 60_000) {
    return existing;
  }

  const response = await api.post(
    '/carts/session',
    undefined,
    { actorKind: 'anonymous' },
    CartSessionResponseSchema,
  );

  // Signed-in customers receive an empty-object response (no token).
  if (response.type !== 'guest' || !response.sessionToken || !response.expiresAt) return null;

  storageSet(SESSION_TOKEN_KEY, response.sessionToken);
  storageSet(SESSION_EXPIRY_KEY, response.expiresAt);
  return response.sessionToken;
}

/**
 * Returns the stored guest possession token when present and unexpired,
 * without minting or network activity.
 *
 * @remarks Unlike {@link ensureCartSession}, this never returns null just
 * because a customer is signed in: guest-to-account conversion needs the
 * token as a second credential alongside the customer cookie. Returns null
 * when no token exists or the stored expiry has passed (the server would
 * reject it anyway).
 */
export function peekCartSessionToken(): string | null {
  const token = storageGet(SESSION_TOKEN_KEY);
  const expiry = storageGet(SESSION_EXPIRY_KEY);
  if (!token || !expiry) return null;
  if (new Date(expiry).getTime() <= Date.now()) return null;
  return token;
}

/** Removes the guest session token (e.g., on explicit cart abandonment). */
export function clearCartSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(SESSION_EXPIRY_KEY);
  } catch {
    // ignore
  }
}

async function sessionHeaders(): Promise<Record<string, string>> {
  const token = await ensureCartSession();
  return token ? { 'x-cart-session': token } : {};
}

/**
 * Full-syncs the client's cart lines to the server cart.
 *
 * @param lines - The client's current intent lines (all tenants)
 * @returns Updated server cart view plus per-line outcomes
 */
export async function syncLinesToServer(lines: CartLine[]): Promise<SyncCartResponse> {
  const headers = await sessionHeaders();
  return api.put(
    '/carts/lines',
    { lines: lines.map((l) => ({ variantId: l.catalogVariantId, quantity: l.quantity })) },
    { headers },
    SyncCartResponseSchema,
  );
}

/** Reads the current server cart view. */
export async function fetchServerCart(): Promise<ServerCartView> {
  const headers = await sessionHeaders();
  return api.get('/carts', { headers }, ServerCartViewSchema);
}

/** Validates the server cart against current catalog truth (never mutates). */
export async function validateServerCart(): Promise<CartValidationReport> {
  const headers = await sessionHeaders();
  return api.get('/carts/validate', { headers }, CartValidationReportSchema);
}

const OrdersResponseSchema = z.object({ orders: z.array(OrderViewSchema) });

/** Server-computed checkout quote — exactly what order conversion will charge. */
export async function fetchCheckoutQuote(signal?: AbortSignal): Promise<CheckoutQuoteView> {
  const headers = await sessionHeaders();
  return api.get('/checkout/quote', { headers, signal }, CheckoutQuoteViewSchema);
}

/**
 * Places one order per tenant from the server cart.
 *
 * @param input - Addresses and optional metadata; ids are server-derived
 * @returns The created orders (one per seller tenant)
 */
export async function placeOrder(input: {
  shippingAddress: AddressView;
  billingAddress: AddressView;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  quoteFingerprint: string;
}): Promise<{ orders: OrderView[] }> {
  const headers = await sessionHeaders();
  if (input.idempotencyKey) headers['idempotency-key'] = input.idempotencyKey;
  return api.post(
    '/checkout',
    {
      shippingAddress: input.shippingAddress,
      billingAddress: input.billingAddress,
      quoteFingerprint: input.quoteFingerprint,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    },
    { headers },
    OrdersResponseSchema,
  );
}

/**
 * Builds a current-truth map from a validation report, keyed by variant id.
 *
 * @remarks
 * Suitable for `reconcileLines`/`applyReconciliation`: price and stock are
 * taken verbatim from the server's non-mutating validation report.
 */
export function validationTruthMap(
  lines: ValidationLine[],
): Map<string, { price?: number; quantity?: number }> {
  const map = new Map<string, { price?: number; quantity?: number }>();
  for (const line of lines) {
    if (line.status === 'unavailable') continue;
    const entry: { price?: number; quantity?: number } = {};
    if (line.currentPrice !== null) {
      const price = Number(line.currentPrice);
      if (!Number.isNaN(price)) entry.price = price;
    }
    if (line.currentStock !== null && line.currentStock !== undefined) {
      entry.quantity = line.currentStock;
    }
    map.set(line.variantId, entry);
  }
  return map;
}

/**
 * Compares the client's observed prices with the authoritative snapshot the
 * server recorded during sync.
 *
 * @remarks
 * Syncing never mutates local intent. If the server captured a different
 * current price, the customer must explicitly reconcile before checkout.
 */
export function staleDiffsFromServerCart(
  cart: ServerCartView,
  localLines: CartLine[],
): StaleLineDiff[] {
  const serverPriceByVariant = new Map<string, number>();
  for (const tenantCart of cart.carts) {
    for (const item of tenantCart.items) {
      const price = Number(item.unitPrice);
      if (!Number.isNaN(price)) serverPriceByVariant.set(item.variantId, price);
    }
  }

  const diffs: StaleLineDiff[] = [];
  for (const line of localLines) {
    const currentPrice = serverPriceByVariant.get(line.catalogVariantId);
    if (currentPrice !== undefined && currentPrice !== line.observedUnitPrice) {
      diffs.push({
        lineId: line.lineId,
        kind: 'price_changed',
        observedPrice: line.observedUnitPrice,
        currentPrice,
      });
    }
  }
  return diffs;
}

/**
 * Maps server validation lines onto the cart's stale-diff model so the UI
 * can render drift with the same explicit treatment as before.
 *
 * @param report - Server validation report lines
 * @param localLines - Client cart lines, used to resolve lineIds
 */
export function staleDiffsFromValidation(
  report: ValidationLine[],
  localLines: CartLine[],
): StaleLineDiff[] {
  const lineIdByVariant = new Map(localLines.map((l) => [l.catalogVariantId, l.lineId]));
  const diffs: StaleLineDiff[] = [];

  for (const line of report) {
    if (line.status === 'ok') continue;
    const lineId = lineIdByVariant.get(line.variantId);
    if (!lineId) continue;

    if (line.status === 'unavailable') {
      diffs.push({ lineId, kind: 'unavailable', observedPrice: Number(line.observedUnitPrice) });
    } else if (line.status === 'price_changed') {
      diffs.push({
        lineId,
        kind: 'price_changed',
        observedPrice: Number(line.observedUnitPrice),
        currentPrice: line.currentPrice !== null ? Number(line.currentPrice) : undefined,
        currentQuantity: line.currentStock ?? undefined,
      });
    } else {
      diffs.push({
        lineId,
        kind: 'quantity_reduced',
        observedPrice: Number(line.observedUnitPrice),
        currentPrice: line.currentPrice !== null ? Number(line.currentPrice) : undefined,
        currentQuantity: line.currentStock ?? 0,
      });
    }
  }
  return diffs;
}
