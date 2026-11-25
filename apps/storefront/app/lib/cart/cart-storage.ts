import type { CartState } from './cart-model';

/**
 * Cart persistence — localStorage for guests and signed-in customers.
 *
 * @remarks
 * - Cart is intent; persistence is a convenience, never a source of truth.
 * - A guest `sessionId` links the cart to the server checkout flow.
 */

const CART_KEY = 'sf.cart.v1';
const SESSION_KEY = 'sf.sessionId';

export function loadCart(): CartState {
  if (typeof window === 'undefined') return { lines: [] };
  try {
    const raw = window.localStorage.getItem(CART_KEY);
    if (!raw) return { lines: [] };
    const parsed = JSON.parse(raw) as CartState;
    if (!Array.isArray(parsed.lines)) return { lines: [] };
    return parsed;
  } catch {
    return { lines: [] };
  }
}

export function saveCart(state: CartState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CART_KEY, JSON.stringify(state));
  } catch {
    // storage full/blocked — cart remains in-memory for this session
  }
}

export function clearStoredCart(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CART_KEY);
  } catch {
    // ignore
  }
}

export function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    const existing = window.localStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`;
    window.localStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return 'ephemeral';
  }
}
