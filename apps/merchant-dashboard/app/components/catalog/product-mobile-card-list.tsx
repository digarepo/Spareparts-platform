/**
 * Mobile product catalog card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/products` below the desktop table
 *   breakpoint.
 * - **Authority:** tenant product list contract facts only.
 * - **Invariants:** rows lead with the product name, publishing status,
 *   variant count, price and time; internal identifiers stay out of the
 *   primary view.
 */

import { Link } from 'react-router';

import { ChevronRight, Package, SearchX } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import { formatMoney } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import type {
  MerchantProductListItem,
  MerchantProductListResponse,
} from '../../lib/catalog/catalog';

export interface ProductMobileCardListProps {
  /** Product page data. */
  data: MerchantProductListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

function ProductMobileCard({ product }: { product: MerchantProductListItem }) {
  return (
    <li>
      <Link
        to={`/products/${product.id}`}
        className="block rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="text-sm font-medium text-foreground">{product.name}</span>
          <Badge variant={statusVariant(product.status)} className="flex-none">
            {formatStatusLabel(product.status)}
          </Badge>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {product.price !== null ? (
            <span className="font-medium text-foreground tabular-nums">
              {formatMoney(product.price.toFixed(2), 'ETB')}
            </span>
          ) : (
            <span>No price yet</span>
          )}
          <span aria-hidden="true">·</span>
          <span>
            {product.variantCount === 1 ? '1 variant' : `${product.variantCount} variants`}
          </span>
          {product.sku ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{product.sku}</span>
            </>
          ) : null}
        </span>
        <span className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
          <ActivityTimestamp value={product.updatedAt} />
          <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      </Link>
    </li>
  );
}

/**
 * Renders the mobile product card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function ProductMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: ProductMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Products loading">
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
        <p className="text-sm font-medium">Products could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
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

  const products = data?.items ?? [];
  if (products.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <Package aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No products match these filters' : 'No products yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different search or reset the filters.'
            : 'Create your first product to start selling.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {products.map((product) => (
        <ProductMobileCard key={product.id} product={product} />
      ))}
    </ul>
  );
}
