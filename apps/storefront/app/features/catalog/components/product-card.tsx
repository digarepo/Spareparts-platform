import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Package } from 'lucide-react';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Card, CardContent } from '@spareparts/ui/components/ui/card';

import { ProductBadge } from './product-badge';

import type { ProductView } from '../../../lib/contracts';
import { formatMoney } from '../../../lib/format';
import { ROUTES } from '../../../shell/nav';

function primaryImage(product: ProductView) {
  const images = (product.variants ?? []).flatMap((variant) => variant.images ?? []);
  return images.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
}

function isNew(product: ProductView): boolean {
  if (!product.createdAt) return false;
  const created = new Date(product.createdAt).getTime();
  if (Number.isNaN(created)) return false;
  return Date.now() - created < 1000 * 60 * 60 * 24 * 30;
}

function priceSummary(product: ProductView): { label: string; value: number } | null {
  const prices = (product.variants ?? [])
    .map((variant) => variant.price)
    .filter((price): price is number => typeof price === 'number');
  if (prices.length === 0) return null;
  const minimum = Math.min(...prices);
  const maximum = Math.max(...prices);
  return { label: minimum === maximum ? 'Price' : 'From', value: minimum };
}

/**
 * Product discovery card linking to the authoritative detail and variant selection surface.
 *
 * @remarks The product name is a heading so screen-reader buyers can jump
 * between results, but the correct level depends on the host page outline:
 * grids directly under an h1 need h2, while sections that already carry an
 * h2 (home, related items) need h3. Call sites pass the level explicitly so
 * the composed page never skips a rank.
 */
export function ProductCard({
  product,
  headingAs: Heading = 'h3',
}: {
  product: ProductView;
  headingAs?: 'h2' | 'h3';
}) {
  const price = priceSummary(product);
  const image = primaryImage(product);
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <Link
      to={ROUTES.product(product.id)}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Card className="h-full overflow-hidden border-border/80 py-0 shadow-none transition-colors group-hover:border-primary/50 group-hover:bg-accent/30">
        <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-surface-recessed text-muted-foreground">
          {image?.url && !imageFailed ? (
            <img
              src={image.url}
              alt={image.alt ?? product.name}
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
              loading="lazy"
              decoding="async"
              width={800}
              height={600}
              onError={() => setImageFailed(true)}
            />
          ) : (
            <Package className="size-10" aria-hidden />
          )}
          <div className="absolute left-2 top-2 flex gap-1">
            {isNew(product) && <ProductBadge kind="new" />}
          </div>
        </div>
        <CardContent className="flex min-h-36 flex-col gap-2 p-4">
          <div className="space-y-1">
            {product.tenantName && (
              <p className="truncate text-xs text-muted-foreground">{product.tenantName}</p>
            )}
            <Heading className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
              {product.name}
            </Heading>
          </div>
          <div className="mt-auto flex items-end justify-between gap-3">
            <div>
              {price ? (
                <>
                  <p className="text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
                    {price.label}
                  </p>
                  <p className="text-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(price.value)}
                  </p>
                </>
              ) : (
                <Badge variant="outline" className="font-normal">
                  See options
                </Badge>
              )}
            </div>
            <span className="inline-flex size-8 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors group-hover:border-primary/50 group-hover:text-primary">
              <ArrowRight className="size-4" aria-hidden />
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
