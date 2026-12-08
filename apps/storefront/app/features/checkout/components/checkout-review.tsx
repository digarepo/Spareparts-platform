import { Badge } from '@spareparts/ui/components/ui/badge';

import type { TenantCartGroup } from '../../../lib/cart';
import { PriceDisplay } from '../../../shared/components/price-display';

/** Final per-seller order review shown before the explicit order commitment. */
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
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">Order summary</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {itemCount} {itemCount === 1 ? 'item' : 'items'} from {groups.length}{' '}
          {groups.length === 1 ? 'seller' : 'sellers'}
        </p>
      </header>

      <div className="flex flex-col gap-4 px-4 py-4">
        {groups.map((group) => (
          <section key={group.tenantId} aria-label={`Items from ${group.tenantName ?? 'seller'}`}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {group.tenantName ?? 'Seller'}
              </h3>
              <Badge variant="outline" className="shrink-0 font-normal">
                {group.lines.length} {group.lines.length === 1 ? 'line' : 'lines'}
              </Badge>
            </div>
            <ul className="space-y-2">
              {group.lines.map((line) => (
                <li key={line.lineId} className="flex items-start justify-between gap-3 text-sm">
                  <div className="flex min-w-0 gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
                      {line.quantity}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{line.productName}</p>
                      <p className="truncate text-xs text-muted-foreground">{line.variantName}</p>
                    </div>
                  </div>
                  <PriceDisplay
                    amount={line.observedUnitPrice * line.quantity}
                    muted
                    className="shrink-0"
                  />
                </li>
              ))}
            </ul>
            <p className="mt-2 flex justify-between border-t border-dashed border-border pt-2 text-xs text-muted-foreground">
              <span>Seller subtotal</span>
              <PriceDisplay amount={group.subtotal} muted />
            </p>
          </section>
        ))}
      </div>

      <footer className="space-y-2 border-t border-border bg-muted/30 px-4 py-4">
        <p className="flex justify-between text-sm text-muted-foreground">
          <span>Subtotal</span>
          <PriceDisplay amount={subtotal} muted />
        </p>
        <p className="flex justify-between gap-3 text-sm text-muted-foreground">
          <span>Taxes and delivery</span>
          <span className="text-right">Calculated before order placement</span>
        </p>
        <p className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold text-foreground">
          <span>Total before tax and delivery</span>
          <PriceDisplay amount={subtotal} />
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          The server validates price and availability again immediately before your order is placed.
        </p>
      </footer>
    </section>
  );
}
