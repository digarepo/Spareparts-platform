import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  ClipboardCheck,
  Minus,
  Package,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Truck,
} from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
import { Input } from '@spareparts/ui/components/ui/input';
import { toast } from '@spareparts/ui/components/ui/sonner';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@spareparts/ui/components/ui/field';
import { useCart } from '../../../lib/cart';
import type { VariantView } from '../../../lib/contracts';
import { formatMoney } from '../../../lib/format';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { NotFoundState } from '../../../shared/components/not-found-state';
import { StatusPill } from '../../../shared/components/status-pill';
import { useProduct, useTaxonomies } from '../hooks';
import { Breadcrumbs, buildTaxonomyTrail } from '../components/breadcrumbs';
import { RelatedItemsSection } from '../components/related-items';
import { FitmentIndicator } from '../../fitment/fitment-indicator';
import { VehicleFitRelatedItems } from '../../fitment/vehicle-fit-items';

const DETAIL_ASSURANCES = [
  {
    icon: ShieldCheck,
    title: 'Verified seller',
    body: 'The seller completed marketplace onboarding before publishing.',
  },
  {
    icon: ClipboardCheck,
    title: 'Confirmed again',
    body: 'Price and availability are checked before your order is placed.',
  },
  {
    icon: Truck,
    title: 'Seller fulfillment',
    body: 'The seller confirms the order and arranges delivery with you.',
  },
] as const;

/**
 * Product detail route: explicit variant and quantity selection followed by
 * a deliberate add-to-cart action.
 */
export function ProductDetailPage({ productId }: { productId: string }) {
  const { data, isPending, isError, error, refetch } = useProduct(productId);
  const taxonomies = useTaxonomies();
  const { addLine } = useCart();
  const [selectedVariantId, setSelectedVariantId] = useState<string>();
  const [failedImageUrls, setFailedImageUrls] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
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
    setSelectedImageIndex(0);
    setAddedVariantId(undefined);
  }, [selected?.id]);

  if (isError) return <AppErrorState error={error} onRetry={() => refetch()} />;
  if (isPending) {
    return <p className="text-sm text-muted-foreground">Loading product details…</p>;
  }
  if (!data) return <NotFoundState title="Product not found" />;

  const { product } = data;
  const sellerTenantId = product.tenantId;
  const primaryTaxonomy = taxonomies.data?.taxonomies.find((taxonomy) =>
    product.taxonomyIds?.includes(taxonomy.id),
  );
  const taxonomyTrail = primaryTaxonomy
    ? buildTaxonomyTrail(taxonomies.data?.taxonomies ?? [], primaryTaxonomy.id)
    : [];
  const images = selected?.images ?? [];
  const activeImage = images[selectedImageIndex] ?? images[0];
  const availability = selected?.availability;
  const sellableQuantity =
    availability?.tracked && availability.sellable ? (availability.quantity ?? 0) : 0;
  const stockLimit = sellableQuantity > 0 ? Math.min(sellableQuantity, 99) : 99;
  const purchasable =
    Boolean(sellerTenantId) &&
    selected?.price !== undefined &&
    availability?.tracked === true &&
    availability.sellable &&
    sellableQuantity > 0;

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
    <div className="flex flex-col gap-5">
      {primaryTaxonomy && <Breadcrumbs trail={taxonomyTrail} current={product.name} />}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,0.95fr)] lg:gap-12">
        <div className="space-y-3">
          <div className="overflow-hidden rounded-xl border border-border bg-surface-recessed">
            {activeImage?.url && !failedImageUrls.includes(activeImage.url) ? (
              <img
                src={activeImage.url}
                alt={activeImage.alt ?? product.name}
                className="aspect-[4/3] h-full w-full object-cover"
                decoding="async"
                fetchPriority="high"
                width={1200}
                height={900}
                onError={() => setFailedImageUrls((prev) => [...prev, activeImage.url ?? ''])}
              />
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center text-muted-foreground">
                <Package className="size-12" aria-hidden />
              </div>
            )}
          </div>
          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Product images">
              {images.map((image, index) => (
                <Button
                  key={`${image.url}-${index}`}
                  type="button"
                  variant="outline"
                  aria-label={`Show product image ${index + 1}`}
                  aria-pressed={index === selectedImageIndex}
                  onClick={() => setSelectedImageIndex(index)}
                  className={`h-auto w-20 shrink-0 overflow-hidden p-1 ${
                    index === selectedImageIndex ? 'border-primary' : ''
                  }`}
                >
                  <img
                    src={image.url}
                    alt=""
                    className="aspect-square w-full rounded-sm object-cover"
                    loading="lazy"
                    decoding="async"
                    onError={(event) => {
                      event.currentTarget.style.visibility = 'hidden';
                    }}
                    width={160}
                    height={160}
                  />
                </Button>
              ))}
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

          <FitmentIndicator productId={product.id} />

          {variants.length > 0 && (
            <FieldSet className="space-y-3">
              <FieldLegend className="text-sm font-medium text-foreground">
                Choose an option
              </FieldLegend>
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
            </FieldSet>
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
              {availability?.tracked && availability.sellable && sellableQuantity <= 5 ? (
                <span className="text-sm text-warning">
                  {sellableQuantity === 0 ? 'Out of stock' : `Only ${sellableQuantity} left`}
                </span>
              ) : null}
              {availability !== undefined && !availability.tracked ? (
                <span className="text-sm text-muted-foreground">Currently unavailable</span>
              ) : null}
              {availability?.tracked && !availability.sellable ? (
                <span className="text-sm text-muted-foreground">Currently unavailable</span>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Final price and availability are confirmed again before checkout.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field className="items-start gap-2 *:w-auto sm:w-auto sm:shrink-0">
              <FieldLabel
                htmlFor="product-quantity"
                className="text-sm font-medium text-foreground"
              >
                Quantity
              </FieldLabel>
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
            </Field>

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
                <Button
                  asChild
                  variant="outline"
                  size="lg"
                  className="min-h-11 text-sm sm:min-h-10"
                >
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

          <div className="grid gap-3 border-t border-border pt-5 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {DETAIL_ASSURANCES.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-foreground">{item.title}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                      {item.body}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <VehicleFitRelatedItems excludeProductId={product.id} />

      {primaryTaxonomy && (
        <RelatedItemsSection
          taxonomyId={primaryTaxonomy.id}
          excludeProductId={product.id}
          heading={`More in ${primaryTaxonomy.label}`}
        />
      )}
    </div>
  );
}
