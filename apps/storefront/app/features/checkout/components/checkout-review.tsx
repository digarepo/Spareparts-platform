import type { TenantCartGroup } from '../../../lib/cart';
import { PriceDisplay } from '../../../shared/components/price-display';

/**
 * Review step — final totals before commitment (STOREUI12-034/007).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** per-tenant breakdown is explicit so the customer sees
 *   every seller obligation before placing the order.
 */
export function CheckoutReview({
  groups,
  itemCount,
  subtotal,
}: {
  groups: TenantCartGroup[];
  itemCount: number;
  subtotal: number;
}) {
  return (
    <section
      aria-label="Order review"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <h2 className="text-sm font-semibold text-foreground">
        Order review: {itemCount} {itemCount === 1 ? 'item' : 'items'}
      </h2>

      <ul className="flex flex-col gap-3">
        {groups.map((group) => (
          <li key={group.tenantId}>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {group.tenantName ?? 'Seller'}
            </p>
            <ul className="mt-1 space-y-1">
              {group.lines.map((line) => (
                <li key={line.lineId} className="flex justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate text-foreground">
                    {line.quantity} × {line.productName}
                  </span>
                  <PriceDisplay amount={line.observedUnitPrice * line.quantity} muted />
                </li>
              ))}
            </ul>
            <p className="mt-1 flex justify-between text-xs text-muted-foreground">
              <span>Seller subtotal</span>
              <PriceDisplay amount={group.subtotal} muted />
            </p>
          </li>
        ))}
      </ul>

      <div className="border-t border-border pt-3">
        <p className="flex justify-between text-sm font-semibold text-foreground">
          <span>Total before tax and delivery</span>
          <PriceDisplay amount={subtotal} />
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        The server validates this snapshot again immediately before you place the order.
      </p>
    </section>
  );
}
