import { useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';
import { PaymentRecoveryPanel } from './components/payment-recovery-panel';
import { PostCheckoutAccountPanel } from './components/post-checkout-account';

/**
 * Order confirmation (STOREUI12-091).
 *
 * @remarks
 * Confirms the order obligation exists. Payment outcome is downstream
 * and is not implied here.
 */
export function CheckoutSuccessPage({
  orderId,
  orderIds = [],
  paymentRequired = false,
}: {
  orderId?: string;
  orderIds?: string[];
  paymentRequired?: boolean;
}) {
  const ids = orderIds.length > 0 ? orderIds : orderId ? [orderId] : [];
  return (
    <div
      className={`mx-auto flex ${paymentRequired ? 'max-w-2xl' : 'max-w-md'} flex-col items-center gap-4 py-10 text-center sm:py-16`}
    >
      <StatusPill status="confirmed" label="Order placed" />
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Thank you. Your order{ids.length === 1 ? ' is' : 's are'} in
      </h1>
      {ids.length > 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs font-medium text-foreground">
            {ids.length === 1 ? 'Your order reference' : 'Your order references'}
          </p>
          {ids.map((id) => (
            <OrderReference key={id} orderId={id} />
          ))}
          <p className="text-xs text-muted-foreground">
            Keep {ids.length === 1 ? 'this reference' : 'these references'} for delivery and
            support.
          </p>
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {ids.length > 1
          ? 'Each seller will confirm their part of the purchase and arrange delivery. '
          : 'The seller will confirm availability and arrange delivery. '}
        {paymentRequired
          ? 'Online payment is tracked separately below; payment failure never cancels your order.'
          : "You'll pay on delivery as selected."}
      </p>
      {paymentRequired && ids.length > 0 && (
        <div className="mt-4 flex w-full flex-col gap-3">
          <PaymentRecoveryPanel orderIds={ids} redirectOnFailure />
        </div>
      )}
      {ids.length > 0 && <PostCheckoutAccountPanel />}
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button asChild className="min-h-11 sm:min-h-10">
          <Link to={ROUTES.home}>Keep shopping</Link>
        </Button>
        <Button asChild variant="outline" className="min-h-11 sm:min-h-10">
          <Link to={ROUTES.orders}>View orders</Link>
        </Button>
      </div>
    </div>
  );
}

function OrderReference({ orderId }: { orderId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono text-sm text-foreground" data-testid="order-reference">
        {orderId}
      </span>
      <button
        type="button"
        className="rounded border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        aria-label={`Copy order reference ${orderId}`}
        onClick={() => {
          void navigator.clipboard?.writeText(orderId).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
