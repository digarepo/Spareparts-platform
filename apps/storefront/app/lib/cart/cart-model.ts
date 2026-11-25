/**
 * Cart state model — customer intent, not commitment (STOREUI12-006).
 *
 * @remarks
 * Domain N semantics:
 * - Cart is ephemeral intent; nothing here is authoritative.
 * - One cart may span multiple tenants; UI must group per seller.
 * - `observedUnitPrice` is the price the customer saw when adding —
 *   it may go stale and must never be silently corrected.
 */

export interface CartLine {
  /** Client-generated line id. */
  lineId: string;
  tenantId: string;
  tenantName?: string;
  catalogVariantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku?: string;
  quantity: number;
  /** Price observed at add-to-cart time (major currency units). */
  observedUnitPrice: number;
  addedAt: string;
}

export interface CartState {
  lines: CartLine[];
}

export interface TenantCartGroup {
  tenantId: string;
  tenantName?: string;
  lines: CartLine[];
  subtotal: number;
  itemCount: number;
}

export interface StaleLineDiff {
  lineId: string;
  kind: 'price_changed' | 'unavailable' | 'quantity_reduced';
  observedPrice: number;
  currentPrice?: number;
  currentQuantity?: number;
}

export function groupLinesByTenant(lines: CartLine[]): TenantCartGroup[] {
  const groups = new Map<string, TenantCartGroup>();
  for (const line of lines) {
    const group = groups.get(line.tenantId) ?? {
      tenantId: line.tenantId,
      tenantName: line.tenantName,
      lines: [],
      subtotal: 0,
      itemCount: 0,
    };
    group.lines.push(line);
    group.subtotal += line.observedUnitPrice * line.quantity;
    group.itemCount += line.quantity;
    groups.set(line.tenantId, group);
  }
  return [...groups.values()];
}

export function cartTotals(lines: CartLine[]): {
  itemCount: number;
  subtotal: number;
} {
  return lines.reduce(
    (acc, line) => ({
      itemCount: acc.itemCount + line.quantity,
      subtotal: acc.subtotal + line.observedUnitPrice * line.quantity,
    }),
    { itemCount: 0, subtotal: 0 },
  );
}

/**
 * Diffs observed cart state against freshly fetched variant truth.
 *
 * @remarks
 * Returns only actual divergences; the caller renders them explicitly
 * and requires customer confirmation — never auto-corrects.
 */
export function diffCartAgainstTruth(
  lines: CartLine[],
  truth: Map<string, { price?: number; quantity?: number }>,
): StaleLineDiff[] {
  const diffs: StaleLineDiff[] = [];
  for (const line of lines) {
    const current = truth.get(line.catalogVariantId);
    if (!current || current.price === undefined) {
      diffs.push({
        lineId: line.lineId,
        kind: 'unavailable',
        observedPrice: line.observedUnitPrice,
        currentQuantity: current?.quantity,
      });
      continue;
    }
    if (current.price !== line.observedUnitPrice) {
      diffs.push({
        lineId: line.lineId,
        kind: 'price_changed',
        observedPrice: line.observedUnitPrice,
        currentPrice: current.price,
        currentQuantity: current.quantity,
      });
      continue;
    }
    if (current.quantity !== undefined && current.quantity < line.quantity) {
      diffs.push({
        lineId: line.lineId,
        kind: 'quantity_reduced',
        observedPrice: line.observedUnitPrice,
        currentPrice: current.price,
        currentQuantity: current.quantity,
      });
    }
  }
  return diffs;
}

/**
 * Applies customer-confirmed reconciliation to cart lines.
 *
 * @remarks
 * Only called after explicit confirmation — lines that became
 * unavailable are removed, price/quantity updated to current truth.
 */
export function reconcileLines(
  lines: CartLine[],
  truth: Map<string, { price?: number; quantity?: number }>,
): CartLine[] {
  return lines.flatMap((line) => {
    const current = truth.get(line.catalogVariantId);
    if (!current || current.price === undefined) return [];
    const quantity =
      current.quantity !== undefined
        ? Math.min(line.quantity, current.quantity)
        : line.quantity;
    if (quantity <= 0) return [];
    return [
      { ...line, quantity, observedUnitPrice: current.price },
    ];
  });
}
