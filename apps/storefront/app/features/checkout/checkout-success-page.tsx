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
export function CheckoutSuccessPage({ orderId }: { orderId?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <StatusPill status="confirmed" label="Order placed" />
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Thank you — your order is in
      </h1>
      {orderId && (
        <p className="font-mono text-xs text-muted-foreground">
          Order {orderId}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        The seller will confirm availability and arrange delivery. You'll pay
        on delivery or by bank transfer as selected.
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
