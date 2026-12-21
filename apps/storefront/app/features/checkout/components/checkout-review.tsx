import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';

import type { TenantCartGroup } from '../../../lib/cart';
import type { CheckoutQuoteView } from '../../../lib/contracts/checkout.views';
import { PriceDisplay } from '../../../shared/components/price-display';

/**
 * Final per-seller order review backed by the server-computed payable quote.
 * Client cart prices remain line context only; the quote is the financial
 * commitment the customer explicitly confirms.
 */
export function CheckoutReview({
  groups,
  itemCount,
  subtotal,
  quote,
  quotePending = false,
  quoteError = false,
  onQuoteRetry,
}: {
  groups: TenantCartGroup[];
  itemCount: number;
  subtotal: number;
  quote?: CheckoutQuoteView;
  quotePending?: boolean;
  quoteError?: boolean;
  onQuoteRetry?: () => void;
}) {
  const quoteCarts = new Map((quote?.carts ?? []).map((cart) => [cart.tenantId, cart]));
  const taxLabel = quote?.priceTaxTreatment === 'inclusive' ? 'VAT included in item prices' : 'VAT';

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
        {groups.map((group) => {
          const sellerQuote = quoteCarts.get(group.tenantId);
          return (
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
              {sellerQuote ? (
                <dl className="mt-2 space-y-1 border-t border-dashed border-border pt-2 text-xs text-muted-foreground">
                  <div className="flex justify-between gap-3">
                    <dt>Items{sellerQuote.vatIncluded ? ' (VAT included)' : ''}</dt>
                    <dd>
                      <PriceDisplay amount={sellerQuote.merchandiseSubtotalAmount} muted />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>{sellerQuote.vatIncluded ? 'Included VAT' : 'VAT'}</dt>
                    <dd>
                      <PriceDisplay amount={sellerQuote.taxAmount} muted />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Delivery</dt>
                    <dd>
                      <PriceDisplay amount={sellerQuote.shippingAmount} muted />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 pt-1 text-sm font-medium text-foreground">
                    <dt>Seller total</dt>
                    <dd>
                      <PriceDisplay amount={sellerQuote.totalAmount} />
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-2 flex justify-between border-t border-dashed border-border pt-2 text-xs text-muted-foreground">
                  <span>Seller subtotal</span>
                  <PriceDisplay amount={group.subtotal} muted />
                </p>
              )}
            </section>
          );
        })}
      </div>

      <footer className="space-y-2 border-t border-border bg-muted/30 px-4 py-4">
        {quote ? (
          <>
            <p className="flex justify-between text-sm text-muted-foreground">
              <span>Items{quote.priceTaxTreatment === 'inclusive' ? ' (VAT included)' : ''}</span>
              <PriceDisplay amount={quote.totals.merchandiseSubtotalAmount} muted />
            </p>
            <p className="flex justify-between gap-3 text-sm text-muted-foreground">
              <span>{taxLabel}</span>
              <PriceDisplay amount={quote.totals.taxAmount} muted />
            </p>
            <p className="flex justify-between gap-3 text-sm text-muted-foreground">
              <span>Delivery</span>
              <PriceDisplay amount={quote.totals.shippingAmount} muted />
            </p>
            <p className="flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold text-foreground">
              <span>Total payable</span>
              <PriceDisplay amount={quote.totals.totalAmount} />
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              {quote.carts.length > 1
                ? 'Delivery is calculated for each seller order. The server checks this quote again before placement.'
                : 'The server checks this quote again before placement.'}
            </p>
          </>
        ) : quotePending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Calculating the payable total.
          </p>
        ) : quoteError ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm font-medium text-foreground">Checkout quote unavailable</p>
            <p className="text-xs leading-5 text-muted-foreground">
              The payable total must be calculated by the server before an order can be placed.
            </p>
            {onQuoteRetry ? (
              <Button type="button" variant="outline" size="sm" onClick={onQuoteRetry}>
                Calculate again
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <p className="flex justify-between text-sm text-muted-foreground">
              <span>Items subtotal</span>
              <PriceDisplay amount={subtotal} muted />
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              Continue to review to see the complete payable total before placing an order.
            </p>
          </>
        )}
      </footer>
    </section>
  );
}
