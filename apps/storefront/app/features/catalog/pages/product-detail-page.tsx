import { useMemo, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui';
import { useCart } from '../../../lib/cart';
import type { VariantView } from '../../../lib/contracts';
import { formatMoney } from '../../../lib/format';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { NotFoundState } from '../../../shared/components/not-found-state';
import { StatusPill } from '../../../shared/components/status-pill';
import { useProduct } from '../hooks';

/**
 * Product detail route (STOREUI12-070): variant picker + add to cart.
 *
 * @remarks
 * - Add-to-cart stores the observed price at that moment (Domain N).
 * - Cart lines are grouped by the *seller's* tenant (`product.tenantId`).
 * - Out-of-stock/unpriced variants are shown but not purchasable —
 *   never hidden, never fabricated.
 */
export function ProductDetailPage({ productId }: { productId: string }) {
  const { data, isPending, isError, error, refetch } = useProduct(productId);
  const { addLine } = useCart();
  const [selectedVariantId, setSelectedVariantId] = useState<string>();
  const [added, setAdded] = useState(false);

  const variants = useMemo(() => data?.variants ?? [], [data]);
  const selected: VariantView | undefined = useMemo(
    () =>
      variants.find((v) => v.id === selectedVariantId) ??
      variants.find((v) => v.price !== undefined) ??
      variants[0],
    [variants, selectedVariantId],
  );

  if (isError) return <AppErrorState error={error} onRetry={() => refetch()} />;
  if (isPending) {
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }
  if (!data) return <NotFoundState title="Product not found" />;

  const { product } = data;
  const sellerTenantId = product.tenantId;
  const purchasable =
    Boolean(sellerTenantId) &&
    selected?.price !== undefined &&
    (selected.quantity === undefined || selected.quantity > 0);

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div className="flex aspect-square items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <span className="text-6xl" aria-hidden>
          ⚙
        </span>
      </div>

      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{product.name}</h1>
          {selected?.sku && (
            <p className="mt-1 font-mono text-xs text-muted-foreground">SKU {selected.sku}</p>
          )}
        </div>

        {product.status !== 'published' && <StatusPill status={product.status} className="w-fit" />}

        {product.description && (
          <p className="text-sm leading-relaxed text-muted-foreground">{product.description}</p>
        )}

        {sellerTenantId ? (
          <p className="text-sm text-muted-foreground">
            Sold by{' '}
            <Link
              to={`/merchants/${sellerTenantId}`}
              className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
            >
              {product.tenantName ?? 'this merchant'}
            </Link>
          </p>
        ) : null}

        {variants.length > 1 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-medium text-muted-foreground">Options</legend>
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVariantId(v.id)}
                  aria-pressed={selected?.id === v.id}
                  className={`h-8 rounded-md border px-3 text-sm ${
                    selected?.id === v.id
                      ? 'border-primary bg-accent text-foreground'
                      : 'border-border bg-card text-foreground hover:bg-accent'
                  }`}
                >
                  {v.name}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <div className="mt-2 flex items-baseline gap-3">
          {selected?.price !== undefined ? (
            <span className="text-xl font-semibold tabular-nums text-foreground">
              {formatMoney(selected.price)}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">Price unavailable</span>
          )}
          {selected?.quantity !== undefined && selected.quantity <= 5 && (
            <span className="text-xs text-warning">
              {selected.quantity === 0 ? 'Out of stock' : `Only ${selected.quantity} left`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={!purchasable || !selected}
            onClick={() => {
              if (!sellerTenantId || !selected || selected.price === undefined) return;
              addLine({
                tenantId: sellerTenantId,
                tenantName: product.tenantName,
                catalogVariantId: selected.id,
                productId: product.id,
                productName: product.name,
                variantName: selected.name,
                sku: selected.sku,
                quantity: 1,
                observedUnitPrice: selected.price,
              });
              setAdded(true);
            }}
            className="h-10"
          >
            {added ? 'Added to cart' : 'Add to cart'}
          </Button>
          {added && (
            <Link
              to="/cart"
              className="inline-flex h-10 items-center rounded-md border border-input bg-card px-4 text-sm font-medium text-foreground hover:bg-accent"
            >
              View cart →
            </Link>
          )}
        </div>

        {!purchasable && (
          <p className="text-xs text-muted-foreground">This option isn't purchasable right now.</p>
        )}
      </div>
    </div>
  );
}
