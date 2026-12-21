import { Badge } from '@spareparts/ui/components/ui/badge';

import type { TenantCartGroup } from '../../../lib/cart';
import type { CheckoutQuoteResponse } from '../../../lib/contracts/checkout.views';
import { PriceDisplay } from '../../../shared/components/price-display';

/** Final per-seller order review shown before the explicit order commitment. */
export function CheckoutReview({
  groups,
  itemCount,
  subtotal,
  quote,
  quotePending,
}: {
  groups: TenantCartGroup[];
  itemCount: number;
  subtotal: number;
  quote: CheckoutQuoteResponse | null;
  /** True while the server quote is being computed for the current cart. */
  quotePending?: boolean;
}) {
  const quoteByTenant = new Map((quote?.carts ?? []).map((cart) => [cart.tenantId, cart]));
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
            {(() => {
              const sellerQuote = quoteByTenant.get(group.tenantId);
              return (
                <>
                  <p className="mt-2 flex justify-between border-t border-dashed border-border pt-2 text-xs text-muted-foreground">
                    <span>Seller subtotal (VAT-inclusive)</span>
                    <PriceDisplay amount={group.subtotal} muted />
                  </p>
                  {sellerQuote ? (
                    <>
                      <p className="mt-1 flex justify-between text-xs text-muted-foreground">
                        <span>Delivery fee</span>
                        <PriceDisplay amount={Number(sellerQuote.shippingAmount)} muted />
                      </p>
                      <p className="mt-1 flex justify-between text-xs font-medium text-foreground">
                        <span>Seller order total</span>
                        <PriceDisplay amount={Number(sellerQuote.totalAmount)} />
                      </p>
                    </>
                  ) : null}
                </>
              );
            })()}
          </section>
        ))}
      </div>

      <footer className="space-y-2 border-t border-border bg-muted/30 px-4 py-4">
        <p className="flex justify-between text-sm text-muted-foreground">
          <span>Merchandise subtotal (VAT-inclusive)</span>
          <PriceDisplay amount={subtotal} muted />
        </p>
        {quote ? (
          <>
            <p className="flex justify-between gap-3 text-sm text-muted-foreground">
              <span>Delivery fees</span>
              <PriceDisplay amount={Number(quote.totals.shippingAmount)} muted />
            </p>
            <p className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold text-foreground">
              <span>Total you pay</span>
              <PriceDisplay amount={Number(quote.totals.totalAmount)} />
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              Catalog prices include VAT. This total is computed by the server and is exactly what
              your order will charge.
            </p>
          </>
        ) : (
          <p className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold text-foreground">
            <span>Total</span>
            <span className="text-sm font-normal text-muted-foreground">
              {quotePending
                ? 'Computing final total…'
                : 'Final total unavailable. Retry before placing the order'}
            </span>
          </p>
        )}
        <p className="text-xs leading-5 text-muted-foreground">
          The server validates price and availability again immediately before your order is placed.
        </p>
      </footer>
    </section>
  );
}
