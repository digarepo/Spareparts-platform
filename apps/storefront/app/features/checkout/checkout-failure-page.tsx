import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';
import { PaymentRecoveryPanel } from './components/payment-recovery-panel';
import { PostCheckoutAccountPanel } from './components/post-checkout-account';

/**
 * Checkout failure (STOREUI12-092, payment semantics per STOREUI12-008).
 *
 * @remarks
 * - A failed payment is a terminal payment outcome — it never implies
 *   the order was cancelled.
 * - Recovery actions are explicit: retry payment only when the payment
 *   state permits it, or return to cart for a different purchase.
 */
export function CheckoutFailurePage({
  message,
  correlationId,
  orderIds = [],
  paymentRequired = false,
}: {
  message?: string;
  correlationId?: string;
  orderIds?: string[];
  paymentRequired?: boolean;
}) {
  return (
    <div
      className={`mx-auto flex ${paymentRequired ? 'max-w-2xl' : 'max-w-md'} flex-col items-center gap-4 py-10 text-center sm:py-16`}
    >
      <StatusPill status="failed" label="Payment didn't go through" />
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Payment could not be completed
      </h1>
      <p className="text-sm text-muted-foreground">
        {message ??
          'The order obligation is not cancelled by a failed payment. Retry payment only when the payment status below allows it, or return to your cart for a different purchase.'}
      </p>
      {correlationId && (
        <p className="font-mono text-xs text-muted-foreground">Reference: {correlationId}</p>
      )}
      {paymentRequired && orderIds.length > 0 && (
        <div className="mt-2 flex w-full flex-col gap-3">
          <PaymentRecoveryPanel orderIds={orderIds} />
        </div>
      )}
      {orderIds.length > 0 && <PostCheckoutAccountPanel />}
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button asChild className="min-h-11 sm:min-h-10">
          <Link to={ROUTES.home}>Continue shopping</Link>
        </Button>
        <Button asChild variant="outline" className="min-h-11 sm:min-h-10">
          <Link to={ROUTES.cart}>Back to cart</Link>
        </Button>
      </div>
    </div>
  );
}
