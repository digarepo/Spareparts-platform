import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { OrderViewSchema, type OrderView } from '../../lib/contracts';
import { formatDate } from '../../lib/format';
import {
  fetchOrderTracking,
  hasOrderAccess,
  orderAccessHeaders,
} from '../../lib/customer/order-access';
import { queryKeys } from '../../lib/query';
import { ROUTES } from '../../shell/nav';
import { AppErrorState } from '../../shared/components/app-error-state';
import { NotFoundState } from '../../shared/components/not-found-state';
import { decomposeOrderFinancials } from '@spareparts/ui/lib/order-financials';
import { PriceDisplay } from '../../shared/components/price-display';
import { OrderStatusPill } from './components/order-status-pill';
import { OrderTimeline } from './components/order-timeline';
import { OrderTrackingSection } from './components/order-tracking-section';
import { PaymentOutcomeTimeline } from './components/payment-outcome-timeline';
import { ReceiptConfirmationPanel } from './components/receipt-confirmation-panel';
import { AccountAccessState } from './components/account-access-state';

/**
 * Order detail (STOREUI12-102): status, per-tenant lines, totals, timeline,
 * fulfillment tracking, payment coverage, and buyer receipt confirmation.
 *
 * @remarks
 * - **Authority:** the API is the only source of order truth — payment
 *   outcomes render from the coverage projection and real sessions, and
 *   never imply order state. Tracking is observational visibility only.
 * - **Access:** signed-in customers use their session cookie; guests use
 *   the cart-session possession token that owns the checkout. The API
 *   enforces ownership per-query and at RLS, so possession of one order's
 *   id never grants another customer's or guest's order.
 * - **Invariants:** the UI shows a sign-in prompt instead of probing
 *   unauthenticated when no credential exists at all.
 */
/**
 * Customer-facing order totals with truthful arithmetic. Consistent records
 * decompose into rows that sum exactly to the recorded total. Inconsistent
 * or ambiguous legacy records keep the recorded total authoritative and
 * explain the components as written instead of implying false arithmetic.
 */
function OrderTotalsBreakdown({ totals }: { totals: OrderView['totals'] }) {
  const treatment = totals.priceTaxTreatment
    ? totals.priceTaxTreatment
    : totals.vatIncluded === true
      ? ('inclusive' as const)
      : totals.vatIncluded === false
        ? ('exclusive' as const)
        : ('unknown' as const);
  const decomposition = decomposeOrderFinancials({
    subtotalAmount: totals.subtotalAmount,
    taxAmount: totals.taxAmount,
    shippingAmount: totals.shippingAmount,
    totalAmount: totals.totalAmount,
    treatment,
  });

  if (decomposition.kind === 'consistent') {
    return (
      <dl className="space-y-1 border-t border-border px-4 py-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Subtotal before VAT</dt>
          <dd>
            <PriceDisplay amount={decomposition.subtotalBeforeVat} muted />
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">VAT</dt>
          <dd>
            <PriceDisplay amount={decomposition.vatAmount} muted />
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Delivery</dt>
          <dd>
            <PriceDisplay amount={decomposition.deliveryAmount} muted />
          </dd>
        </div>
        <div className="flex justify-between font-semibold text-foreground">
          <dt>Total</dt>
          <dd>
            <PriceDisplay amount={decomposition.totalAmount} />
          </dd>
        </div>
      </dl>
    );
  }

  return (
    <dl className="space-y-1 border-t border-border px-4 py-3 text-sm">
      <div className="flex justify-between font-semibold text-foreground">
        <dt>Total</dt>
        <dd>
          <PriceDisplay amount={totals.totalAmount} />
        </dd>
      </div>
      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        {decomposition.kind === 'inconsistent'
          ? 'The detailed amounts recorded for this order do not add up to the total. The total above is the amount agreed at checkout; the recorded details are shown below exactly as written.'
          : 'The VAT details of this order cannot be verified because of how it was recorded. The total above is the amount agreed at checkout; the recorded details are shown below exactly as written.'}
      </div>
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Subtotal as recorded</dt>
        <dd>
          <PriceDisplay amount={totals.subtotalAmount} muted />
        </dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-muted-foreground">VAT as recorded</dt>
        <dd>
          <PriceDisplay amount={totals.taxAmount} muted />
        </dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Delivery as recorded</dt>
        <dd>
          <PriceDisplay amount={totals.shippingAmount} muted />
        </dd>
      </div>
    </dl>
  );
}

export function OrderDetailPage({ orderId }: { orderId: string }) {
  const { status, isAuthenticated, session } = useCustomer();
  const customerKey = session?.accountId ?? 'guest';
  const canAccess = hasOrderAccess(isAuthenticated);

  const query = useQuery({
    queryKey: queryKeys.order(customerKey, orderId),
    enabled: canAccess && Boolean(orderId),
    queryFn: () =>
      api.get<OrderView>(
        `/orders/${orderId}`,
        { headers: orderAccessHeaders(isAuthenticated) },
        OrderViewSchema,
      ),
  });

  const trackingQuery = useQuery({
    queryKey: queryKeys.orderTracking(customerKey, orderId),
    enabled: canAccess && Boolean(orderId) && Boolean(query.data),
    queryFn: () => fetchOrderTracking(orderId, isAuthenticated),
  });

  const itemsByTenant = useMemo(() => {
    const groups = new Map<string, OrderView['items']>();
    for (const item of query.data?.items ?? []) {
      const list = groups.get(item.tenantId) ?? [];
      list.push(item);
      groups.set(item.tenantId, list);
    }
    return [...groups.entries()];
  }, [query.data?.items]);

  if (!canAccess) {
    return (
      <AccountAccessState
        status={status}
        next={ROUTES.orderDetail(orderId)}
        title="Sign in to view this order"
        body="Order details are private to the customer account or guest checkout that placed them."
      />
    );
  }
  if (query.isError) {
    const status =
      query.error instanceof Error && 'status' in query.error
        ? (query.error as { status?: number }).status
        : undefined;
    if (status === 401 || status === 404) {
      return (
        <NotFoundState
          title="Order not found"
          message="This order is private to the account or guest checkout that placed it. If you checked out as a guest in a different browser or your guest session expired, the order cannot be linked back here."
        />
      );
    }
    return <AppErrorState error={query.error} onRetry={() => query.refetch()} />;
  }
  if (query.isPending) {
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }
  if (!query.data) {
    return <NotFoundState title="Order not found" />;
  }

  const order = query.data;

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
          {order.timestamps.estimatedShipAt && !order.timestamps.shippedAt ? (
            <p className="mt-1 text-xs text-muted-foreground">
              The seller expects to ship around{' '}
              <time dateTime={order.timestamps.estimatedShipAt}>
                {formatDate(order.timestamps.estimatedShipAt)}
              </time>
              .
            </p>
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border border-border">
        <h2 className="border-b border-border px-4 py-2 text-sm font-semibold text-foreground">
          Delivery tracking
        </h2>
        <div className="px-4 py-3">
          {trackingQuery.isPending ? (
            <p className="text-sm text-muted-foreground">Loading tracking…</p>
          ) : trackingQuery.isError ? (
            <AppErrorState error={trackingQuery.error} onRetry={() => trackingQuery.refetch()} />
          ) : trackingQuery.data ? (
            <OrderTrackingSection tracking={trackingQuery.data} />
          ) : null}
        </div>
      </section>

      {trackingQuery.data ? (
        <ReceiptConfirmationPanel
          orderId={order.id}
          tracking={trackingQuery.data}
          isAuthenticated={isAuthenticated}
          customerKey={customerKey}
        />
      ) : null}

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
        <OrderTotalsBreakdown totals={order.totals} />
      </section>

      <section className="rounded-xl border border-border">
        <h2 className="border-b border-border px-4 py-2 text-sm font-semibold text-foreground">
          Payment
        </h2>
        <div className="px-4 py-3">
          <PaymentOutcomeTimeline order={order} />
          {order.collection ? (
            <div className="mt-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
              {order.collection.status === 'recorded' ? (
                <p className="font-medium text-foreground">
                  Cash payment collected by the seller on{' '}
                  <time dateTime={order.collection.collectedAt}>
                    {formatDate(order.collection.collectedAt)}
                  </time>
                  . Amount received:{' '}
                  <PriceDisplay amount={order.collection.collectedAmount} muted />
                  {order.collection.receiptReference
                    ? `. Receipt reference ${order.collection.receiptReference}.`
                    : '.'}
                </p>
              ) : (
                <p className="font-medium text-foreground">
                  A previously recorded cash collection was corrected by the seller. If you already
                  paid, keep your receipt and contact the seller with the order reference above.
                </p>
              )}
            </div>
          ) : null}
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
