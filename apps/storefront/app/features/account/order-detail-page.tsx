import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui';

import { api } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { OrderViewSchema, type OrderView } from '../../lib/contracts';
import { formatDate, formatMoney } from '../../lib/format';
import { queryKeys } from '../../lib/query';
import { ROUTES } from '../../shell/nav';
import { AppErrorState } from '../../shared/components/app-error-state';
import { NotFoundState } from '../../shared/components/not-found-state';
import { PriceDisplay } from '../../shared/components/price-display';
import { OrderStatusPill } from './components/order-status-pill';
import { OrderTimeline } from './components/order-timeline';
import { PaymentOutcomeTimeline } from './components/payment-outcome-timeline';

/**
 * Order detail (STOREUI12-102): status, per-tenant lines, totals, timeline.
 *
 * @remarks
 * - **Authority:** the API is the only source of order truth — payment
 *   outcomes render from order data only and never imply order state.
 * - **Invariants:** the API enforces customer ownership (IDOR-safe); the
 *   UI shows a sign-in prompt instead of probing unauthenticated.
 */
export function OrderDetailPage({ orderId }: { orderId: string }) {
  const { isAuthenticated, session } = useCustomer();

  const query = useQuery({
    queryKey: queryKeys.order(session?.label ?? 'me', orderId),
    enabled: isAuthenticated && Boolean(orderId),
    queryFn: () => api.get<OrderView>(`/orders/${orderId}`, {}, OrderViewSchema),
  });

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Sign in to view this order</h1>
        <p className="text-sm text-muted-foreground">
          Order details are private to the customer account that placed them.
        </p>
        <Button asChild className="mt-2 min-h-11 sm:min-h-10">
          <Link to={ROUTES.account}>Sign in</Link>
        </Button>
      </div>
    );
  }
  if (query.isError) {
    return <AppErrorState error={query.error} onRetry={() => query.refetch()} />;
  }
  if (query.isPending) {
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }
  if (!query.data) {
    return <NotFoundState title="Order not found" />;
  }

  const order = query.data;

  const itemsByTenant = useMemo(() => {
    const groups = new Map<string, OrderView['items']>();
    for (const item of order.items) {
      const list = groups.get(item.tenantId) ?? [];
      list.push(item);
      groups.set(item.tenantId, list);
    }
    return [...groups.entries()];
  }, [order.items]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Order</h1>
          <p className="mt-0.5 break-all font-mono text-xs text-muted-foreground">{order.id}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Placed {formatDate(order.timestamps.createdAt)}
          </p>
        </div>
        <OrderStatusPill status={order.statusLabel} />
      </div>

      <section className="rounded-xl border border-border">
        <h2 className="border-b border-border px-4 py-2 text-sm font-semibold text-foreground">
          Status
        </h2>
        <div className="px-4 py-3">
          <OrderTimeline order={order} />
        </div>
      </section>

      <section className="rounded-xl border border-border">
        <h2 className="border-b border-border px-4 py-2 text-sm font-semibold text-foreground">
          Items
        </h2>
        {itemsByTenant.map(([, items], groupIndex) => (
          <div key={items[0]?.tenantId ?? groupIndex}>
            <p className="border-b border-border bg-muted/40 px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {itemsByTenant.length === 1 ? 'Seller items' : `Seller group ${groupIndex + 1}`}
            </p>
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="flex min-w-0 gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
                      {item.quantity}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {item.productName}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{item.variantName}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Unit price <PriceDisplay amount={item.unitPrice} muted />
                      </p>
                    </div>
                  </div>
                  <PriceDisplay amount={item.totalPrice} />
                </li>
              ))}
            </ul>
          </div>
        ))}
        <dl className="space-y-1 border-t border-border px-4 py-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>
              <PriceDisplay amount={order.totals.subtotalAmount} muted />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">VAT</dt>
            <dd>
              <PriceDisplay amount={order.totals.taxAmount} muted />
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Delivery</dt>
            <dd>
              <PriceDisplay amount={order.totals.shippingAmount} muted />
            </dd>
          </div>
          <div className="flex justify-between font-semibold text-foreground">
            <dt>Total</dt>
            <dd>
              <PriceDisplay amount={order.totals.totalAmount} />
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-xl border border-border">
        <h2 className="border-b border-border px-4 py-2 text-sm font-semibold text-foreground">
          Payment
        </h2>
        <div className="px-4 py-3">
          <PaymentOutcomeTimeline order={order} />
        </div>
      </section>

      <section className="rounded-xl border border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">Delivery</h2>
        <address className="mt-1 text-sm not-italic leading-6 text-muted-foreground">
          {order.addresses.shipping.street}
          {order.addresses.shipping.subCity && `, ${order.addresses.shipping.subCity}`}
          {order.addresses.shipping.woreda && `, Woreda ${order.addresses.shipping.woreda}`}
          <br />
          {order.addresses.shipping.city}, {order.addresses.shipping.country}
        </address>
      </section>
    </div>
  );
}
