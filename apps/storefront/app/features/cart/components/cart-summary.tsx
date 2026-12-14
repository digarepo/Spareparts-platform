import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { formatMoney } from '../../../lib/format';
import { ROUTES } from '../../../shell/nav';

/**
 * Cart totals + checkout CTA (STOREUI12-033).
 *
 * @remarks
 * - **Scope:** cart feature.
 * - **Invariants:** totals are computed from observed line prices — intent,
 *   not a price guarantee; the checkout CTA is blocked while staleness
 *   reconciliation is pending or in-flight.
 */
export function CartSummary({
  subtotal,
  itemCount,
  sellerCount,
  checking,
  hasStaleDiffs,
}: {
  subtotal: number;
  itemCount?: number;
  sellerCount?: number;
  checking: boolean;
  hasStaleDiffs: boolean;
}) {
  const blocked = hasStaleDiffs || checking;

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Cart subtotal</p>
          {itemCount !== undefined && sellerCount !== undefined && (
            <p className="text-xs text-muted-foreground">
              {itemCount} {itemCount === 1 ? 'item' : 'items'} · {sellerCount}{' '}
              {sellerCount === 1 ? 'seller' : 'sellers'}
            </p>
          )}
        </div>
        <p className="text-lg font-semibold tabular-nums text-foreground">
          {formatMoney(subtotal)}
        </p>
        <p className="text-xs text-muted-foreground">
          Taxes and delivery are calculated before you place the order.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        {blocked ? (
          <Button type="button" disabled className="min-h-11 w-full text-sm sm:min-h-10">
            {checking ? 'Checking prices...' : 'Proceed to checkout'}
          </Button>
        ) : (
          <Button asChild className="min-h-11 w-full text-sm sm:min-h-10">
            <Link to={ROUTES.checkout}>Proceed to checkout</Link>
          </Button>
        )}
        {hasStaleDiffs && (
          <p className="text-xs text-muted-foreground">
            Review the changes above before checking out.
          </p>
        )}
      </div>
    </div>
  );
}
