import { Link } from 'react-router';
import { ArrowRight, Package } from 'lucide-react';
import { Badge, Card, CardContent } from '@spareparts/ui';

import type { ProductView } from '../../../lib/contracts';
import { formatMoney } from '../../../lib/format';
import { ROUTES } from '../../../shell/nav';

function priceSummary(product: ProductView): { label: string; value: number } | null {
  const prices = (product.variants ?? [])
    .map((variant) => variant.price)
    .filter((price): price is number => typeof price === 'number');
  if (prices.length === 0) return null;
  const minimum = Math.min(...prices);
  const maximum = Math.max(...prices);
  return { label: minimum === maximum ? 'Price' : 'From', value: minimum };
}

/** Product discovery card linking to the authoritative detail and variant selection surface. */
export function ProductCard({ product }: { product: ProductView }) {
  const price = priceSummary(product);

  return (
    <Link
      to={ROUTES.product(product.id)}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Card className="h-full overflow-hidden border-border/80 py-0 shadow-none transition-colors group-hover:border-primary/50 group-hover:bg-accent/30">
        <div className="flex aspect-[4/3] items-center justify-center bg-muted text-muted-foreground">
          <Package className="size-10" aria-hidden />
        </div>
        <CardContent className="flex min-h-36 flex-col gap-2 p-4">
          <div className="space-y-1">
            {product.tenantName && (
              <p className="truncate text-xs text-muted-foreground">{product.tenantName}</p>
            )}
            <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
              {product.name}
            </h3>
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
