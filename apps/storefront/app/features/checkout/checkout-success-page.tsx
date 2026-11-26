import { Link } from 'react-router';

import { Button } from '@spareparts/ui';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';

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
}: {
  orderId?: string;
  orderIds?: string[];
}) {
  const ids = orderIds.length > 0 ? orderIds : orderId ? [orderId] : [];
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <StatusPill status="confirmed" label="Order placed" />
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Thank you — your order{ids.length === 1 ? ' is' : 's are'} in
      </h1>
      {ids.length > 0 && (
        <div className="flex flex-col gap-1">
          {ids.map((id) => (
            <p key={id} className="font-mono text-xs text-muted-foreground">
              Order {id}
            </p>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {ids.length > 1
          ? 'Each seller will confirm their part of the purchase and arrange delivery.'
          : 'The seller will confirm availability and arrange delivery.'}
        You'll pay on delivery or by bank transfer as selected.
      </p>
      <div className="flex gap-2">
        <Button asChild>
          <Link to={ROUTES.home}>Keep shopping</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to={ROUTES.orders}>View orders</Link>
        </Button>
      </div>
    </div>
  );
}
