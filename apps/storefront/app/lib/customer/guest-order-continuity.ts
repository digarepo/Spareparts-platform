/**
 * Same-browser guest checkout continuity.
 *
 * @remarks
 * When a guest places an order, the checkout contact email is the only
 * evidence that can later link that order to an account (the backend
 * matches it against the verified identity email, plus the guest possession
 * token). Remembering it in tab-scoped session storage lets the order
 * confirmation page pre-fill account creation without implying any
 * ownership transfer. This is a convenience copy of data the customer just
 * typed into this same browser; it carries no credentials, tokens, or order
 * internals, and it dies with the tab.
 */

const STORAGE_KEY = 'sf.guestCheckoutContact';

export interface GuestCheckoutContinuity {
  email: string;
  orderIds: string[];
  placedAt: string;
}

/** Remembers the checkout contact email for post-checkout account creation. */
export function storeGuestCheckoutContinuity(email: string, orderIds: string[]): void {
  if (typeof window === 'undefined') return;
  const trimmed = email.trim();
  if (!trimmed) return;
  try {
    const record: GuestCheckoutContinuity = {
      email: trimmed,
      orderIds,
      placedAt: new Date().toISOString(),
    };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Storage unavailable; prefill is a convenience only.
  }
}

/** Reads the continuity record for this browser tab, when present. */
export function readGuestCheckoutContinuity(): GuestCheckoutContinuity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Partial<GuestCheckoutContinuity>;
    if (typeof record.email !== 'string' || !record.email.trim()) return null;
    return {
      email: record.email,
      orderIds: Array.isArray(record.orderIds)
        ? record.orderIds.filter((id): id is string => typeof id === 'string')
        : [],
      placedAt: typeof record.placedAt === 'string' ? record.placedAt : '',
    };
  } catch {
    return null;
  }
}

/** Drops the continuity record (account created, or continuity no longer useful). */
export function clearGuestCheckoutContinuity(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
