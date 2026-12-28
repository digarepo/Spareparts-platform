/** Bounded list of catalog variants awaiting explicit inventory initialization. */

import { PackagePlus, SearchX, ShieldCheck } from 'lucide-react';

import { MerchantButton, CopyableId } from '../page';
import type { InventoryUntrackedVariantsResponse } from '@spareparts/contracts/inventory';

import { describeAdminError } from '../../lib/errors/error-view';
import { MobilePagination } from '../lists/mobile-pagination';

export interface UntrackedInventoryListProps {
  items: InventoryUntrackedVariantsResponse['items'];
  /** Authoritative server total across all pages, when verified. */
  total?: number;
  isPending: boolean;
  error: unknown;
  canInitialize: boolean;
  onInitialize: (item: InventoryUntrackedVariantsResponse['items'][number]) => void;
  /** Recovery callback re-fetching the untracked-variant query. */
  onRetry?: () => void;
  /** Replacement pagination state for the independently owned list. */
  pageIndex?: number;
  totalPages?: number;
  isFetching?: boolean;
  onPageChange?: (pageIndex: number) => void;
}

/** Shows untracked variants without fabricating inventory quantities or status. */
export function UntrackedInventoryList({
  items,
  total,
  isPending,
  error,
  canInitialize,
  onInitialize,
  onRetry,
  pageIndex,
  totalPages,
  isFetching,
  onPageChange,
}: UntrackedInventoryListProps) {
  if (isPending && items.length === 0) {
    return (
      <p className="rounded-lg border px-3 py-4 text-xs text-muted-foreground">
        Loading untracked variants…
      </p>
    );
  }

  if (error && items.length === 0) {
    const view = describeAdminError(error);
    return (
      <div className="rounded-lg border px-3 py-4 text-xs" role="status">
        <div className="flex items-start gap-2">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 text-muted-foreground" />
          <div className="space-y-1">
            <p className="font-medium text-foreground">{view.title}</p>
            <p className="text-muted-foreground">{view.description}</p>
            {view.correlationId ? (
              <p className="text-xs">
                Reference: <CopyableId value={view.correlationId} label="correlation ID" />
              </p>
            ) : null}
            {onRetry ? (
              <p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-1 min-h-9 rounded-md border border-border px-3 text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
                >
                  Try again
                </button>
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground">
        <div className="flex items-start gap-2">
          <SearchX aria-hidden="true" className="mt-0.5 size-4" />
          <p>All catalog variants currently have inventory records.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-lg border" aria-label="Variants not tracked in inventory">
        {items.map((item) => (
          <li
            className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            key={item.catalogVariantId}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{item.productName}</p>
              <p className="truncate text-xs text-muted-foreground">{item.variantName}</p>
              <code className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                {item.sku}
              </code>
            </div>
            {canInitialize ? (
              <MerchantButton
                className="shrink-0"
                onClick={() => onInitialize(item)}
                type="button"
                variant="outline"
              >
                <PackagePlus aria-hidden="true" />
                Start tracking
              </MerchantButton>
            ) : null}
          </li>
        ))}
      </ul>
      {total !== undefined ? (
        <p className="text-center text-xs text-muted-foreground" role="status">
          {`${items.length.toLocaleString()} of ${total.toLocaleString()} on this page`}
        </p>
      ) : null}
      {pageIndex !== undefined && totalPages !== undefined && onPageChange ? (
        <MobilePagination
          label="Untracked variant pages"
          pageIndex={pageIndex}
          totalPages={totalPages}
          onPageChange={onPageChange}
        />
      ) : null}
      {isFetching ? (
        <p className="text-center text-xs text-muted-foreground" role="status">
          Updating…
        </p>
      ) : null}
    </div>
  );
}
