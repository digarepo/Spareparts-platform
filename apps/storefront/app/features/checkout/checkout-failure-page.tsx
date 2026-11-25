import { Link } from 'react-router';

import { Button } from '@spareparts/ui';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';

/**
 * Checkout failure (STOREUI12-092, payment semantics per STOREUI12-008).
 *
 * @remarks
 * - A failed payment is a terminal payment outcome — it never implies
 *   the order was cancelled.
 * - Recovery actions are explicit: retry checkout, or go back to cart.
 */
export function CheckoutFailurePage({
  message,
  correlationId,
}: {
  message?: string;
  correlationId?: string;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <StatusPill status="failed" label="Payment didn't go through" />
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        We couldn't complete checkout
      </h1>
      <p className="text-sm text-muted-foreground">
        {message ??
          'Your cart is unchanged. If an order was created, it still exists — you can retry payment from your orders.'}
      </p>
      {correlationId && (
        <p className="font-mono text-xs text-muted-foreground">
          Reference: {correlationId}
        </p>
      )}
      <div className="flex gap-2">
        <Button asChild>
          <Link to={ROUTES.checkout}>Try again</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to={ROUTES.cart}>Back to cart</Link>
        </Button>
      </div>
    </div>
  );
}
