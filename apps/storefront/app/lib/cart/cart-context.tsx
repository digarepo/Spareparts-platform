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
  /**
   * Absorbs authoritative server cart lines into local intent after a
   * successful guest cart merge. Lines the server holds but the browser
   * does not are appended; shared variants adopt the merged server
   * quantity (the non-destructive sum) while keeping the price the
   * customer actually observed locally.
   */
  absorbServerCartLines: (lines: AbsorbableServerLine[]) => void;
}

/** One authoritative server cart line offered for local absorption. */
export interface AbsorbableServerLine {
  tenantId: string;
  tenantName?: string;
  catalogVariantId: string;
  productName: string;
  variantName: string;
  quantity: number;
  /** Server snapshot price in major currency units. */
  unitPrice: number;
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

  const absorbServerCartLines = useCallback((serverLines: AbsorbableServerLine[]) => {
    if (serverLines.length === 0) return;
    setState((prev) => {
      const localByVariant = new Map(prev.lines.map((line) => [line.catalogVariantId, line]));
      const serverByVariant = new Map(
        serverLines.map((line) => [line.catalogVariantId, line] as const),
      );

      // Shared variants adopt the merged server quantity (a non-destructive
      // sum) but keep the locally observed price, so staleness detection
      // still compares what the customer actually saw against current truth.
      const updated = prev.lines.map((line) => {
        const serverLine = serverByVariant.get(line.catalogVariantId);
        if (!serverLine || serverLine.quantity === line.quantity) return line;
        return { ...line, quantity: serverLine.quantity };
      });

      // Server-only lines are appended as fresh intent. The server snapshot
      // is the best available observed price for content this browser never
      // rendered; catalog drift still surfaces through normal validation.
      const additions: CartLine[] = [];
      for (const serverLine of serverLines) {
        if (localByVariant.has(serverLine.catalogVariantId)) continue;
        additions.push({
          lineId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
          addedAt: new Date().toISOString(),
          tenantId: serverLine.tenantId,
          ...(serverLine.tenantName ? { tenantName: serverLine.tenantName } : {}),
          catalogVariantId: serverLine.catalogVariantId,
          productId: '',
          productName: serverLine.productName,
          variantName: serverLine.variantName,
          quantity: serverLine.quantity,
          observedUnitPrice: serverLine.unitPrice,
        });
      }

      if (additions.length === 0 && updated.every((line, index) => line === prev.lines[index])) {
        return prev;
      }
      return { lines: [...updated, ...additions] };
    });
  }, []);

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
      absorbServerCartLines,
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
      absorbServerCartLines,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
