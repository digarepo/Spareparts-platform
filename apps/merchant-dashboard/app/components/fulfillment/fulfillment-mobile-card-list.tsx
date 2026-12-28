/**
 * Mobile fulfillment card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/fulfillment` below the desktop table
 *   breakpoint.
 * - **Authority:** fulfillment facts come from the tenant fulfillment list
 *   contract only.
 * - **Invariants:** merchants identify work by method, status, order
 *   reference, size and time rather than internal identifiers.
 */

import { Link } from 'react-router';

import { ChevronRight, PackageOpen, SearchX } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import type {
  TenantFulfillmentListItem,
  TenantFulfillmentListResponse,
} from '@spareparts/contracts/fulfillment-delivery';

import { formatStatusLabel, statusVariant } from '../../lib/status';
import { fulfillmentNextAction } from './fulfillment-transitions';

export interface FulfillmentMobileCardListProps {
  /** Fulfillment page data. */
  data: TenantFulfillmentListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

function FulfillmentMobileCard({ fulfillment }: { fulfillment: TenantFulfillmentListItem }) {
  const firstLine = fulfillment.firstLine;
  const extraLines = fulfillment.itemCount - 1;
  const isSplit = fulfillment.orderFulfillmentCount > 1;
  const nextAction = fulfillmentNextAction(fulfillment.method, fulfillment.status);
  const orderRef = fulfillment.orderId.slice(-6).toUpperCase();

  return (
    <li>
      <Link
        to={`/fulfillment/${fulfillment.id}`}
        className="block rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="line-clamp-2 break-words text-sm font-semibold leading-snug">
                {firstLine ? firstLine.productName : `Order ${orderRef}`}
              </span>
            </span>
            {firstLine ? (
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {firstLine.variantName}
                {` · \u00d7${firstLine.quantity.toLocaleString()}`}
                {extraLines > 0 ? ` · +${extraLines} more ${extraLines === 1 ? 'line' : 'lines'}` : ''}
              </span>
            ) : null}
          </span>
          <Badge variant={statusVariant(fulfillment.status)} className="flex-none">
            {formatStatusLabel(fulfillment.status)}
          </Badge>
        </span>
        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{`Order ${orderRef}`}</span>
          <span aria-hidden="true">·</span>
          <span>{formatStatusLabel(fulfillment.method)}</span>
          {isSplit ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-foreground">
                {`Split across ${fulfillment.orderFulfillmentCount} jobs`}
              </span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <ActivityTimestamp value={fulfillment.createdAt} />
        </span>
        {nextAction ? (
          <span className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-primary">{nextAction}</span>
            <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
          </span>
        ) : (
          <span className="mt-2 flex justify-end">
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </span>
        )}
      </Link>
    </li>
  );
}

/**
 * Renders the mobile fulfillment card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function FulfillmentMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: FulfillmentMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Fulfillments loading">
        {[0, 1].map((index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
        <p className="text-sm font-medium">Fulfillments could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Check your connection and try again.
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

  const fulfillments = data?.fulfillments ?? [];
  if (fulfillments.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <PackageOpen aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No fulfillments match these filters' : 'No fulfillments yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different search or reset the filters.'
            : 'Fulfillments appear here when you prepare confirmed orders.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {fulfillments.map((fulfillment) => (
        <FulfillmentMobileCard key={fulfillment.id} fulfillment={fulfillment} />
      ))}
    </ul>
  );
}
