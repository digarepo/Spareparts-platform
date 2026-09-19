import { Link } from 'react-router';

import { Button } from '@spareparts/ui';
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
  checking,
  hasStaleDiffs,
}: {
  subtotal: number;
  checking: boolean;
  hasStaleDiffs: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border bg-card p-4">
      <div>
        <p className="text-sm text-muted-foreground">Cart subtotal</p>
        <p className="text-lg font-semibold tabular-nums text-foreground">
          {formatMoney(subtotal)}
        </p>
        <p className="text-xs text-muted-foreground">
          Taxes and delivery are confirmed at checkout.
        </p>
      </div>
      <div className="flex flex-col items-end gap-1">
        <Button asChild disabled={hasStaleDiffs || checking}>
          <Link to={ROUTES.checkout}>
            {checking ? 'Checking prices…' : 'Proceed to checkout'}
          </Link>
        </Button>
        {hasStaleDiffs && (
          <p className="text-center text-xs text-muted-foreground">
            Review the changes above before checking out.
          </p>
        )}
      </div>
    </div>
  );
}
