/**
 * Mobile inventory card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/inventory` below the desktop table
 *   breakpoint.
 * - **Authority:** quantities, status and verification evidence come from the
 *   operational inventory contract only; this presentation never derives or
 *   fabricates stock.
 * - **Invariants:** compact rows lead with the product and a dominant
 *   available count; Sell stays immediately visible with Receive and Count
 *   compact beside it; detailed reconciliation, last count and sale history
 *   live in the expanded view; anomalies surface on the collapsed row;
 *   empty, loading and error states are honest.
 */

import { useState } from 'react';

import { AlertTriangle, ChevronDown, Loader2, SearchX } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import type { MerchantInventoryItem, MerchantInventoryListResponse } from '../../lib/inventory';
import {
  useMerchantInventoryStockCountHistoryQuery,
  useMerchantPhysicalSaleHistoryQuery,
} from '../../lib/inventory/physical-inventory';
import { PhysicalSaleHistory } from './physical-inventory-panels';
import type { PhysicalInventorySaleRecord } from '@spareparts/contracts/inventory';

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
  /** Opens the governed sale reversal workflow for one recorded movement. */
  onReverseSale: (sale: PhysicalInventorySaleRecord) => void;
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

/**
 * Renders the expanded detail for one stock row: the reconciliation equation,
 * last count evidence and recent sale movements with governed reversal.
 */
function InventoryMobileCardDetails({
  item,
  onReverseSale,
}: {
  item: MerchantInventoryItem;
  onReverseSale: (sale: PhysicalInventorySaleRecord) => void;
}) {
  const historyQuery = useMerchantPhysicalSaleHistoryQuery(item.catalogVariantId, 5);
  const countsQuery = useMerchantInventoryStockCountHistoryQuery(item.catalogVariantId, 3);
  const verification = item.physicalVerification;
  const { onHand, reserved, allocated, available } = item.quantities;

  const barTotal = available + reserved + allocated;
  const segments = [
    { label: 'Available', value: available, className: 'bg-primary' },
    { label: 'Reserved', value: reserved, className: 'bg-amber-500/70' },
    { label: 'Allocated', value: allocated, className: 'bg-muted-foreground/40' },
  ];

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Available to sell</p>
          <p className="mt-0.5 text-2xl font-semibold leading-none tabular-nums">
            {available.toLocaleString()}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              {available === 1 ? 'unit' : 'units'}
            </span>
          </p>
        </div>
        <p className="text-right text-xs text-muted-foreground">
          <span className="font-semibold text-foreground tabular-nums">
            {onHand.toLocaleString()}
          </span>{' '}
          on hand
        </p>
      </div>
      {barTotal > 0 ? (
        <div
          aria-hidden="true"
          className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          {segments.map((segment) =>
            segment.value > 0 ? (
              <div
                key={segment.label}
                className={segment.className}
                style={{ width: `${(segment.value / barTotal) * 100}%` }}
              />
            ) : null,
          )}
        </div>
      ) : null}
      <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <div className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
          <dt className="text-muted-foreground">Available</dt>
          <dd className="font-medium tabular-nums">{available.toLocaleString()}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-amber-500/70" />
          <dt className="text-muted-foreground">Reserved</dt>
          <dd className="font-medium tabular-nums">{reserved.toLocaleString()}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 rounded-full bg-muted-foreground/40"
          />
          <dt className="text-muted-foreground">Allocated</dt>
          <dd className="font-medium tabular-nums">{allocated.toLocaleString()}</dd>
        </div>
      </dl>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Available excludes units held for orders and units being prepared.
      </p>
      <p className="mt-2.5 text-xs font-medium text-foreground">Count history</p>
      {countsQuery.isPending ? (
        <p className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Loading counts…
        </p>
      ) : countsQuery.isError ? (
        <p className="mt-1.5 text-xs text-muted-foreground" role="alert">
          Count history could not be verified right now.
        </p>
      ) : countsQuery.data && countsQuery.data.items.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {countsQuery.data.items.map((count) => (
            <li
              key={count.id}
              className="flex items-baseline justify-between gap-3 text-xs"
            >
              <span className="text-muted-foreground">
                Counted{' '}
                <span className="font-medium text-foreground tabular-nums">
                  {count.countedQuantity.toLocaleString()}{' '}
                  {count.countedQuantity === 1 ? 'unit' : 'units'}
                </span>
                {count.discrepancy !== 0
                  ? ` · difference ${count.discrepancy > 0 ? '+' : ''}${count.discrepancy.toLocaleString()}`
                  : ''}
              </span>
              <ActivityTimestamp value={count.createdAt} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {verification.lastVerifiedAt
            ? `Last counted ${verification.lastCountedQuantity?.toLocaleString() ?? '0'} units`
            : 'Never physically counted'}
        </p>
      )}
      <div className="mt-2.5">
        {historyQuery.isPending ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Loading movements…
          </p>
        ) : null}
        {historyQuery.isError ? (
          <p className="text-xs text-muted-foreground" role="alert">
            Movement history could not be verified right now.
          </p>
        ) : null}
        {historyQuery.data ? (
          <PhysicalSaleHistory items={historyQuery.data.items} onReverseSale={onReverseSale} />
        ) : null}
      </div>
    </div>
  );
}

function InventoryMobileCard({
  item,
  canMutateInventory,
  expanded,
  onToggleExpanded,
  onRecordSale,
  onReceiveStock,
  onRecordCount,
  onReverseSale,
}: {
  item: MerchantInventoryItem;
  canMutateInventory: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onRecordSale: (item: MerchantInventoryItem) => void;
  onReceiveStock: (item: MerchantInventoryItem) => void;
  onRecordCount: (item: MerchantInventoryItem) => void;
  onReverseSale: (sale: PhysicalInventorySaleRecord) => void;
}) {
  const status = stockStatus(item);
  const discrepancy = item.physicalVerification.lastDiscrepancy;

  return (
    <article className="rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 break-words text-sm font-medium">{item.productName}</h3>
          <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">
            {item.variantName}
            {` · ${item.sku}`}
          </p>
        </div>
        <div className="flex-none text-right">
          <div className="text-xl font-semibold tabular-nums leading-none">
            {item.quantities.available.toLocaleString()}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">available</div>
        </div>
      </div>

      {status || (discrepancy !== null && discrepancy !== 0) ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {status ? <Badge variant={status.variant}>{status.label}</Badge> : null}
          {discrepancy !== null && discrepancy !== 0 ? (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <AlertTriangle aria-hidden="true" className="size-3.5" />
              Count difference {discrepancy.toLocaleString()}
            </span>
          ) : null}
        </div>
      ) : null}

      {canMutateInventory ? (
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            disabled={!item.status.isSellable || !item.status.isActive}
            onClick={() => onRecordSale(item)}
            className="flex min-h-10 flex-[2] items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80 disabled:opacity-50"
          >
            Sell
          </button>
          <button
            type="button"
            onClick={() => onReceiveStock(item)}
            className="flex min-h-10 flex-1 items-center justify-center rounded-lg border border-border bg-card text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            Receive
          </button>
          <button
            type="button"
            onClick={() => onRecordCount(item)}
            className="flex min-h-10 flex-1 items-center justify-center rounded-lg border border-border bg-card text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            Count
          </button>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggleExpanded}
        className="mt-1.5 flex min-h-9 w-full items-center justify-center gap-1 rounded-lg text-xs font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
      >
        {expanded ? 'Hide details' : 'Details'}
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded ? <InventoryMobileCardDetails item={item} onReverseSale={onReverseSale} /> : null}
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
  onReverseSale,
}: InventoryMobileCardListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Inventory loading">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-32 animate-pulse rounded-xl border border-border bg-muted/40"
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
    <div className="flex flex-col gap-2.5">
      {items.map((item) => (
        <InventoryMobileCard
          key={item.inventoryId}
          item={item}
          canMutateInventory={canMutateInventory}
          expanded={expandedId === item.inventoryId}
          onToggleExpanded={() =>
            setExpandedId(expandedId === item.inventoryId ? null : item.inventoryId)
          }
          onRecordSale={onRecordSale}
          onReceiveStock={onReceiveStock}
          onRecordCount={onRecordCount}
          onReverseSale={onReverseSale}
        />
      ))}
    </div>
  );
}
