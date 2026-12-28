/**
 * Mobile orders card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/orders` below the desktop table
 *   breakpoint.
 * - **Authority:** order facts come from the tenant order list contract only;
 *   the short reference is a presentation form of the authoritative
 *   identifier, never a fabricated order number.
 * - **Invariants:** merchants identify work by status, time, size and value
 *   rather than raw internal identifiers; the full identifier stays
 *   available on the order detail; empty, loading and error states are
 *   honest.
 */

import { Link } from 'react-router';

import { ClipboardList, Package, SearchX } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import type { TenantOrderListResponse, TenantOrderSummary } from '@spareparts/contracts/checkout';

import { OrderFulfillmentBadge } from './order-fulfillment-badge';
import { formatMoney } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';

export interface OrderMobileCardListProps {
  /** Orders page data. */
  data: TenantOrderListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

/**
 * Derives the human-facing short reference for one order.
 *
 * @remarks
 * Orders carry no separate human order number in the contract; the short
 * reference is the final segment of the authoritative identifier, suitable
 * for verbal reference between merchant and customer within a business day.
 * The complete identifier remains copyable on the detail surface.
 */
export function orderShortReference(id: string): string {
  return id.slice(-6).toUpperCase();
}

function itemsLabel(order: TenantOrderSummary): string {
  if (order.totalItems === 1) return '1 item';
  return `${order.totalItems.toLocaleString()} items`;
}

function OrderMobileCard({ order }: { order: TenantOrderSummary }) {
  const line = order.firstLine;
  const moreCount = order.lineCount - 1;
  const anchor = line ? line.productName : `Order ${orderShortReference(order.id)}`;
  const summary = line
    ? `${line.variantName} · ×${line.quantity.toLocaleString()}${moreCount > 0 ? ` · +${moreCount} more ${moreCount === 1 ? 'line' : 'lines'}` : ''}`
    : itemsLabel(order);

  return (
    <li>
      <Link
        to={`/orders/${order.id}`}
        className={`block rounded-xl border p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 ${
          order.lastViewedAt === null ? 'border-info/40 bg-info/[0.06]' : 'border-border bg-card'
        }`}
        aria-label={`${anchor}, ${formatStatusLabel(order.status)}${order.lastViewedAt === null ? ', new' : ''}, ${itemsLabel(order)}, total ${formatMoney(order.totalAmount, 'ETB')}`}
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-10 flex-none items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground"
          >
            <Package className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-semibold tracking-tight">
                {anchor}
              </span>
              <span className="flex flex-none items-center gap-1.5">
                {order.lastViewedAt === null ? (
                  <span className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-info">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-info" />
                    New
                  </span>
                ) : null}
                <Badge variant={statusVariant(order.status)}>
                  {formatStatusLabel(order.status)}
                </Badge>
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{summary}</p>
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {`#${orderShortReference(order.id)} · `}
            <ActivityTimestamp value={order.createdAt} />
          </span>
          <span className="text-base font-semibold tabular-nums">
            {formatMoney(order.totalAmount, 'ETB')}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Badge variant={statusVariant(order.paymentStatus)}>
            {`Payment: ${formatStatusLabel(order.paymentStatus)}`}
          </Badge>
          <OrderFulfillmentBadge
            orderStatus={order.status}
            fulfillmentStatus={order.fulfillmentStatus}
            liveFulfillmentCount={order.liveFulfillmentCount}
          />
        </div>
      </Link>
    </li>
  );
}

/**
 * Renders the mobile orders card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function OrderMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: OrderMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Orders loading">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-28 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
        <p className="text-sm font-medium">Orders could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Check your connection and try again. No order information is shown until it can be
          verified.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-11 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
        >
          Try again
        </button>
      </div>
    );
  }

  const orders = data?.orders ?? [];
  if (orders.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <ClipboardList aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No orders match these filters' : 'No orders yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different search or reset the filters.'
            : 'Orders appear here when customers buy from your store.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {orders.map((order) => (
        <OrderMobileCard key={order.id} order={order} />
      ))}
    </ul>
  );
}
