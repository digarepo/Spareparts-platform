/**
 * Mobile inventory card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/inventory` below the desktop table
 *   breakpoint.
 * - **Authority:** quantities, status and verification evidence come from the
 *   operational inventory contract only; this presentation never derives or
 *   fabricates stock.
 * - **Invariants:** every displayed quantity reconciles visibly
 *   (available = on hand - reserved - allocated); frequent operations are
 *   visible actions, never hidden inside menus; empty, loading and error
 *   states are honest.
 */

import { AlertTriangle, Package, SearchX } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import type { MerchantInventoryItem, MerchantInventoryListResponse } from '../../lib/inventory';

export interface InventoryMobileCardListProps {
  /** Tracked inventory page data. */
  data: MerchantInventoryListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether the operator can run governed inventory actions. */
  canMutateInventory: boolean;
  /** Whether a search filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
  /** Opens the guided sale workflow for one item. */
  onRecordSale: (item: MerchantInventoryItem) => void;
  /** Opens the receive-stock (increase) adjustment workflow for one item. */
  onReceiveStock: (item: MerchantInventoryItem) => void;
  /** Opens the physical count workflow for one item. */
  onRecordCount: (item: MerchantInventoryItem) => void;
}

function stockStatus(item: MerchantInventoryItem): {
  label: string;
  variant: 'warning' | 'success' | 'neutral' | 'destructive';
} | null {
  if (!item.status.isActive) return { label: 'Inactive', variant: 'neutral' };
  if (!item.status.isSellable) return { label: 'Not sellable', variant: 'neutral' };
  const threshold = item.status.lowStockThreshold;
  if (threshold !== null && item.quantities.available <= threshold) {
    return { label: 'Low stock', variant: 'warning' };
  }
  return null;
}

function InventoryMobileCard({
  item,
  canMutateInventory,
  onRecordSale,
  onReceiveStock,
  onRecordCount,
}: {
  item: MerchantInventoryItem;
  canMutateInventory: boolean;
  onRecordSale: (item: MerchantInventoryItem) => void;
  onReceiveStock: (item: MerchantInventoryItem) => void;
  onRecordCount: (item: MerchantInventoryItem) => void;
}) {
  const status = stockStatus(item);
  const verification = item.physicalVerification;
  const actionClass =
    'flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border bg-card px-2 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50';

  return (
    <article className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-11 flex-none items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground"
        >
          <Package className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium leading-snug">{item.productName}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {item.variantName}
            {` · ${item.sku}`}
          </p>
        </div>
        <div className="flex-none text-right">
          <div className="text-2xl font-semibold tabular-nums leading-none">
            {item.quantities.available.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">available</div>
        </div>
      </div>

      {status ? (
        <div className="mt-3 flex items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          {status.variant === 'warning' ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <AlertTriangle aria-hidden="true" className="size-3.5" />
              Consider restocking
            </span>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-3 grid gap-2 rounded-lg [grid-template-columns:repeat(3,minmax(0,1fr))] bg-muted/50 px-3 py-2 text-xs">
        <div>
          <dt className="text-muted-foreground">On hand</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            {item.quantities.onHand.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Reserved</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            {item.quantities.reserved.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Allocated</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            {item.quantities.allocated.toLocaleString()}
          </dd>
        </div>
      </dl>

      <p className="mt-2 text-xs text-muted-foreground">
        {verification.lastVerifiedAt ? (
          <>
            Last counted {verification.lastCountedQuantity?.toLocaleString() ?? '0'}{' '}
            <ActivityTimestamp value={verification.lastVerifiedAt} />
            {verification.lastDiscrepancy !== null && verification.lastDiscrepancy !== 0
              ? ` · discrepancy ${verification.lastDiscrepancy.toLocaleString()}`
              : ''}
          </>
        ) : (
          'Never physically counted'
        )}
      </p>

      {canMutateInventory ? (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            className={actionClass}
            disabled={!item.status.isSellable || !item.status.isActive}
            onClick={() => onRecordSale(item)}
          >
            Sell
          </button>
          <button type="button" className={actionClass} onClick={() => onReceiveStock(item)}>
            Receive
          </button>
          <button type="button" className={actionClass} onClick={() => onRecordCount(item)}>
            Count
          </button>
        </div>
      ) : null}
    </article>
  );
}

/**
 * Renders the mobile inventory card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function InventoryMobileCardList({
  data,
  isPending,
  isError,
  canMutateInventory,
  hasActiveFilters,
  onRetry,
  onRecordSale,
  onReceiveStock,
  onRecordCount,
}: InventoryMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Inventory loading">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-44 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
        <p className="text-sm font-medium">Inventory could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Check your connection and try again. No stock information is shown until it can be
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

  const items = data?.items ?? [];
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'Nothing matches this search' : 'No tracked stock yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different product name or SKU.'
            : 'Start tracking a variant below to see its stock here.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {items.map((item) => (
        <InventoryMobileCard
          key={item.inventoryId}
          item={item}
          canMutateInventory={canMutateInventory}
          onRecordSale={onRecordSale}
          onReceiveStock={onReceiveStock}
          onRecordCount={onRecordCount}
        />
      ))}
    </div>
  );
}
