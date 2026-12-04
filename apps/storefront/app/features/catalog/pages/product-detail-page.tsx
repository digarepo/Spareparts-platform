import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Minus, Package, Plus, ShoppingCart } from 'lucide-react';

import { Button, Input, toast } from '@spareparts/ui';
import { useCart } from '../../../lib/cart';
import type { VariantView } from '../../../lib/contracts';
import { formatMoney } from '../../../lib/format';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { NotFoundState } from '../../../shared/components/not-found-state';
import { StatusPill } from '../../../shared/components/status-pill';
import { useProduct } from '../hooks';

/**
 * Product detail route: explicit variant and quantity selection followed by
 * a deliberate add-to-cart action.
 */
export function ProductDetailPage({ productId }: { productId: string }) {
  const { data, isPending, isError, error, refetch } = useProduct(productId);
  const { addLine } = useCart();
  const [selectedVariantId, setSelectedVariantId] = useState<string>();
  const [quantity, setQuantity] = useState(1);
  const [addedVariantId, setAddedVariantId] = useState<string>();

  const variants = useMemo(() => data?.variants ?? [], [data]);
  const selected: VariantView | undefined = useMemo(
    () =>
      variants.find((variant) => variant.id === selectedVariantId) ??
      variants.find((variant) => variant.price !== undefined) ??
      variants[0],
    [variants, selectedVariantId],
  );

  useEffect(() => {
    setQuantity(1);
    setAddedVariantId(undefined);
  }, [selected?.id]);

  if (isError) return <AppErrorState error={error} onRetry={() => refetch()} />;
  if (isPending) {
    return <p className="text-sm text-muted-foreground">Loading product details...</p>;
  }
  if (!data) return <NotFoundState title="Product not found" />;

  const { product } = data;
  const sellerTenantId = product.tenantId;
  const stockLimit =
    selected?.quantity !== undefined && selected.quantity > 0
      ? Math.min(selected.quantity, 99)
      : 99;
  const purchasable =
    Boolean(sellerTenantId) &&
    selected?.price !== undefined &&
    (selected.quantity === undefined || selected.quantity > 0);

  const changeQuantity = (next: number) => {
    setQuantity(Math.max(1, Math.min(stockLimit, next)));
    setAddedVariantId(undefined);
  };

  const addSelectedLine = () => {
    if (!sellerTenantId || !selected || selected.price === undefined) return;
    addLine({
      tenantId: sellerTenantId,
      tenantName: product.tenantName,
      catalogVariantId: selected.id,
      productId: product.id,
      productName: product.name,
      variantName: selected.name,
      sku: selected.sku,
      quantity,
      observedUnitPrice: selected.price,
    });
    setAddedVariantId(selected.id);
    toast.success('Added to cart', {
      description: `${quantity} ${quantity === 1 ? 'item' : 'items'} added. Review your cart before checkout.`,
    });
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,0.95fr)] lg:gap-12">
      <div className="overflow-hidden rounded-xl border border-border bg-muted">
        {selected?.images?.[0]?.url ? (
          <img
            src={selected.images[0].url}
            alt={selected.images[0].alt ?? product.name}
            className="aspect-[4/3] h-full w-full object-cover"
          />
        ) : (
          <div className="flex aspect-[4/3] items-center justify-center text-muted-foreground">
            <Package className="size-12" aria-hidden />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-6">
        <div className="space-y-2">
          {product.tenantName && (
            <p className="text-sm text-muted-foreground">{product.tenantName}</p>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {product.name}
          </h1>
          {selected?.sku && (
            <p className="font-mono text-xs text-muted-foreground">SKU {selected.sku}</p>
          )}
          {product.status !== 'published' && (
            <StatusPill status={product.status} className="w-fit" />
          )}
        </div>

        {product.description && (
          <p className="text-sm leading-6 text-muted-foreground">{product.description}</p>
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

        {variants.length > 0 && (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-foreground">Choose an option</legend>
            <div className="flex flex-wrap gap-2">
              {variants.map((variant) => {
                const active = selected?.id === variant.id;
                return (
                  <Button
                    key={variant.id}
                    type="button"
                    variant={active ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() => setSelectedVariantId(variant.id)}
                    aria-pressed={active}
                    className="min-h-9 rounded-full px-4 text-sm"
                  >
                    {variant.name}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        )}

        <div className="space-y-1 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-wrap items-baseline gap-3">
            {selected?.price !== undefined ? (
              <span className="text-2xl font-semibold tabular-nums text-foreground">
                {formatMoney(selected.price)}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">Price unavailable</span>
            )}
            {selected?.quantity !== undefined && selected.quantity <= 5 && (
              <span className="text-sm text-warning">
                {selected.quantity === 0 ? 'Out of stock' : `Only ${selected.quantity} left`}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Final price and availability are confirmed again before checkout.
          </p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="space-y-2">
            <label htmlFor="product-quantity" className="text-sm font-medium text-foreground">
              Quantity
            </label>
            <div className="flex w-fit items-center gap-1 rounded-md border border-input bg-background p-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-9 min-w-9"
                disabled={quantity <= 1}
                onClick={() => changeQuantity(quantity - 1)}
                aria-label="Decrease quantity"
              >
                <Minus className="size-4" aria-hidden />
              </Button>
              <Input
                id="product-quantity"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="Quantity"
                value={String(quantity)}
                onChange={(event) => {
                  const digits = event.target.value.replace(/[^0-9]/g, '');
                  if (digits) changeQuantity(Number(digits));
                }}
                className="h-9 w-14 border-0 text-center text-base shadow-none focus-visible:ring-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-9 min-w-9"
                disabled={quantity >= stockLimit}
                onClick={() => changeQuantity(quantity + 1)}
                aria-label="Increase quantity"
              >
                <Plus className="size-4" aria-hidden />
              </Button>
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              size="lg"
              disabled={!purchasable || !selected}
              onClick={addSelectedLine}
              className="min-h-11 flex-1 text-sm sm:min-h-10"
            >
              <ShoppingCart className="size-4" aria-hidden />
              {addedVariantId === selected?.id ? 'Added to cart' : 'Add to cart'}
            </Button>
            {addedVariantId === selected?.id && (
              <Button asChild variant="outline" size="lg" className="min-h-11 text-sm sm:min-h-10">
                <Link to="/cart">View cart</Link>
              </Button>
            )}
          </div>
        </div>

        {!purchasable && (
          <p className="text-sm text-muted-foreground">
            This option cannot be purchased right now.
          </p>
        )}
      </div>
    </div>
  );
}
