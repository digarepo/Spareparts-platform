import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { cartTotals, reconcileLines, type CartLine, type CartState } from './cart-model';
import { clearStoredCart, getOrCreateSessionId, loadCart, saveCart } from './cart-storage';

interface AddLineInput {
  tenantId: string;
  tenantName?: string;
  catalogVariantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku?: string;
  quantity: number;
  observedUnitPrice: number;
}

interface CartContextValue {
  lines: CartLine[];
  /** True once the persisted intent cart has been loaded on the client. */
  hydrated: boolean;
  itemCount: number;
  subtotal: number;
  sessionId: string;
  addLine: (input: AddLineInput) => void;
  updateQuantity: (lineId: string, quantity: number) => void;
  removeLine: (lineId: string) => void;
  clear: () => void;
  /** Customer-confirmed staleness reconciliation (STOREUI12-006). */
  applyReconciliation: (truth: Map<string, { price?: number; quantity?: number }>) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

/**
 * Cart provider (STOREUI12-006).
 *
 * @remarks
 * - **Scope:** client-side cart intent state.
 * - **Invariants:** persisted to localStorage only; `observedUnitPrice`
 *   snapshots are never silently corrected — reconciliation runs only via
 *   `applyReconciliation` after explicit customer confirmation.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<CartState>({ lines: [] });
  const [sessionId, setSessionId] = useState('');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setState(loadCart());
    setSessionId(getOrCreateSessionId());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (sessionId) saveCart(state);
  }, [state, sessionId]);

  const addLine = useCallback((input: AddLineInput) => {
    setState((prev) => {
      const existing = prev.lines.find(
        (l) =>
          l.catalogVariantId === input.catalogVariantId &&
          l.tenantId === input.tenantId &&
          l.observedUnitPrice === input.observedUnitPrice,
      );
      if (existing) {
        return {
          lines: prev.lines.map((l) =>
            l.lineId === existing.lineId ? { ...l, quantity: l.quantity + input.quantity } : l,
          ),
        };
      }
      const line: CartLine = {
        lineId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
        addedAt: new Date().toISOString(),
        ...input,
      };
      return { lines: [...prev.lines, line] };
    });
  }, []);

  const updateQuantity = useCallback((lineId: string, quantity: number) => {
    setState((prev) => ({
      lines:
        quantity <= 0
          ? prev.lines.filter((l) => l.lineId !== lineId)
          : prev.lines.map((l) => (l.lineId === lineId ? { ...l, quantity } : l)),
    }));
  }, []);

  const removeLine = useCallback((lineId: string) => {
    setState((prev) => ({
      lines: prev.lines.filter((l) => l.lineId !== lineId),
    }));
  }, []);

  const clear = useCallback(() => {
    setState({ lines: [] });
    clearStoredCart();
  }, []);

  const applyReconciliation = useCallback(
    (truth: Map<string, { price?: number; quantity?: number }>) => {
      setState((prev) => ({ lines: reconcileLines(prev.lines, truth) }));
    },
    [],
  );

  const totals = useMemo(() => cartTotals(state.lines), [state.lines]);

  const value = useMemo<CartContextValue>(
    () => ({
      lines: state.lines,
      hydrated,
      itemCount: totals.itemCount,
      subtotal: totals.subtotal,
      sessionId,
      addLine,
      updateQuantity,
      removeLine,
      clear,
      applyReconciliation,
    }),
    [
      state.lines,
      hydrated,
      totals,
      sessionId,
      addLine,
      updateQuantity,
      removeLine,
      clear,
      applyReconciliation,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
